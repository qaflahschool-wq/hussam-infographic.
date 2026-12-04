import { describe, expect, it, vi } from "vitest";
import { cleanBase64, cleanGeminiModelName, generateWithFallback, parseGeminiJson, safeParseGeminiJson, generateJsonWithRetry, diagnosticCodeForStatus, GEMINI_MODELS, rankAvailableGeminiModels, resetGeminiModelCache, hasSufficientArabic, withArabicCorrection } from "../server/gemini";
import { analysisSchema, normalizeAnalysis, buildLessonLanguageInstructions, isEnglishLanguageLesson, hasBilingualEnglishStudyContent, hasArabicOnlyStudyContent } from "../server/index";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Flashcards, Quiz } from "../src/learning-studio";

describe("Gemini image payload and model fallback", () => {
  it("sends inline_data with plain base64 and the correct mime_type", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }],
    }), { status: 200 }));
    await generateWithFallback("test-key", "analyze", [{
      mimeType: "image/jpeg",
      data: "data:image/jpeg;base64,QUJDRA==",
    }], fetcher as unknown as typeof fetch);
    const request = JSON.parse(fetcher.mock.calls[0][1].body as string);
    expect(request.contents[0].parts[1].inline_data).toEqual({
      mime_type: "image/jpeg",
      data: "QUJDRA==",
    });
    expect(cleanBase64("data:image/png;base64,QUJD")).toBe("QUJD");
    expect(request.generationConfig).toEqual({ responseMimeType: "application/json", temperature: 0.2, maxOutputTokens: 8192 });
  });


  it("repairs fenced JSON containing accidental unescaped newlines inside strings", () => {
    expect(safeParseGeminiJson('```json\\n{"question":"English question\\nالسؤال العربي","ok":true}\\n```'))
      .toEqual({ question: "English question\\nالسؤال العربي", ok: true });
    expect(safeParseGeminiJson('prefix {"text":"first line
second line","ok":true} suffix'))
      .toEqual({ text: "first line\\nsecond line", ok: true });
  });

  it("retries exactly once after MAX_TOKENS even when the first text parses", async () => {
    resetGeminiModelCache();
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ candidates: [{ finishReason: "MAX_TOKENS", content: { parts: [{ text: '{"partial":true}' }] } }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: '{"complete":true}' }] } }] }), { status: 200 }));
    const result = await generateJsonWithRetry("test-key", "prompt", [], fetcher as unknown as typeof fetch);
    expect(result).toMatchObject({ value: { complete: true }, retried: true });
    expect(fetcher).toHaveBeenCalledTimes(2);
    const retryBody = JSON.parse(fetcher.mock.calls[1][1].body as string);
    expect(retryBody.generationConfig).toMatchObject({ responseMimeType: "application/json", maxOutputTokens: 8192 });
    expect(retryBody.contents[0].parts[0].text).toContain("إعادة محاولة إلزامية");
  });

  it("retries exactly once when JSON parsing fails", async () => {
    resetGeminiModelCache();
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: '{"broken":' }] } }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: '{"recovered":true}' }] } }] }), { status: 200 }));
    const result = await generateJsonWithRetry("test-key", "prompt", [], fetcher as unknown as typeof fetch);
    expect(result).toMatchObject({ value: { recovered: true }, retried: true });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
