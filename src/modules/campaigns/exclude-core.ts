/** «Do not send to whoever already got campaign X»: who counts as reached, and taking them out of a new campaign. Pure. */

/** A worker stopped in the middle of a send: the message may have gone out, so the person counts as reached. */
export const INTERRUPTED = "انقطع التنفيذ؛ تحقق من واتساب قبل إعادة الإرسال";

/** Campaigns that still send what waits in their queue. */
const LIVE = ["scheduled", "running", "paused"];

/** Did this person get the earlier campaign, or are they about to? A failed or skipped message means no: they still get the new one. */
export function wasReached(row: { status: string; error?: string | null }, campaignStatus: string): boolean {
  if (["sent", "delivered", "read", "sending"].includes(row.status)) return true;
  if (row.status === "queued") return LIVE.includes(campaignStatus);
  return row.status === "failed" && row.error === INTERRUPTED;
}

/** The same person is known by number or by customer card: a changed number or a merged card does not bring a second message. */
export function withoutReached<T extends { contact_id: string; phone: string }>(recipients: T[], reached: { contact_id: string | null; phone: string }[]): { kept: T[]; excluded: number } {
  const contacts = new Set(reached.map((r) => r.contact_id).filter(Boolean));
  const phones = new Set(reached.map((r) => r.phone));
  const kept = recipients.filter((r) => !contacts.has(r.contact_id) && !phones.has(r.phone));
  return { kept, excluded: recipients.length - kept.length };
}
