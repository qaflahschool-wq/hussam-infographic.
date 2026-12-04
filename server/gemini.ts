export const GEMINI_MODELS = ["gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-3-flash-preview", "gemini-3.1-flash-lite"] as const;
export type GeminiImage = { mimeType?: string; data: string };
export type GeminiDiagnosticCode = "missing_api_key" | "gemini_400" | "gemini_403" | "gemini_404" | "gemini_429" | "gemini_413" | "gemini_5xx" | "gemini_network_error" | "json_parse_error" | "gemini_empty_response" | "models_list_400" | "models_list_401" | "models_list_403" | "models_list_404" | "models_list_429" | "models_list_5xx" | "models_list_network_error" | "models_list_invalid_response";
export type ListedGeminiModel = { name?: string; supportedGenerationMethods?: string[] };
export type GeminiModelListResult = { httpStatus: number | null; models: string[]; diagnosticCode?: string };

const MODEL_CACHE_TTL_MS = 10 * 60 * 1000;
let cachedModel: { name: string; expiresAt: number } | undefined;

export function resetGeminiModelCache(): void {
  cachedModel = undefined;
}

export function cleanGeminiModelName(rawName: string): string {
  return String(rawName || "").replace(/^models\//, "").trim();
}
export function cleanBase64(value: string): string {
  return String(value || "").replace(/^data:[^,]*;base64,/i, "").replace(/\s/g, "");
}
export function safeParseGeminiJson(rawText: string): unknown {
  const unfenced = String(rawText || "").trim().replace(/^\uFEFF/, "")
    .replace(/\x60{3}(?:json)?/gi, "").trim();
  const start = unfenced.indexOf("{");
  if (start < 0) throw new SyntaxError("Gemini response did not contain a JSON object");
  let depth = 0, inString = false, escaped = false, end = -1;
  for (let i = start; i < unfenced.length; i++) {
    const ch = unfenced[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) { end = i; break; }
  }
  if (end < 0) throw new SyntaxError("Gemini response contained an incomplete JSON object");
  const candidate = unfenced.slice(start, end + 1);
  let repaired = "", quoted = false, escape = false;
  for (const ch of candidate) {
    const code = ch.charCodeAt(0);
    if (quoted && code < 0x20) {
      repaired += ch === "\n" ? "\\n" : ch === "\r" ? "\\r" : ch === "\t" ? "\\t" : "\\u" + code.toString(16).padStart(4, "0");
      continue;
    }
    repaired += ch;
    if (quoted) {
      if (escape) escape = false;
      else if (ch === "\\") escape = true;
      else if (ch === '"') quoted = false;
    } else if (ch === '"') quoted = true;
  }
  return JSON.parse(repaired);
}
export function parseGeminiJson(value: string): unknown {
  return safeParseGeminiJson(value);
}
export type GeminiProbeResult = { ok: boolean; status: number | null; url: string; error?: string };
function shortProviderMessage(value: string): string {
  try {
    const parsed: any = JSON.parse(value);
    const message = typeof parsed?.error?.message === "string" ? parsed.error.message : "";
    if (message) return message.replace(/AIza[0-9A-Za-z_-]{20,}/g, "[redacted]").replace(/key=[^&\s]+/gi, "key=[redacted]").slice(0, 240);
  } catch {}
  return String(value || "Gemini provider returned an empty error").replace(/AIza[0-9A-Za-z_-]{20,}/g, "[redacted]").replace(/key=[^&\s]+/gi, "key=[redacted]").slice(0, 240);
}
export async function probeGeminiGenerateContent(apiKey: string, model = "gemini-2.5-flash", fetcher: typeof fetch = fetch): Promise<GeminiProbeResult> {
  const key = String(apiKey || "").trim();
  const cleanModel = cleanGeminiModelName(model);
  const url = "https://generativelanguage.googleapis.com/v1beta/models/" + cleanModel + ":generateContent";
  if (!key) return { ok: false, status: null, url, error: "Gemini API key is missing" };
  try {
    const response = await fetcher(url + "?key=" + encodeURIComponent(key), {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ parts: [{ text: "Reply with OK." }] }], generationConfig: { temperature: 0, maxOutputTokens: 8 } }),
    });
    if (response.ok) return { ok: true, status: response.status, url };
    const details = await response.text().catch(() => "");
    return { ok: false, status: response.status, url, error: shortProviderMessage(details) };
  } catch (error) {
    return { ok: false, status: null, url, error: "Network error calling Gemini generateContent" };
  }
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
function modelsListDiagnostic(status: number): string {
  if (status === 400 || status === 401 || status === 403 || status === 404 || status === 429) return "models_list_" + status;
  return status >= 500 ? "models_list_5xx" : "models_list_network_error";
}
export function rankAvailableGeminiModels(models: ListedGeminiModel[]): string[] {
  const preferred = GEMINI_MODELS as readonly string[];
  return [...new Set(models
    .filter((model) => Array.isArray(model.supportedGenerationMethods) && model.supportedGenerationMethods.includes("generateContent"))
    .map((model) => cleanGeminiModelName(String(model.name || "")))
    .filter((name) => !!name && /^(?:gemini(?:-|$)|gemma-3(?:-|$))/i.test(name)
      && !/(?:embedding|imagen|tts|aqa|veo)/i.test(name)
      && !/-image(?:-|$)/i.test(name)))]
    .sort((a, b) => {
      const ai = preferred.indexOf(a), bi = preferred.indexOf(b);
      if (ai >= 0 || bi >= 0) return (ai < 0 ? Number.MAX_SAFE_INTEGER : ai) - (bi < 0 ? Number.MAX_SAFE_INTEGER : bi);
      const tier = (name: string) => /^gemini/i.test(name) && /flash/i.test(name) ? 0 : /^gemini/i.test(name) ? 1 : /^gemma-3/i.test(name) ? 2 : 3;
      return tier(a) - tier(b) || a.localeCompare(b);
    });
}
export async function listAvailableGeminiModels(apiKey: string, fetcher: typeof fetch = fetch): Promise<GeminiModelListResult> {
  const key = String(apiKey || "").trim();
  if (!key) return { httpStatus: null, models: [], diagnosticCode: "missing_api_key" };
  let response: Response;
  try {
    response = await fetcher("https://generativelanguage.googleapis.com/v1beta/models?key=" + encodeURIComponent(key), {
      method: "GET", headers: { Accept: "application/json" },
    });
  } catch {
    console.warn("[gemini/models-list]", "models_list_network_error", "network");
    return { httpStatus: null, models: [], diagnosticCode: "models_list_network_error" };
  }
  if (!response.ok) {
    const diagnosticCode = modelsListDiagnostic(response.status);
    console.warn("[gemini/models-list]", diagnosticCode, response.status);
    return { httpStatus: response.status, models: [], diagnosticCode };
  }
  try {
    const payload: any = await response.json();
    return { httpStatus: response.status, models: rankAvailableGeminiModels(Array.isArray(payload?.models) ? payload.models : []) };
  } catch {
    console.warn("[gemini/models-list]", "models_list_invalid_response", response.status);
    return { httpStatus: response.status, models: [], diagnosticCode: "models_list_invalid_response" };
  }
}
export async function generateWithFallback(
  apiKey: string,
  prompt: string,
  images: GeminiImage[] = [],
  fetcher: typeof fetch = fetch,
): Promise<{ text: string; model: string; finishReason?: string }> {
  const key = String(apiKey || "").trim();
  if (!key) throw new GeminiProviderError("missing_api_key", 503, "Gemini API key is missing");
  let lastStatus = 502, lastCode: GeminiDiagnosticCode = "gemini_network_error", lastMessage = "";
  let allInitialModelsWere404 = true;
  const now = Date.now();
  const cached = cachedModel && cachedModel.expiresAt > now ? cachedModel.name : undefined;
  if (cachedModel && !cached) cachedModel = undefined;
  const initialModels = [...new Set([...(cached && !(GEMINI_MODELS as readonly string[]).includes(cached) ? [cached] : []), ...GEMINI_MODELS])];
  const attempted = new Set<string>();
  const attemptModel = async (rawName: string): Promise<{ text: string; model: string; finishReason?: string } | null> => {
    const cleanModel = cleanGeminiModelName(rawName);
    if (!cleanModel || cleanModel.includes("/")) return null;
    attempted.add(cleanModel);
    const isConfiguredModel = (GEMINI_MODELS as readonly string[]).includes(cleanModel);
    let response: Response;
    try {
      const parts: any[] = [{ text: prompt }];
      for (const image of images) {
        const data = cleanBase64(image.data);
        if (data) parts.push({ inline_data: { mime_type: image.mimeType || "image/jpeg", data } });
      }
      const url = "https://generativelanguage.googleapis.com/v1beta/models/" + cleanModel + ":generateContent?key=" + encodeURIComponent(key);
      response = await fetcher(url, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ parts }], generationConfig: { responseMimeType: "application/json", temperature: 0.2, maxOutputTokens: 8192 } }),
      });
    } catch {
      lastStatus = 503; lastCode = "gemini_network_error"; lastMessage = "Network error while calling Gemini generateContent";
      if (isConfiguredModel) allInitialModelsWere404 = false;
      return null;
    }
    if (!response.ok) {
      if (response.status === 404 && cachedModel?.name === cleanModel) cachedModel = undefined;
      const details = await response.clone().text().catch(() => "");
      lastMessage = shortProviderMessage(details);
      lastStatus = /API_KEY_INVALID|API key not valid|invalid api key/i.test(details) ? 498 : response.status;
      lastCode = diagnosticCodeForStatus(lastStatus);
      if (isConfiguredModel && response.status !== 404) allInitialModelsWere404 = false;
      return null;
    }
    try {
      const payload: any = await response.json();
      const responseParts = payload?.candidates?.[0]?.content?.parts;
      const finishReason = String(payload?.candidates?.[0]?.finishReason || "");
      const text = Array.isArray(responseParts) ? responseParts.map((part: any) => typeof part?.text === "string" ? part.text : "").join("\n").trim() : "";
      if (text || finishReason === "MAX_TOKENS") {
        cachedModel = { name: cleanModel, expiresAt: Date.now() + MODEL_CACHE_TTL_MS };
        return { text, model: cleanModel, finishReason };
      }
      lastStatus = 502; lastCode = "gemini_empty_response"; lastMessage = "Gemini returned no text content";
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
  if (allInitialModelsWere404) {
    const listed = await listAvailableGeminiModels(key, fetcher);
    if (listed.diagnosticCode) {
      const code = listed.diagnosticCode as GeminiDiagnosticCode;
      throw new GeminiProviderError(code, listed.httpStatus || 502, "Gemini model listing failed: " + code);
    }
    for (const model of listed.models.filter((name) => !attempted.has(name)).slice(0, 3)) {
      const result = await attemptModel(model);
      if (result) return result;
    }
  }
  throw new GeminiProviderError(lastCode, lastStatus, lastMessage || ("Gemini generateContent failed with HTTP " + lastStatus));
}
export async function generateJsonWithRetry<T = unknown>(
  apiKey: string,
  prompt: string,
  images: GeminiImage[] = [],
  fetcher: typeof fetch = fetch,
  parser: (text: string) => T = safeParseGeminiJson as (text: string) => T,
): Promise<{ value: T; model: string; retried: boolean }> {
  const first = await generateWithFallback(apiKey, prompt, images, fetcher);
  let parseFailure: unknown;
  try {
    const value = parser(first.text);
    if (first.finishReason !== "MAX_TOKENS") return { value, model: first.model, retried: false };
  } catch (error) { parseFailure = error; }
  const retryPrompt = prompt + "\n\nإعادة محاولة إلزامية: أعد JSON كاملاً وصالحاً ومختصراً فقط، دون Markdown أو مقدمات. اختصر نصوص البطاقات والأسئلة مع الحفاظ على المعنى. استخدم تسلسل الهروب \\n داخل قيم JSON النصية لفصل السطرين، ولا تضع أسطرًا فعلية غير مهربة داخل النصوص. لا تتجاوز بنية المفاتيح المطلوبة.";
  const retry = await generateWithFallback(apiKey, retryPrompt, images, fetcher);
  try {
    if (retry.finishReason === "MAX_TOKENS") throw new SyntaxError("Gemini retry was also truncated");
    return { value: parser(retry.text), model: retry.model, retried: true };
  } catch (error) {
    throw new SyntaxError("Gemini JSON remained invalid after one automatic retry", { cause: error ?? parseFailure });
  }
}