\n  it("falls through configured models in the required order", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response("not found", { status: 404 }))
      .mockResolvedValueOnce(new Response("busy", { status: 429 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }],
      }), { status: 200 }));
    const result = await generateWithFallback("test-key", "analyze", [], fetcher as unknown as typeof fetch);
    expect(result.model).toBe("gemini-3-flash-preview");
    expect(fetcher.mock.calls.map(call => String(call[0]))).toEqual([
      expect.stringContaining("/gemini-2.5-flash:"),
      expect.stringContaining("/gemini-2.5-flash-lite:"),
      expect.stringContaining("/gemini-3-flash-preview:"),
    ]);
  });

  it("normalizes fenced JSON with missing optional nested fields", () => {
    const parsed = parseGeminiJson(' ```json\\n{"title":"درس","summary":{"simple":"مفهوم"},"infographic":{"nodes":[{"label":"عنوان"}]}}\\n``` ');
    const normalized = normalizeAnalysis(parsed);
    expect(analysisSchema.safeParse(normalized).success).toBe(true);
    expect(normalized.summary.medium).toBe("");
    expect(normalized.infographic.type).toBe("mindmap");
    expect(normalized.parentHelper.questions).toHaveLength(3);
    expect(normalized.cramCard.ideas).toHaveLength(3);
    expect(normalized.cramCard.warnings).toHaveLength(3);
  });

  it("maps Gemini provider errors to safe diagnostic codes", () => {
    expect(diagnosticCodeForStatus(400)).toBe("gemini_400");
    expect(diagnosticCodeForStatus(403)).toBe("gemini_403");
    expect(diagnosticCodeForStatus(404)).toBe("gemini_404");
    expect(diagnosticCodeForStatus(429)).toBe("gemini_429");
  });

  it("rejects a blank API key with a safe diagnostic code", async () => {
    await expect(generateWithFallback("  ", "analyze")).rejects.toMatchObject({ diagnosticCode: "missing_api_key" });
  });

  it("cleans fenced JSON before parsing", () => {
    expect(parseGeminiJson(' ```json\n{"answer":42}\n``` ')).toEqual({ answer: 42 });
  });

  it("discovers an available flash model after all configured model IDs return 404", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response("not found", { status: 404 }))
      .mockResolvedValueOnce(new Response("not found", { status: 404 }))
      .mockResolvedValueOnce(new Response("not found", { status: 404 }))
      .mockResolvedValueOnce(new Response("not found", { status: 404 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ models: [
        { name: "models/text-embedding-004", supportedGenerationMethods: ["generateContent"] },
        { name: "models/imagen-3.0-generate-002", supportedGenerationMethods: ["generateContent"] },
        { name: "models/gemini-3.0-pro-preview", supportedGenerationMethods: ["generateContent"] },
        { name: "models/gemini-2.0-flash", supportedGenerationMethods: ["generateContent"] },
        { name: "models/gemini-3.0-flash-preview", supportedGenerationMethods: ["generateContent"] },
        { name: "models/gemma-3-27b-it", supportedGenerationMethods: ["generateContent"] },
        { name: "models/gemini-2.5-flash-tts", supportedGenerationMethods: ["generateContent"] },
        { name: "models/gemini-no-generate", supportedGenerationMethods: ["embedContent"] },
      ] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        candidates: [{ content: { parts: [{ text: '{"discovered":true}' }] } }],
      }), { status: 200 }));
    const result = await generateWithFallback("discovery-key", "analyze", [], fetcher as unknown as typeof fetch);
    expect(result.model).toBe("gemini-2.0-flash");
    expect(JSON.parse(result.text)).toEqual({ discovered: true });
    expect(fetcher).toHaveBeenCalledTimes(6);
    expect(String(fetcher.mock.calls[4][0])).toContain("/v1beta/models?key=discovery-key");
    expect(String(fetcher.mock.calls[5][0])).toContain("/v1beta/models/gemini-2.0-flash:generateContent");
    expect(GEMINI_MODELS).toEqual(["gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-3-flash-preview", "gemini-3.1-flash-lite"]);
  });


  it("normalizes every model resource prefix and never creates a doubled models path", () => {
    expect(cleanGeminiModelName("models/gemini-3.0-flash-preview")).toBe("gemini-3.0-flash-preview");
    expect(cleanGeminiModelName("gemini-2.5-flash")).toBe("gemini-2.5-flash");
    const ranked = rankAvailableGeminiModels([
      { name: "models/gemma-3-27b-it", supportedGenerationMethods: ["generateContent"] },
      { name: "models/gemini-2.5-pro", supportedGenerationMethods: ["generateContent"] },
      { name: "models/gemini-3-flash-preview", supportedGenerationMethods: ["generateContent"] },
      { name: "models/gemini-2.5-flash-image", supportedGenerationMethods: ["generateContent"] },
      { name: "models/gemini-3.1-flash-image-preview", supportedGenerationMethods: ["generateContent"] },
      { name: "models/gemini-2.0-flash-tts", supportedGenerationMethods: ["generateContent"] },
      { name: "models/imagen-3", supportedGenerationMethods: ["generateContent"] },
      { name: "models/gemini-embedding-001", supportedGenerationMethods: ["generateContent"] },
      { name: "models/gemini-aqa", supportedGenerationMethods: ["generateContent"] },
      { name: "models/gemini-veo", supportedGenerationMethods: ["generateContent"] },
    ]);
    expect(ranked).toEqual(["gemini-3-flash-preview", "gemini-2.5-pro", "gemma-3-27b-it"]);
    expect(ranked.every(name => !name.startsWith("models/"))).toBe(true);
  });

  it("probes the real generateContent endpoint without exposing the API key", async () => {
    const { probeGeminiGenerateContent } = await import("../server/gemini");
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      error: { code: 404, message: "models/gemini-2.5-flash is not found for API version v1beta" },
    }), { status: 404 }));
    const result = await probeGeminiGenerateContent("secret-probe-key", "models/gemini-2.5-flash", fetcher as unknown as typeof fetch);
    expect(result.ok).toBe(false);
    expect(result.status).toBe(404);
    expect(result.url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent");
    expect(result.url).not.toContain("secret-probe-key");
    expect(result.error).toContain("not found");
    expect(String(fetcher.mock.calls[0][0])).toContain("?key=secret-probe-key");
    expect(String(fetcher.mock.calls[0][0])).toContain("/models/gemini-2.5-flash:generateContent");
  });

  it("keeps model-list HTTP errors distinct from generateContent 404 diagnostics", async () => {
    resetGeminiModelCache();
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response("404", { status: 404 }))
      .mockResolvedValueOnce(new Response("404", { status: 404 }))
      .mockResolvedValueOnce(new Response("404", { status: 404 }))
      .mockResolvedValueOnce(new Response("404", { status: 404 }))
      .mockResolvedValueOnce(new Response("403", { status: 403 }));
    await expect(generateWithFallback("key", "prompt", [], fetcher as unknown as typeof fetch))
      .rejects.toMatchObject({ diagnosticCode: "models_list_403", status: 403 });
  });

});


