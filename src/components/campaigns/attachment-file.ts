import type { AttachmentKind } from "@/modules/campaigns/attachment";

/** What the «attach» button accepts. The sticker has its own button. */
export const FILE_ACCEPT = "image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm,video/3gpp,application/pdf,.mov";
export const STICKER_ACCEPT = "image/png,image/jpeg,image/webp";
const PHOTO_MAX_SIDE = 2048;
const PHOTO_AS_IS_BYTES = 2 * 1024 * 1024;
const STICKER_SIDE = 512;

export function kindOfFile(file: File): Exclude<AttachmentKind, "sticker"> | null {
  if (["image/jpeg", "image/png", "image/webp"].includes(file.type)) return "image";
  if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) return "document";
  if (["video/mp4", "video/quicktime", "video/webm", "video/3gpp"].includes(file.type) || /\.(mp4|mov|webm|3gp)$/i.test(file.name)) return "video";
  return null;
}

async function redraw(file: File, size: (w: number, h: number) => { canvas: [number, number]; draw: [number, number, number, number] }, type: string, background?: string) {
  const picture = await createImageBitmap(file).catch(() => null);
  if (!picture) throw new Error("تعذر قراءة الصورة؛ جرّب صورة PNG أو JPG");
  const { canvas: [cw, ch], draw } = size(picture.width, picture.height);
  const canvas = document.createElement("canvas");
  canvas.width = cw;
  canvas.height = ch;
  const g = canvas.getContext("2d")!;
  if (background) {
    g.fillStyle = background;
    g.fillRect(0, 0, cw, ch);
  }
  g.imageSmoothingQuality = "high";
  g.drawImage(picture, ...draw);
  picture.close();
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, type, 0.88));
  if (!blob) throw new Error("تعذر تحويل الصورة");
  return blob;
}
const renamed = (name: string, extension: string) => `${name.replace(/\.[^.]+$/, "").slice(0, 100) || "file"}.${extension}`;

/** A photo WhatsApp takes as it is; a big one or a WebP becomes a JPEG of a sensible size (it goes to every customer). */
export async function toPhoto(file: File): Promise<File> {
  if (file.type !== "image/webp" && file.size <= PHOTO_AS_IS_BYTES) return file;
  const blob = await redraw(file, (w, h) => {
    const k = Math.min(1, PHOTO_MAX_SIDE / Math.max(w, h));
    const [cw, ch] = [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
    return { canvas: [cw, ch], draw: [0, 0, cw, ch] };
  }, "image/jpeg", "#fff");
  return new File([blob], renamed(file.name, "jpg"), { type: "image/jpeg" });
}

/** A sticker: 512×512 with the whole picture inside and a transparent background. Safari cannot write WebP and gives a PNG. */
export async function toSticker(file: File): Promise<File> {
  const blob = await redraw(file, (w, h) => {
    const k = STICKER_SIDE / Math.max(w, h);
    return { canvas: [STICKER_SIDE, STICKER_SIDE], draw: [(STICKER_SIDE - w * k) / 2, (STICKER_SIDE - h * k) / 2, w * k, h * k] };
  }, "image/webp");
  const extension = blob.type === "image/webp" ? "webp" : "png";
  return new File([blob], renamed(file.name, extension), { type: blob.type });
}
