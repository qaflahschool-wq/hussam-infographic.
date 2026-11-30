export const GEMINI_MODELS = ["gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.0-flash"] as const;
export type GeminiImage = { mimeType?: string; data: string };
export type GeminiDiagnosticCode = "missing_api_key" | "gemini_400" | "gemini_403" | "gemini_404" | "gemini_429" | "gemini_413" | "gemini_5xx" | "gemini_network_error" | "json_parse_error" | "gemini_empty_response";
export function cleanBase64(value: string): string {
  return String(value || "").replace(/^data:[^,]*;base64,/i, "").replace(/\\s/g, "");
}
export function parseGeminiJson(value: string): unknown {
  const cleaned = String(value || "").trim().replace(/^\\uFEFF/, "")
    .replace(/^\\x60{3}(?:json)?\\s*/i, "").replace(/\\s*\\x60{3}$/i, "").trim();
  const first = cleaned.indexOf("{"), last = cleaned.lastIndexOf("}");
  if (first < 0 || last < first) throw new SyntaxError("Gemini response did not contain a JSON object");
  return JSON.parse(cleaned.slice(first, last + 1));
}
export class GeminiProviderError extends Error {
  constructor(public readonly diagnosticCode: GeminiDiagnosticCode, public readonly status: number, message = "Gemini provider unavailable") {
    super(message); this.name = "GeminiProviderError";
  }
}
export function diagnosticCodeForStatus(status: number): GeminiDiagnosticCode {
  if (status === 400) return "gemini_400";
  if (status === 401 || status === 403 || status === 498) return "gemini_403";
  if (status === 404) return "gemini_404";
  if (status === 413) return "gemini_413";
  if (status === 429) return "gemini_429";
  return status >= 500 ? "gemini_5xx" : "gemini_network_error";
}
export async function generateWithFallback(
  apiKey: string,
  prompt: string,
  images: GeminiImage[] = [],
  fetcher: typeof fetch = fetch,
): Promise<{ text: string; model: string }> {
  const key = String(apiKey || "").trim();
  if (!key) throw new GeminiProviderError("missing_api_key", 503, "Gemini API key is missing");
  let lastStatus = 502, lastCode: GeminiDiagnosticCode = "gemini_network_error";
  for (const model of GEMINI_MODELS) {
    let response: Response;
    try {
      const parts: any[] = [{ text: prompt }];
      for (const image of images) {
        const data = cleanBase64(image.data);
        if (!data) continue;
        parts.push({ inline_data: { mime_type: image.mimeType || "image/jpeg", data } });
      }
      response = await fetcher("https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent?key=" + encodeURIComponent(key), {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ parts }], generationConfig: { responseMimeType: "application/json", temperature: 0.2, maxOutputTokens: 4096 } }),
      });
    } catch {
      lastStatus = 503; lastCode = "gemini_network_error"; continue;
    }
    if (!response.ok) {
      const details = await response.clone().text().catch(() => "");
      lastStatus = /API_KEY_INVALID|API key not valid|invalid api key/i.test(details) ? 498 : response.status;
      lastCode = diagnosticCodeForStatus(lastStatus);
      continue;
    }
    try {
      const payload: any = await response.json();
      const parts = payload?.candidates?.[0]?.content?.parts;
      const text = Array.isArray(parts) ? parts.map((part: any) => typeof part?.text === "string" ? part.text : "").join("\\n").trim() : "";
      if (text) return { text, model };
      lastStatus = 502; lastCode = "gemini_empty_response";
    } catch {
      lastStatus = 502; lastCode = "gemini_empty_response";
    }
  }
  throw new GeminiProviderError(lastCode, lastStatus);
}
export function userFacingGeminiError(code: GeminiDiagnosticCode): string {
  if (code === "missing_api_key") return "خدمة الذكاء الاصطناعي غير مهيأة حالياً. يرجى إبلاغ مسؤول النظام.";
  if (code === "gemini_413") return "حجم الصور أو الملفات كبير جداً. قلّل عدد الصور أو أعد رفعها بدقة أقل.";
  if (code === "gemini_429") return "يوجد ضغط مؤقت على خدمة التحليل. انتظر قليلاً ثم أعد المحاولة.";
  if (code === "gemini_403") return "تعذّر الاتصال بخدمة الذكاء الاصطناعي. يرجى مراجعة صلاحية مفتاح Gemini لدى مسؤول النظام.";
  if (code === "gemini_400") return "لم تتمكن خدمة التحليل من قبول الطلب. تحقق من محتوى الملف ثم أعد المحاولة.";
  if (code === "gemini_404") return "نموذج التحليل غير متاح مؤقتاً. حاول مجدداً بعد قليل.";
  if (code === "json_parse_error" || code === "gemini_empty_response") return "وصل رد غير مكتمل من خدمة التحليل. أعد المحاولة، وإذا تكرر الخطأ أبلغ مسؤول النظام.";
  return "تعذّر تحليل الدرس حالياً بسبب مشكلة في خدمة الذكاء الاصطناعي. حاول مجدداً بعد قليل.";
}