describe("Arabic explanation language guard", () => {
  const arabicResult = (simple: string, medium: string) => ({ summary: { simple, medium } });

  it("detects English-only summary drift", () => {
    expect(hasSufficientArabic(arabicResult(
      "This lesson explains how questions are formed.",
      "Students use does with he, she, and it in the present simple."
    ))).toBe(false);
  });

  it("accepts Arabic explanations that retain target English examples", () => {
    expect(hasSufficientArabic(arabicResult(
      "يوضح هذا الدرس استخدام أداة الاستفهام 'How' للسؤال عن الطريقة.",
      "نستخدم 'does' مع he وshe وit في زمن المضارع البسيط، ثم يأتي الفعل في صورته الأساسية."
    ))).toBe(true);
  });

  it("automatically invokes exactly one corrective rewrite after English drift", async () => {
    const initial = arabicResult("This lesson explains questions.", "Use does with he and she.");
    const corrected = arabicResult(
      "يتناول الدرس تكوين الأسئلة باللغة الإنجليزية.",
      "نستخدم 'does' مع he وshe، ويأتي الفعل بعده في صورته الأساسية."
    );
    const rewrite = vi.fn().mockResolvedValue(corrected);
    await expect(withArabicCorrection(initial, rewrite)).resolves.toBe(corrected);
    expect(rewrite).toHaveBeenCalledTimes(1);
  });

  it("does not retry already-Arabic summaries and rejects a failed single correction", async () => {
    const valid = arabicResult("شرح عربي واضح للدرس.", "توضيح عربي للمفهوم مع مثال 'How'.");
    const rewrite = vi.fn();
    await expect(withArabicCorrection(valid, rewrite)).resolves.toBe(valid);
    expect(rewrite).not.toHaveBeenCalled();
    await expect(withArabicCorrection(
      arabicResult("English only.", "Another English paragraph."),
      async () => arabicResult("Still English.", "No Arabic here.")
    )).rejects.toThrow("Arabic-language threshold");
  });
});

describe("Bilingual English flashcards and quiz rendering", () => {
  it("provides distinct English-lesson bilingual and Arabic-subject-only prompt rules", () => {
    const prompt = buildLessonLanguageInstructions();
    expect(prompt).toContain("السطر الأول هو العبارة أو السؤال الإنجليزي الأصلي");
    expect(prompt).toContain("السطر الثاني ترجمته العربية الواضحة مباشرة");
    expect(prompt).toContain("quiz.explanation عربياً واضحاً");
    expect(prompt).toContain("العلوم أو الاجتماعيات أو التربية الإسلامية أو الرياضيات بالعربية");
    expect(isEnglishLanguageLesson("اللغة الإنجليزية", "", "")).toBe(true);
    expect(isEnglishLanguageLesson("العلوم", "علوم", "present simple")).toBe(false);
    expect(isEnglishLanguageLesson("مادة أخرى", "English", "")).toBe(true);
  });

  it("validates two-line bilingual cards and quiz questions but rejects English-only or malformed lines", () => {
    const english = {
      flashcards: [{ front: "How much does it weigh?\nكم يبلغ وزنه؟", back: "It weighs 5 kg.\nيبلغ وزنه خمسة كيلوغرامات." }],
      quiz: [{ question: "Choose the correct answer.\nاختر الإجابة الصحيحة." }]
    };
    expect(hasBilingualEnglishStudyContent(english)).toBe(true);
    expect(hasBilingualEnglishStudyContent({ ...english, quiz: [{ question: "Choose the correct answer." }] })).toBe(false);
    expect(hasArabicOnlyStudyContent({ flashcards: [{ front: "ما الوزن؟", back: "خمسة كيلوغرامات." }], quiz: [{ question: "اختر الإجابة الصحيحة." }] })).toBe(true);
    expect(hasArabicOnlyStudyContent(english)).toBe(false);
  });

  it("renders line-break preserving containers for flashcard front/back and quiz questions", () => {
    const cardHtml = renderToStaticMarkup(createElement(Flashcards, {
      items: [{ front: "How much does it weigh?\nكم يبلغ وزنه؟", back: "It weighs 5 kg.\nيبلغ وزنه خمسة كيلوغرامات." }]
    }));
    const quizHtml = renderToStaticMarkup(createElement(Quiz, {
      items: [{ question: "How much does it weigh?\nكم يبلغ وزنه؟", options: ["5 kg", "10 kg"], answer: "5 kg", explanation: "الإجابة الصحيحة هي خمسة كيلوغرامات." }],
      lessonTitle: "English lesson"
    }));
    expect(cardHtml).toContain('class="whitespace-pre-line"');
    expect(cardHtml).toContain("How much does it weigh?\nكم يبلغ وزنه؟");
    expect(quizHtml).toContain('class="whitespace-pre-line"');
    expect(quizHtml).toContain("How much does it weigh?\nكم يبلغ وزنه؟");
  });
});
