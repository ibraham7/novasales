// A message WhatsApp held back reaches us minutes or hours after it was written. It is saved under the time it was written, so the
// chat reads in the real order (a reply from the phone stays after its question); `media_meta.arrived_at` says when we got it.
import { dayKey, dayLabel } from "@/lib/chat-day";

const LATE_MS = 60_000;
const SAY_SO_MS = 5 * 60_000;

/** What to save on top of the message row; empty for a message that came on time (or has no usable time). */
export function lateFields(occurredAt: string, now: Date = new Date()): { created_at?: string; arrived_at?: string } {
  const late = now.getTime() - new Date(occurredAt).getTime();
  if (!(late > LATE_MS)) return {};
  return { created_at: occurredAt, ...(late > SAY_SO_MS ? { arrived_at: now.toISOString() } : {}) };
}

/** «وصلت متأخرة: 4:10 م», with the day when it is not the day it was written; null for a message that came on time. */
export function lateLabel(message: { created_at: string; media_meta?: unknown }): string | null {
  const arrived = (message.media_meta as { arrived_at?: unknown } | null | undefined)?.arrived_at;
  if (typeof arrived !== "string" || Number.isNaN(new Date(arrived).getTime())) return null;
  const time = new Date(arrived).toLocaleTimeString("ar", { hour: "2-digit", minute: "2-digit" });
  return `وصلت متأخرة: ${dayKey(arrived) === dayKey(message.created_at) ? "" : `${dayLabel(arrived)} `}${time}`;
}
