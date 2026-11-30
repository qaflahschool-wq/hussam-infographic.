export const GEMINI_MODELS = ["gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.0-flash"] as const;
export type GeminiImage = { mimeType: string; data: string };
export function cleanBase64(value: string): string {
  return String(value || "").replace(/^data:[^,]*;base64,/i, "").replace(/\s/g, "");
}
export function parseGeminiJson(value: string): unknown {
  const cleaned = String(value || "").trim().replace(/^\uFEFF/, "").replace(/^\x60{3}(?:json)?\s*/i, "").replace(/\s*\x60{3}$/i, "").trim();
  return JSON.parse(cleaned);
}
export class GeminiProviderError extends Error {
  constructor(public readonly status: number, message = "Gemini provider unavailable") { super(message); this.name = "GeminiProviderError"; }
}
export async function generateWithFallback(
  apiKey: string,
  prompt: string,
  images: GeminiImage[] = [],
  fetcher: typeof fetch = fetch,
): Promise<{ text: string; model: string }> {
  let lastStatus = 502;
  for (const model of GEMINI_MODELS) {
    let response: Response;
    try {
      const parts: any[] = [{ text: prompt }];
      for (const image of images) {
        const data = cleanBase64(image.data);
        if (!data) continue;
        parts.push({ inline_data: { mime_type: image.mimeType || "image/jpeg", data } });
      }
      response = await fetcher("https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent?key=" + encodeURIComponent(apiKey), {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ parts }], generationConfig: { responseMimeType: "application/json", temperature: .2 } }),
      });
    } catch {
      lastStatus = 503;
      continue;
    }
    if (!response.ok) { const details = await response.clone().text().catch(() => ""); lastStatus = /API_KEY_INVALID|API key not valid|invalid api key/i.test(details) ? 498 : response.status; continue; }
    try {
      const payload: any = await response.json();
      const text = payload?.candidates?.[0]?.content?.parts?.map((part: any) => part.text || "").join("").trim();
      if (text) return { text, model };
      lastStatus = 502;
    } catch { lastStatus = 502; }
  }
  throw new GeminiProviderError(lastStatus);
}
export function userFacingGeminiError(status: number): string {
  if (status === 413) return "حجم الصور أو الملفات كبير جداً. قلّل عدد الصور أو أعد رفعها بدقة أقل.";
  if (status === 429) return "يوجد ضغط مؤقت على خدمة التحليل. انتظر قليلاً ثم أعد المحاولة.";
  if (status === 401 || status === 403 || status === 498) return "تعذّر الاتصال بخدمة الذكاء الاصطناعي. يرجى مراجعة إعدادات مفتاح Gemini لدى مسؤول النظام.";
  if (status === 400) return "تعذّر قبول محتوى الملف. تحقق من الصور أو صفحات PDF ثم أعد المحاولة.";
  return "تعذّر تحليل الدرس حالياً بسبب مشكلة في خدمة الذكاء الاصطناعي. حاول مجدداً بعد قليل.";
}
