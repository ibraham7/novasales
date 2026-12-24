// The rules of the chat screen that need no browser, so they can be tested.

export type ChatMessageRow = {
  id: string;
  from_me: boolean;
  content: string | null;
  status: string;
  created_at: string;
  message_type?: string;
  media_url?: string | null;
  media_meta?: { file_name?: string | null; send_error?: string | null; rich?: unknown } | null;
  reply_to_message_id?: string | null;
  reply_to_snapshot?: ReplySnapshot | null;
};

export type ReplySnapshot = {
  from_me?: boolean;
  content?: string | null;
  message_type?: string | null;
  media_meta?: { file_name?: string | null } | null;
};

/** A message on its way. `copiesBefore`: how many same messages the chat already had, so its own copy is recognised when it arrives. */
export type PendingRow = ChatMessageRow & { replyToMessageId?: string; copiesBefore: number };

const sameMessage = (a: ChatMessageRow, b: ChatMessageRow) =>
  b.from_me &&
  (a.message_type ?? "text") === (b.message_type ?? "text") &&
  (a.content ?? "") === (b.content ?? "") &&
  (a.media_meta?.file_name ?? "") === (b.media_meta?.file_name ?? "");

/** How many copies of `message` the chat shows now (sent ones and the ones still on their way). */
export function countCopies(message: ChatMessageRow, saved: ChatMessageRow[], pending: ChatMessageRow[] = []): number {
  return [...saved, ...pending].filter((row) => row.id !== message.id && sameMessage(message, row)).length;
}

/** Saved messages, then the ones on their way. One whose saved copy is already in the chat is left out, so it never shows twice. */
export function withPending(saved: ChatMessageRow[], pending: PendingRow[]): ChatMessageRow[] {
  return [...saved, ...pending.filter((row) => row.status !== "sending" || countCopies(row, saved) <= row.copiesBefore)];
}

const GROUP_MS = 5 * 60_000;

/** Does `message` continue the bubble above it (same side, same day, within five minutes)? */
export function continuesGroup(previous: ChatMessageRow | undefined, message: ChatMessageRow): boolean {
  if (!previous || previous.from_me !== message.from_me) return false;
  const a = new Date(previous.created_at);
  const b = new Date(message.created_at);
  return a.toDateString() === b.toDateString() && b.getTime() - a.getTime() < GROUP_MS;
}

export function replyPreview(snapshot: ReplySnapshot): string {
  if (snapshot.content) return snapshot.content.slice(0, 160);
  switch (snapshot.message_type) {
    case "image": return "📷 صورة";
    case "video": return "🎬 فيديو";
    case "audio": return "🎙️ رسالة صوتية";
    case "document": return `📎 ${snapshot.media_meta?.file_name ?? "ملف"}`;
    default: return "رسالة";
  }
}

export type TextPart = { text: string; href?: string };

/** Splits a message into plain text and web links (only http, https and www). */
export function splitLinks(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let from = 0;
  for (const match of text.matchAll(/(?:https?:\/\/|www\.)[^\s<>"']+/gi)) {
    const url = match[0].replace(/[.,،؛;:!?؟)\]}»]+$/, "");
    if (url.length < 8) continue;
    if (match.index > from) parts.push({ text: text.slice(from, match.index) });
    parts.push({ text: url, href: /^www\./i.test(url) ? `https://${url}` : url });
    from = match.index + url.length;
  }
  if (from < text.length) parts.push({ text: text.slice(from) });
  return parts;
}

const LINK_LIFE_MS = 45 * 60_000; // The server signs links for an hour.

/**
 * The server signs every file link anew on each load, so the same photo came with a new address and was downloaded again whenever
 * a message arrived. This keeps the first address of a file while it is still good.
 */
export function createLinkKeeper(now: () => number = Date.now) {
  const kept = new Map<string, { url: string; at: number }>();
  return function keep<T extends { id: string; media_url?: string | null }>(messages: T[]): T[] {
    for (const [id, link] of kept) if (now() - link.at >= LINK_LIFE_MS) kept.delete(id);
    return messages.map((message) => {
      const url = message.media_url;
      if (!url || !/^https?:/.test(url)) return message;
      const old = kept.get(message.id);
      if (old && old.url.split("?")[0] === url.split("?")[0]) return { ...message, media_url: old.url };
      kept.set(message.id, { url, at: now() });
      return message;
    });
  };
}
