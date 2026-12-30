/**
 * Google Gemini over plain HTTPS (Interactions API, https://aistudio.google.com/docs). `store: false`: Google does not keep
 * the conversation for later retrieval. The key travels in a header only, so it never ends up in an address or a log.
 */
import { AI_MODELS, ANSWER_SCHEMA } from "./rules.ts";

const BASE = "https://generativelanguage.googleapis.com/v1beta";

export type MediaPart = { type: "document" | "image" | "audio"; data: string; mime_type: string };
export type AskInput = { key: string; model: string; system: string; prompt: string; media: MediaPart[]; /** Ordinary text back, and room for a long one, instead of the assistant's fixed form. */ plain?: boolean };
export type AskResult = { text: string; inputTokens: number | null; outputTokens: number | null };

/** `retry`: worth another try in a moment. `config`: the manager has to fix something (key, billing, model). */
export class AiError extends Error {
  kind: "retry" | "config" | "blocked";
  constructor(kind: "retry" | "config" | "blocked", message: string) {
    super(message);
    this.kind = kind;
  }
}

export function requestBody(input: Omit<AskInput, "key">) {
  return {
    model: input.model,
    store: false,
    system_instruction: input.system,
    input: [{ type: "user_input", content: [...input.media, { type: "text", text: input.prompt }] }],
    // The limit includes the model's thinking, so it is well above the longest reply.
    generation_config: { max_output_tokens: input.plain ? 16_384 : 4096, thinking_level: AI_MODELS.find((m) => m.id === input.model)?.thinking ?? "low" },
    ...(input.plain ? {} : { response_format: { type: "text", mime_type: "application/json", schema: ANSWER_SCHEMA } }),
  };
}

export function errorFor(status: number, code: string): AiError {
  if (code === "quota_exceeded") return new AiError("config", "انتهت الحصة اليومية لمفتاح Gemini");
  if (status === 401 || code === "authentication") return new AiError("config", "مفتاح Gemini غير صحيح أو منتهي");
  if (status === 402) return new AiError("config", "رصيد حساب Gemini انتهى");
  if (status === 403) return new AiError("config", "مفتاح Gemini لا يملك صلاحية، أو الحساب يحتاج تفعيل الدفع");
  if (status === 404) return new AiError("config", "نموذج Gemini المختار غير متاح لهذا المفتاح");
  // Kept apart: 429 is the key's own limit (the free plan is tight), the rest is Google's side.
  if (status === 429) return new AiError("retry", "وصل مفتاح Gemini إلى حد الطلبات المسموح لهذا النموذج؛ انتظر دقيقة، أو فعّل الدفع، أو اختر نموذجاً آخر");
  if (status === 408 || status >= 500) return new AiError("retry", `خدمة Gemini مشغولة حالياً (${status})`);
  return new AiError("config", `رفضت خدمة Gemini الطلب (${code || status})`);
}

const BLOCKED = new Set(["safety", "recitation", "language", "prohibited_content", "spii", "blocklist", "content_blocked"]);

export function readAnswer(body: any): AskResult {
  const code = String(body?.errors?.[0]?.code ?? "");
  if (body?.status !== "completed") {
    if (BLOCKED.has(code)) throw new AiError("blocked", "حجبت خدمة Gemini الرد على هذه الرسالة");
    throw new AiError("retry", `لم يكتمل رد Gemini (${code || body?.status || "بلا حالة"})`);
  }
  const text = (body.steps ?? [])
    .filter((s: any) => s?.type === "model_output")
    .flatMap((s: any) => s.content ?? [])
    .filter((c: any) => c?.type === "text")
    .map((c: any) => c.text ?? "")
    .join("");
  const count = (v: unknown) => (typeof v === "number" ? v : null);
  return { text, inputTokens: count(body.usage?.total_input_tokens), outputTokens: count(body.usage?.total_output_tokens) };
}

async function call(path: string, key: string, init: RequestInit, timeoutMs: number, fetcher: typeof fetch): Promise<any> {
  let res: Response;
  try {
    res = await fetcher(`${BASE}${path}`, {
      ...init,
      headers: { "content-type": "application/json", "x-goog-api-key": key, "api-revision": "2026-05-20" },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new AiError("retry", "تعذر الوصول إلى خدمة Gemini");
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    // Seen in practice: the error may come inside a list, with a number as its code and the name in `status`.
    const error = (Array.isArray(body) ? body[0] : body)?.error;
    const code = typeof error?.code === "string" ? error.code : String(error?.status ?? "").toLowerCase();
    if (BLOCKED.has(code)) throw new AiError("blocked", "حجبت خدمة Gemini الرد على هذه الرسالة");
    // An invalid key comes back as a plain 400 that only names the key in its text.
    if (res.status === 400 && /api key/i.test(String(error?.message ?? ""))) throw errorFor(401, "authentication");
    throw errorFor(res.status, code);
  }
  return body;
}

export async function askGemini(input: AskInput, fetcher: typeof fetch = fetch): Promise<AskResult> {
  const { key, ...rest } = input;
  return readAnswer(await call("/interactions", key, { method: "POST", body: JSON.stringify(requestBody(rest)) }, 45_000, fetcher));
}

/** Does this key work with this model? Reads the model's card, so it costs nothing. */
export async function checkKey(key: string, model: string, fetcher: typeof fetch = fetch): Promise<void> {
  await call(`/models/${encodeURIComponent(model)}`, key, { method: "GET" }, 15_000, fetcher);
}
