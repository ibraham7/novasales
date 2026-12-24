/**
 * Calls over WhatsApp: the words and rules that need no database. A call is placed through the company's one WhatsApp
 * session, so only one call can be on the line at a time.
 */
export const CALL_STATUSES = ["requested", "ringing", "in_call", "answered", "no_answer", "busy", "failed", "cancelled"] as const;
export type CallStatus = (typeof CALL_STATUSES)[number];

export const CALL_STATUS_LABELS: Record<CallStatus, string> = {
  requested: "جارِ الطلب",
  ringing: "يرن",
  in_call: "مكالمة جارية",
  answered: "ردّ",
  no_answer: "ما ردّ",
  busy: "مشغول",
  failed: "فشلت",
  cancelled: "أُلغيت",
};

/** A call that still holds the line. */
export const ACTIVE_STATUSES: readonly CallStatus[] = ["requested", "ringing", "in_call"];

/** A call left «active» longer than this (a crash, a lost update) no longer blocks the line. */
export const STALE_ACTIVE_MS = 2 * 60 * 60_000;

/** Before the customer answers a call lasts at most about a minute; an older one was lost on the way. */
export const STALE_REQUESTED_MS = 2 * 60_000;
export const STALE_RINGING_MS = 3 * 60_000;

/** Why a call did not go out while the calling service is not running yet (phase 1 only records the attempt). */
export const SERVICE_OFF_REASON = "خدمة الاتصال غير مفعّلة بعد: سُجّلت المحاولة فقط";

export const isCallStatus = (v: unknown): v is CallStatus => typeof v === "string" && (CALL_STATUSES as readonly string[]).includes(v);

/** True for an «active» call that cannot really be on the line any more. */
export function isLostCall(call: { status: string; started_at: string }, now: number): boolean {
  if (!(ACTIVE_STATUSES as readonly string[]).includes(call.status)) return false;
  const limit = call.status === "requested" ? STALE_REQUESTED_MS : call.status === "ringing" ? STALE_RINGING_MS : STALE_ACTIVE_MS;
  return now - Date.parse(call.started_at) >= limit;
}

/** True when one of these calls still holds the shared line at `now`. */
export function lineBusy(calls: { status: string; started_at: string }[], now: number): boolean {
  return calls.some((c) => (ACTIVE_STATUSES as readonly string[]).includes(c.status) && !isLostCall(c, now));
}

/** What a report from the calling service changes, and from which statuses: a call only moves forward. */
export function reportPatch(r: { status: CallStatus; seconds?: number | null; reason?: string | null; at: number }): { from: CallStatus[]; patch: Record<string, unknown> } {
  const at = new Date(r.at).toISOString();
  const patch: Record<string, unknown> = { status: r.status, updated_at: at };
  if (r.status === "ringing") return { from: ["requested"], patch };
  if (r.status === "in_call") return { from: ["requested", "ringing"], patch: { ...patch, answered_at: at } };
  return { from: [...ACTIVE_STATUSES], patch: { ...patch, ended_at: at, duration_seconds: r.seconds ?? null, failure_reason: r.reason ?? null } };
}

/**
 * The number to dial for a customer: their main WhatsApp number, else the first one. Only digits; a value that cannot be a
 * phone number (too short or too long) gives null, so no call is attempted to it.
 */
export function pickPhone(points: { identifier: string; is_primary?: boolean | null }[]): string | null {
  const sorted = [...points].sort((a, b) => Number(!!b.is_primary) - Number(!!a.is_primary));
  for (const p of sorted) {
    const digits = String(p.identifier ?? "").split("@")[0]!.replace(/\D/g, "");
    if (digits.length >= 7 && digits.length <= 15) return digits;
  }
  return null;
}

/** «1:05», «12:00», «1:02:03»: a call's length for people. Null or negative gives «—». */
export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return "—";
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${pad(m)}:${pad(r)}` : `${m}:${pad(r)}`;
}

/** The table is missing from the database (its SQL was not run yet). */
export function isMissingTable(message: string): boolean {
  return /call_logs/i.test(message) && /(does not exist|schema cache|not find)/i.test(message);
}

export const MISSING_TABLE_MESSAGE = "سجل المكالمات غير مفعّل بعد: يلزم تشغيل ملف SQL الخاص به";
