import { describe, expect, it, vi } from "vitest";
import { cleanBase64, generateWithFallback, parseGeminiJson, diagnosticCodeForStatus, GEMINI_MODELS } from "../server/gemini";
import { analysisSchema, normalizeAnalysis } from "../server/index";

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
    expect(request.generationConfig).toEqual({ responseMimeType: "application/json", temperature: 0.2, maxOutputTokens: 4096 });
  });

  it("falls through configured models in the required order", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response("not found", { status: 404 }))
      .mockResolvedValueOnce(new Response("busy", { status: 429 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }],
      }), { status: 200 }));
    const result = await generateWithFallback("test-key", "analyze", [], fetcher as unknown as typeof fetch);
    expect(result.model).toBe("gemini-2.5-flash-lite");
    expect(fetcher.mock.calls.map(call => String(call[0]))).toEqual([
      expect.stringContaining("/gemini-flash-latest:"),
      expect.stringContaining("/gemini-2.5-flash:"),
      expect.stringContaining("/gemini-2.5-flash-lite:"),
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
      .mockResolvedValueOnce(new Response(JSON.stringify({ models: [
        { name: "models/text-embedding-004", supportedGenerationMethods: ["generateContent"] },
        { name: "models/imagen-3.0-generate-002", supportedGenerationMethods: ["generateContent"] },
        { name: "models/gemini-2.0-pro", supportedGenerationMethods: ["generateContent"] },
        { name: "models/gemini-2.0-flash", supportedGenerationMethods: ["generateContent"] },
        { name: "models/gemini-2.5-flash-exp", supportedGenerationMethods: ["generateContent"] },
        { name: "models/gemini-2.5-flash-tts", supportedGenerationMethods: ["generateContent"] },
        { name: "models/gemini-no-generate", supportedGenerationMethods: ["embedContent"] },
      ] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        candidates: [{ content: { parts: [{ text: '{"discovered":true}' }] } }],
      }), { status: 200 }));
    const result = await generateWithFallback("discovery-key", "analyze", [], fetcher as unknown as typeof fetch);
    expect(result.model).toBe("gemini-2.5-flash-exp");
    expect(JSON.parse(result.text)).toEqual({ discovered: true });
    expect(fetcher).toHaveBeenCalledTimes(5);
    expect(String(fetcher.mock.calls[3][0])).toContain("/v1beta/models?key=discovery-key");
    expect(String(fetcher.mock.calls[4][0])).toContain("/gemini-2.5-flash-exp:generateContent");
    expect(GEMINI_MODELS).toEqual(["gemini-flash-latest", "gemini-2.5-flash", "gemini-2.5-flash-lite"]);
  });

});
