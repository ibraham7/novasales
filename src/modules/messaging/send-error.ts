/** Turns a raw provider error into a short Arabic reason a sales agent can act on. */
export function friendlySendError(raw: unknown): string {
  const t = String(raw ?? "").toLowerCase();
  if (!t) return "تعذّر الإرسال";
  if (/not.*connected|disconnect|logged out|connection closed|session.*(closed|not found)|instance.*(not|does)|غير مرتبط|غير متصل/.test(t))
    return "واتساب غير مرتبط — أعد ربط الرقم من الإعدادات";
  if (/not.*(on|registered).*whatsapp|exists.*false|no.*whatsapp|\"exists\"|غير مسجّ?ل|غير مسجل|غير موجود على واتساب/.test(t)) return "هذا الرقم غير موجود على واتساب";
  if (/rate|too many|429/.test(t)) return "إرسال كثير بوقت قصير — انتظر قليلاً";
  if (/timeout|timed out|econn|network|fetch failed|50\d/.test(t)) return "مشكلة اتصال بخدمة واتساب — أعد المحاولة";
  if (/حماية|مؤقتاً|paused/.test(t)) return "الإرسال من هذا الرقم متوقف مؤقتاً لحمايته";
  return "تعذّر الإرسال";
}
