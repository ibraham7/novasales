/** How the system's data is written for Claude: short, readable text. Pure. */
import { addDays, isValidTimeZone, localParts, zonedToUtc } from "@/modules/calendar/time";

export const DEFAULT_ZONE = "Europe/Istanbul";
/** claude.ai cuts a tool result at about 150,000 characters; staying under it means nothing is lost without notice. */
export const RESULT_CHARS = 110_000;
const MESSAGE_CHARS = 2_000;

export const zoneOf = (timezone: unknown) => (typeof timezone === "string" && isValidTimeZone(timezone) ? timezone : DEFAULT_ZONE);

/** «2026-12-28 14:05» in the organization's time. */
export function stamp(iso: string | null | undefined, zone: string): string {
  const ms = iso ? Date.parse(iso) : NaN;
  if (Number.isNaN(ms)) return "—";
  const { date, minutes } = localParts(ms, zone);
  return `${date} ${clock(minutes)}`;
}
const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(Math.floor(minutes % 60)).padStart(2, "0")}`;

/** A day («2026-12-28», the organization's day) or a full time → UTC. `end` takes the end of that day. */
export function moment(value: string, zone: string, end = false): string {
  const text = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    if (!Number.isNaN(Date.parse(text)) && new Date(text).toISOString().slice(0, 10) === text) {
      const day = end ? addDays(text, 1) : text;
      // Midnight can be skipped by daylight saving: the day then starts an hour later.
      const at = zonedToUtc(day, "00:00", zone) ?? zonedToUtc(day, "01:00", zone);
      if (at !== null) return new Date(at).toISOString();
    }
  } else {
    // A time without a zone is the organization's own time.
    const local = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::\d{2})?$/.exec(text);
    const ms = local ? (zonedToUtc(local[1]!, local[2]!, zone) ?? NaN) : Date.parse(text);
    if (!Number.isNaN(ms)) return new Date(ms).toISOString();
  }
  throw new Error(`التاريخ «${text.slice(0, 40)}» غير مفهوم. اكتبه مثل 2026-12-28 أو 2026-12-28 14:00`);
}

/** One line: a customer's name or a title must not be able to start a new line of ours. */
export const oneLine = (text: unknown, max = 200) => {
  const line = String(text ?? "").replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max)}…` : line;
};

const MEDIA: Record<string, string> = { image: "صورة", video: "فيديو", audio: "رسالة صوتية", document: "ملف", sticker: "ستكر", location: "موقع" };
export type Msg = { id?: string; created_at: string; direction: string; content: string | null; message_type: string; media_url?: string | null; media_meta?: any; is_internal?: boolean; status?: string | null; sent_by_user_id?: string | null };

const OPENED = new Set(["image", "video", "document", "sticker"]);
/** What a message says. A voice note is its written-out words; what has to be opened to be seen carries its media_id. Its own line breaks are indented, so text a customer wrote never looks like a line of the transcript. */
export function messageText(m: Msg): string {
  const kind = MEDIA[m.message_type];
  const file = m.message_type === "document" && m.media_meta?.file_name ? ` ${oneLine(m.media_meta.file_name, 80)}` : "";
  const body = String(m.content ?? "").trim();
  const spoken = m.message_type === "audio" || m.message_type === "video" ? String(m.media_meta?.transcript ?? "").trim() : "";
  const state = m.message_type === "audio" && m.media_url && !spoken ? "، لم تُفرّغ بعد" : "";
  const open = m.id && m.media_url?.startsWith("crm-files/") && OPENED.has(m.message_type) ? ` · media_id: ${m.id}` : "";
  const text = [kind ? `[${kind}${state}${file}${open}]` : "", spoken && `(تفريغ آلي) ${spoken}`, body].filter(Boolean).join(" ") || `[${oneLine(m.message_type, 30)}]`;
  const cut = text.length > MESSAGE_CHARS ? `${text.slice(0, MESSAGE_CHARS)}… (الرسالة أطول)` : text;
  return cut.replace(/\r\n?|[\u2028\u2029\u0085\v\f]/g, "\n").replace(/\n+/g, "\n    ");
}

/** A chat as text, oldest first, with the day written once. `who` names the person on our side. */
export function transcript(messages: Msg[], zone: string, who: (userId: string | null) => string): string {
  let day = "";
  const lines: string[] = [];
  for (const m of messages) {
    const at = localParts(Date.parse(m.created_at), zone);
    if (at.date !== day) lines.push(`[${(day = at.date)}]`);
    const side = m.is_internal ? `ملاحظة داخلية من ${who(m.sent_by_user_id ?? null)}` : m.direction === "outbound" ? who(m.sent_by_user_id ?? null) : "الزبون";
    lines.push(`${clock(at.minutes)} ${side}: ${messageText(m)}${m.direction === "outbound" && m.status === "failed" ? " (لم تُرسل)" : ""}`);
  }
  return lines.join("\n");
}

/** A place in a list ordered by time, latest first, that still holds when new rows arrive on top. */
export type Place = { at: string; id: string };
export const writeCursor = (p: Place) => `${p.at}~${p.id}`;
export function readCursor(cursor: string): Place {
  const [at = "", id = ""] = cursor.split("~");
  if (!id || Number.isNaN(Date.parse(at))) throw new Error("قيمة cursor غير صحيحة؛ أرسلها كما وصلتك من النتيجة السابقة");
  return { at, id };
}
export const newerFirst = (a: Place, b: Place) => Date.parse(b.at) - Date.parse(a.at) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
export const afterPlace = <T extends Place>(rows: T[], place: Place | null): T[] => (place ? rows.filter((r) => newerFirst(place, r) < 0) : rows);

export const money = (value: unknown, currency: unknown) => (Number(value) > 0 ? `${Number(value).toLocaleString("en-US")} ${oneLine(currency || "USD", 5)}` : "");
