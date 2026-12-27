/** Campaign attachments on the server: checking the stored file, preparing a video, and handing the file to WhatsApp. */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  attachmentFolder,
  attachmentMime,
  attachmentProblem,
  encodedVideoPath,
  isOwnAttachmentPath,
  parseAttachment,
  videoNeedsEncoding,
  type Attachment,
  type AttachmentKind,
} from "./attachment";

const storage = () => (supabaseAdmin as any).storage.from("crm-files");

/** The stored file's size, or 0 when it is not there. */
async function storedSize(path: string): Promise<number> {
  const slash = path.lastIndexOf("/");
  const name = path.slice(slash + 1);
  const { data } = await storage().list(path.slice(0, slash), { search: name, limit: 5 });
  return Number((data ?? []).find((o: any) => o.name === name)?.metadata?.size ?? 0);
}

export async function signedLink(path: string, seconds: number): Promise<string> {
  const { data, error } = await storage().createSignedUrl(path, seconds);
  if (error || !data?.signedUrl) throw new Error("تعذر فتح ملف المرفق");
  return data.signedUrl;
}

// Videos are encoded one after another: the server has one core.
const jobs = new Map<string, { error: string | null }>();
let queue: Promise<unknown> = Promise.resolve();

function encodeVideo(source: string, target: string) {
  const job = { error: null as string | null };
  jobs.set(source, job);
  queue = queue.then(async () => {
    try {
      const { compressVideoFromUrl } = await import("@/modules/messaging/video-compress.server");
      const out = await compressVideoFromUrl(await signedLink(source, 3600));
      const { error } = await storage().upload(target, out, { contentType: "video/mp4", upsert: true });
      if (error) throw new Error(error.message);
      jobs.delete(source);
      await storage().remove([source]);
    } catch (e) {
      console.error("[campaigns] video encoding failed", e instanceof Error ? e.message : e);
      job.error = "تعذر تجهيز الفيديو؛ جرّب فيديو أقصر أو بصيغة MP4 أصغر من 16MB";
    }
  });
}

export type PreparedAttachment = { state: "ready"; attachment: Attachment } | { state: "working" } | { state: "failed"; error: string };

/** Checks an uploaded file, and turns a video WhatsApp would refuse into one it takes (in the background: ask again until ready). */
export async function prepareAttachment(organizationId: string, input: { path: string; kind: AttachmentKind; name: string }): Promise<PreparedAttachment> {
  const { path, kind, name } = input;
  if (!isOwnAttachmentPath(path, organizationId)) throw new Error("مسار الملف غير صالح");
  if (kind === "video") {
    const target = encodedVideoPath(path);
    const encoded = await storedSize(target);
    if (encoded) return { state: "ready", attachment: { kind, path: target, name: `${name.replace(/\.[^.]+$/, "")}.mp4`, size: encoded } };
  }
  const job = jobs.get(path);
  if (job?.error) {
    jobs.delete(path);
    return { state: "failed", error: job.error };
  }
  if (job) return { state: "working" };
  const size = await storedSize(path);
  if (!size) return { state: "failed", error: "لم يصل الملف إلى التخزين؛ أعد المحاولة" };
  const problem = attachmentProblem(kind, path, size);
  if (problem) {
    await storage().remove([path]);
    return { state: "failed", error: problem };
  }
  if (kind === "video" && videoNeedsEncoding(path, size)) {
    encodeVideo(path, encodedVideoPath(path));
    return { state: "working" };
  }
  return { state: "ready", attachment: { kind, path, name, size } };
}

export async function createUpload(organizationId: string, input: { kind: AttachmentKind; name: string; size: number }) {
  const problem = attachmentProblem(input.kind, input.name, input.size);
  if (problem) throw new Error(problem);
  const { ensureLimit } = await import("@/modules/billing/entitlements.server");
  await ensureLimit("storage_mb", input.size / 1048576, organizationId);
  const extension = input.name.slice(input.name.lastIndexOf(".") + 1).toLowerCase();
  const path = `${attachmentFolder(organizationId)}/${crypto.randomUUID()}.${extension}`;
  const { data, error } = await storage().createSignedUploadUrl(path);
  if (error || !data?.token) throw new Error("فشل تجهيز رابط الرفع");
  return { path, token: data.token as string };
}

/** Throws when the number cannot send this template's attachment. */
export async function assertNumberCanSend(accountId: string, mediaUrl: string | null | undefined) {
  const attachment = parseAttachment(mediaUrl);
  if (!attachment) return;
  const { resolveAccountProvider } = await import("@/modules/channels/whatsapp/registry.server");
  const { provider } = await resolveAccountProvider(accountId);
  if (attachment.kind === "sticker" && !provider.capabilities.supportsSticker)
    throw new Error("هذا الرقم لا يدعم إرسال الستكرات؛ اختر رقمًا مربوطًا بالـQR أو قالبًا بدون ستكر");
  if (!provider.capabilities.supportsMedia) throw new Error("هذا الرقم لا يدعم إرسال المرفقات؛ اختر رقمًا آخر أو قالبًا بدون مرفق");
}

// The WhatsApp server refuses request bodies over about 1 MB, so only a small file travels inside the request. The same
// file goes to every customer of the campaign: it is read from storage once (a path never changes its content).
const INLINE_BYTES = 700 * 1024;
const inline = new Map<string, string>();

async function mediaFor(a: Attachment): Promise<string> {
  if (a.size > INLINE_BYTES) return signedLink(a.path, 24 * 3600);
  const known = inline.get(a.path);
  if (known) return known;
  const { data, error } = await storage().download(a.path);
  if (error || !data) throw new Error("ملف المرفق غير موجود في التخزين");
  const base64 = Buffer.from(await data.arrayBuffer()).toString("base64");
  if (inline.size >= 20) inline.delete(inline.keys().next().value!);
  inline.set(a.path, base64);
  return base64;
}

export async function sendAttachment(accountId: string, phone: string, a: Attachment, caption: string | null) {
  const { opSendMedia, opSendSticker } = await import("@/modules/channels/whatsapp/channel-ops.server");
  const media = await mediaFor(a);
  if (a.kind === "sticker") return opSendSticker(accountId, phone, media);
  return opSendMedia(accountId, phone, { mediatype: a.kind, media, mimetype: attachmentMime(a.kind, a.path) ?? undefined, fileName: a.name, caption: caption ?? undefined });
}
