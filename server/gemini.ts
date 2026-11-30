export const GEMINI_MODELS = ["gemini-flash-latest", "gemini-2.5-flash", "gemini-2.5-flash-lite"] as const;
export type GeminiImage = { mimeType?: string; data: string };
export type GeminiDiagnosticCode = "missing_api_key" | "gemini_400" | "gemini_403" | "gemini_404" | "gemini_429" | "gemini_413" | "gemini_5xx" | "gemini_network_error" | "json_parse_error" | "gemini_empty_response";
type ListedGeminiModel = { name?: string; supportedGenerationMethods?: string[] };

// This cache is isolate-local (not persisted in D1/KV) and expires after ten minutes.
const MODEL_CACHE_TTL_MS = 10 * 60 * 1000;
let cachedModel: { name: string; expiresAt: number } | undefined;

export function cleanBase64(value: string): string {
  return String(value || "").replace(/^data:[^,]*;base64,/i, "").replace(/\s/g, "");
}
export function parseGeminiJson(value: string): unknown {
  const cleaned = String(value || "").trim().replace(/^\uFEFF/, "")
    .replace(/^\x60{3}(?:json)?\s*/i, "").replace(/\s*\x60{3}$/i, "").trim();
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
export function rankAvailableGeminiModels(models: ListedGeminiModel[]): string[] {
  return models
    .filter((model) => Array.isArray(model.supportedGenerationMethods) && model.supportedGenerationMethods.includes("generateContent"))
    .map((model) => String(model.name || "").replace(/^models\//, "").trim())
    .filter((name) => !!name && /^gemini(?:-|$)/i.test(name) && !/(?:embedding|imagen|tts)/i.test(name))
    .sort((a, b) => {
      const score = (name: string) => (/^gemini/i.test(name) ? 100 : 0) + (/flash/i.test(name) ? 50 : 0);
      return score(b) - score(a) || a.localeCompare(b);
    });
}
async function discoverGeminiModels(apiKey: string, fetcher: typeof fetch): Promise<string[]> {
  const response = await fetcher("https://generativelanguage.googleapis.com/v1beta/models?key=" + encodeURIComponent(apiKey), {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  if (!response.ok) return [];
  const payload: any = await response.json().catch(() => null);
  return rankAvailableGeminiModels(Array.isArray(payload?.models) ? payload.models : []);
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
  let allInitialModelsWere404 = true;
  const now = Date.now();
  const cached = cachedModel && cachedModel.expiresAt > now ? cachedModel.name : undefined;
  if (cachedModel && !cached) cachedModel = undefined;
  // A discovered model is tried first on subsequent requests; the three required IDs retain their order.
  const initialModels = [...new Set([...(cached && !(GEMINI_MODELS as readonly string[]).includes(cached) ? [cached] : []), ...GEMINI_MODELS])];
  const attempted = new Set<string>();

  const attemptModel = async (model: string): Promise<{ text: string; model: string } | null> => {
    attempted.add(model);
    const isConfiguredModel = (GEMINI_MODELS as readonly string[]).includes(model);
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
      lastStatus = 503; lastCode = "gemini_network_error";
      if (isConfiguredModel) allInitialModelsWere404 = false;
      return null;
    }
    if (!response.ok) {
      if (response.status === 404 && cachedModel?.name === model) cachedModel = undefined;
      const details = await response.clone().text().catch(() => "");
      lastStatus = /API_KEY_INVALID|API key not valid|invalid api key/i.test(details) ? 498 : response.status;
      lastCode = diagnosticCodeForStatus(lastStatus);
      if (isConfiguredModel && response.status !== 404) allInitialModelsWere404 = false;
      return null;
    }
    try {
      const payload: any = await response.json();
      const responseParts = payload?.candidates?.[0]?.content?.parts;
      const text = Array.isArray(responseParts) ? responseParts.map((part: any) => typeof part?.text === "string" ? part.text : "").join("\n").trim() : "";
      if (text) {
        cachedModel = { name: model, expiresAt: Date.now() + MODEL_CACHE_TTL_MS };
        return { text, model };
      }
      lastStatus = 502; lastCode = "gemini_empty_response";
      if (isConfiguredModel) allInitialModelsWere404 = false;
    } catch {
      lastStatus = 502; lastCode = "gemini_empty_response";
      if (isConfiguredModel) allInitialModelsWere404 = false;
    }
    return null;
  };

  for (const model of initialModels) {
    const result = await attemptModel(model);
    if (result) return result;
  }

  // Discover only after all three configured IDs returned HTTP 404.
  if (allInitialModelsWere404) {
    try {
      const discovered = await discoverGeminiModels(key, fetcher);
      for (const model of discovered.filter((name) => !attempted.has(name)).slice(0, 3)) {
        const result = await attemptModel(model);
        if (result) return result;
      }
    } catch {
      // Preserve the last safe provider diagnostic; never expose API-key or response details.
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
  if (code === "gemini_404") return "لم يُعثر على نموذج متاح للتحليل في حساب Gemini. أبلغ مسؤول النظام للتحقق من صلاحية النماذج.";
  if (code === "json_parse_error" || code === "gemini_empty_response") return "وصل رد غير مكتمل من خدمة التحليل. أعد المحاولة، وإذا تكرر الخطأ أبلغ مسؤول النظام.";
  return "تعذّر تحليل الدرس حالياً بسبب مشكلة في خدمة الذكاء الاصطناعي. حاول مجدداً بعد قليل.";
}