export function userFacingGeminiError(code: GeminiDiagnosticCode): string {
  if (code === "missing_api_key") return "خدمة الذكاء الاصطناعي غير مهيأة حالياً. يرجى إبلاغ مسؤول النظام.";
  if (code === "gemini_413") return "حجم الصور أو الملفات كبير جداً. قلّل عدد الصور أو أعد رفعها بدقة أقل.";
  if (code === "gemini_429") return "يوجد ضغط مؤقت على خدمة التحليل. انتظر قليلاً ثم أعد المحاولة.";
  if (code === "gemini_403") return "تعذّر الاتصال بخدمة الذكاء الاصطناعي. يرجى مراجعة صلاحية مفتاح Gemini لدى مسؤول النظام.";
  if (code === "gemini_400") return "لم تتمكن خدمة التحليل من قبول الطلب. تحقق من محتوى الملف ثم أعد المحاولة.";
  if (code === "gemini_404") return "لم يُعثر على نموذج متاح للتحليل في حساب Gemini. أبلغ مسؤول النظام للتحقق من صلاحية النماذج.";
  if (code.startsWith("models_list_")) return "تعذّر قراءة قائمة نماذج Gemini. رمز التشخيص: " + code + ". تحقق من صلاحية المفتاح وإعدادات المشروع لدى مسؤول النظام.";
  if (code === "json_parse_error" || code === "gemini_empty_response") return "وصل رد غير مكتمل من خدمة التحليل. أعد المحاولة، وإذا تكرر الخطأ أبلغ مسؤول النظام.";
  return "تعذّر تحليل الدرس حالياً بسبب مشكلة في خدمة الذكاء الاصطناعي. حاول مجدداً بعد قليل.";
}


/** True when both learner-facing summaries contain at least 35% Arabic-script characters. */
export function hasSufficientArabic(result: unknown): boolean {
  const root = result && typeof result === "object" ? result as any : {};
  const summary = root.summary && typeof root.summary === "object" ? root.summary : {};
  const ratio = (value: unknown) => {
    const text = typeof value === "string" ? value : "";
    const meaningful = [...text].filter((char) => !/\s/u.test(char));
    if (meaningful.length === 0) return false;
    const arabic = (text.match(/[\u0600-\u06FF]/g) || []).length;
    return arabic / meaningful.length >= 0.35;
  };
  return ratio(summary.simple) && ratio(summary.medium);
}

/** Runs at most one corrective rewrite when either required summary drifts from Arabic. */
export async function withArabicCorrection<T>(
  initial: T,
  rewrite: () => Promise<T>,
  isSufficient: (value: T) => boolean = hasSufficientArabic,
): Promise<T> {
  if (isSufficient(initial)) return initial;
  const corrected = await rewrite();
  if (!isSufficient(corrected)) throw new SyntaxError("Gemini Arabic rewrite did not meet the required Arabic-language threshold");
  return corrected;
}
