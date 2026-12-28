/** The arguments of a tool: one description serves both Claude (as JSON Schema) and the check on what it sends. Pure. */
export type Field =
  | { type: "string"; description: string; enum?: readonly string[]; maxLength?: number; minLength?: number }
  | { type: "integer"; description: string; minimum: number; maximum: number }
  | { type: "boolean"; description: string }
  | { type: "array"; description: string; items: { type: "string" }; maxItems: number; minItems?: number };
export type Fields = Record<string, Field>;
export type Args = Record<string, any>;

export const schemaOf = (fields: Fields, required: string[] = []) => ({ type: "object", properties: fields, ...(required.length ? { required } : {}), additionalProperties: false });

/** What was sent, checked; throws a sentence Claude can act on. An empty text or null counts as «not given». */
export function readArgs(fields: Fields, required: string[], sent: Record<string, unknown>): Args {
  const out: Args = {};
  const unknown = Object.keys(sent).filter((k) => !Object.hasOwn(fields, k));
  if (unknown.length) throw new Error(`حقول غير معروفة: ${unknown.map((k) => k.slice(0, 40)).join("، ")}. المتاح: ${Object.keys(fields).join("، ") || "لا شيء"}`);
  for (const [name, f] of Object.entries(fields)) {
    const v = sent[name];
    const given = v !== undefined && v !== null && !(typeof v === "string" && !v.trim());
    if (!given) {
      if (required.includes(name)) throw new Error(`الحقل ${name} إلزامي: ${f.description}`);
      continue;
    }
    const wrong = (why: string) => new Error(`الحقل ${name}: ${why}`);
    if (f.type === "string") {
      if (typeof v !== "string") throw wrong("يجب أن يكون نصاً");
      const text = v.trim();
      if (f.enum && !f.enum.includes(text)) throw wrong(`القيم المتاحة: ${f.enum.join("، ")}`);
      if (text.length > (f.maxLength ?? 200)) throw wrong(`الحد الأقصى ${f.maxLength ?? 200} حرفاً`);
      if (text.length < (f.minLength ?? 0)) throw wrong(`الحد الأدنى ${f.minLength} أحرف`);
      out[name] = text;
    } else if (f.type === "integer") {
      const n = typeof v === "string" ? Number(v) : v;
      if (typeof n !== "number" || !Number.isInteger(n) || n < f.minimum || n > f.maximum) throw wrong(`يجب أن يكون رقماً بين ${f.minimum} و${f.maximum}`);
      out[name] = n;
    } else if (f.type === "boolean") {
      if (v !== true && v !== false && v !== "true" && v !== "false") throw wrong("يجب أن يكون true أو false");
      out[name] = v === true || v === "true";
    } else {
      if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) throw wrong("يجب أن يكون قائمة نصوص");
      const list = [...new Set(v.map((x: string) => x.trim()).filter(Boolean))];
      if (list.length > f.maxItems) throw wrong(`الحد الأقصى ${f.maxItems} عنصراً`);
      if (list.length < (f.minItems ?? 0)) throw wrong(`الحد الأدنى ${f.minItems}`);
      out[name] = list;
    }
  }
  return out;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: string) => UUID.test(v);
export function uuids(list: string[], name: string): string[] {
  const bad = list.find((v) => !isUuid(v));
  if (bad !== undefined) throw new Error(`الحقل ${name}: «${bad.slice(0, 50)}» ليس معرّفاً صحيحاً؛ خذ المعرّف من نتيجة أداة أخرى`);
  return list;
}

const fold = (s: string) => s.toLowerCase().replace(/[\u064b-\u0652\u0640]/g, "").replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/\s+/g, " ").trim();
export const includesText = (text: string | null | undefined, wanted: string) => fold(String(text ?? "")).includes(fold(wanted));

/** Things found by id, by exact name, or by a part of the name. Two people called «أحمد» both match: the caller decides if that is fine. */
export function pick<T extends { id: string; name: string }>(list: T[], wanted: string): T[] {
  const exact = list.filter((x) => x.id === wanted || fold(x.name) === fold(wanted));
  return exact.length ? exact : list.filter((x) => fold(x.name).includes(fold(wanted)));
}
