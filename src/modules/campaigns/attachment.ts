/**
 * The attachment of a campaign template: one photo, video, PDF or sticker. It lives in the template's `media_url` as
 * `crm-files/<path>#kind=…&name=…&size=…`, so every saved version keeps its own file. The path is always built by the
 * server, under the organization's own folder. Pure: used by the pages, the server and the tests.
 */
export type AttachmentKind = "image" | "video" | "document" | "sticker";
export type Attachment = { kind: AttachmentKind; path: string; name: string; size: number };

const BUCKET = "crm-files/";
const MB = 1024 * 1024;
export const ATTACHMENT_LIMITS: Record<AttachmentKind, number> = { image: 5 * MB, video: 200 * MB, document: 20 * MB, sticker: MB };
/** WhatsApp takes a video up to this size, and only MP4 plays everywhere: anything else is re-encoded once, before the campaign. */
export const VIDEO_READY_BYTES = 16 * MB;
/** A caption longer than WhatsApp's limit (1024) is refused; this leaves room for the customer's name. */
export const CAPTION_MAX = 950;

const EXTENSIONS: Record<AttachmentKind, Record<string, string>> = {
  image: { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png" },
  video: { mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm", "3gp": "video/3gpp" },
  document: { pdf: "application/pdf" },
  sticker: { webp: "image/webp", png: "image/png" },
};
const KIND_LABELS: Record<AttachmentKind, string> = { image: "📷 صورة", video: "🎬 فيديو", document: "📎 ملف PDF", sticker: "🙂 ستكر" };
export const attachmentLabel = (kind: AttachmentKind) => KIND_LABELS[kind];

const extensionOf = (name: string) => (/\.([A-Za-z0-9]{1,5})$/.exec(name)?.[1] ?? "").toLowerCase();
/** The file's type by its extension, never by what the browser claimed. Null: not allowed for this kind. */
export const attachmentMime = (kind: AttachmentKind, name: string): string | null => EXTENSIONS[kind][extensionOf(name)] ?? null;

/** Why this file cannot be attached, or null. */
export function attachmentProblem(kind: AttachmentKind, name: string, size: number): string | null {
  if (!attachmentMime(kind, name)) return `نوع الملف غير مدعوم؛ المسموح: ${Object.keys(EXTENSIONS[kind]).join("، ").toUpperCase()}`;
  if (!(size > 0)) return "الملف فارغ";
  if (size > ATTACHMENT_LIMITS[kind]) return `الملف كبير؛ الحد الأقصى ${ATTACHMENT_LIMITS[kind] / MB}MB`;
  return null;
}
export const videoNeedsEncoding = (path: string, size: number) => extensionOf(path) !== "mp4" || size > VIDEO_READY_BYTES;
export const encodedVideoPath = (path: string) => `${path.replace(/\.[^./]+$/, "")}-wa.mp4`;

export const attachmentFolder = (organizationId: string) => `campaign-media/${organizationId}`;
/** Is this path a file directly inside the organization's own campaign folder? */
export const isOwnAttachmentPath = (path: string, organizationId: string) =>
  path.startsWith(`${attachmentFolder(organizationId)}/`) && /^[A-Za-z0-9-]+\.[a-z0-9]+$/.test(path.slice(attachmentFolder(organizationId).length + 1));

export function encodeAttachment(a: Attachment): string {
  return `${BUCKET}${a.path}#${new URLSearchParams({ kind: a.kind, name: a.name, size: String(a.size) })}`;
}
export function parseAttachment(value: string | null | undefined): Attachment | null {
  if (!value?.startsWith(BUCKET)) return null;
  const hash = value.indexOf("#");
  if (hash < 0) return null;
  const info = new URLSearchParams(value.slice(hash + 1));
  const kind = info.get("kind") as AttachmentKind;
  if (!Object.hasOwn(EXTENSIONS, kind)) return null;
  return { kind, path: value.slice(BUCKET.length, hash), name: info.get("name") || "file", size: Number(info.get("size")) || 0 };
}
/** What a chat message stores to show the file. */
export const storedUrl = (a: Attachment) => `${BUCKET}${a.path}`;

/** WhatsApp shows no text on a sticker: it goes alone and the text follows as a second message. */
export type Part = { type: "text"; text: string } | { type: "media"; attachment: Attachment; caption: string | null };
export function messageParts(body: string, attachment: Attachment | null): Part[] {
  if (!attachment) return [{ type: "text", text: body }];
  if (attachment.kind === "sticker") return [{ type: "media", attachment, caption: null }, { type: "text", text: body }];
  return [{ type: "media", attachment, caption: body }];
}

/**
 * Sends the parts in order and reports each one as soon as WhatsApp accepted it. Never retries: after an unclear
 * answer the message may have arrived, and a customer must not get it twice.
 */
export async function sendParts(
  parts: Part[],
  deps: { send: (part: Part) => Promise<string | null>; onSent: (part: Part, externalId: string | null) => Promise<void>; pause: () => Promise<unknown> },
): Promise<{ externalId: string | null; error: string | null }> {
  let externalId: string | null = null;
  for (const [i, part] of parts.entries()) {
    if (i > 0) await deps.pause();
    try {
      externalId = await deps.send(part);
    } catch (e) {
      const reason = e instanceof Error ? e.message : "فشل الإرسال";
      return { externalId: null, error: i > 0 ? `وصل الستكر ولم يصل النص: ${reason}` : reason };
    }
    // Bookkeeping must never turn a message WhatsApp accepted into a failure.
    await deps.onSent(part, externalId).catch((e) => console.error("[messaging.send] saving the sent message failed", e));
  }
  return { externalId, error: null };
}
