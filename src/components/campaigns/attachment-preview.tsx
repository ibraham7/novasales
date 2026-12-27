import { FileText } from "lucide-react";
import { attachmentLabel, type AttachmentKind } from "@/modules/campaigns/attachment";

export type AttachmentView = { kind: AttachmentKind; name: string; url: string | null };

/** The attachment of a campaign template, as the customer will get it. */
export function AttachmentPreview({ attachment }: { attachment: AttachmentView }) {
  const { kind, name, url } = attachment;
  if (url && kind === "image") return <img src={url} alt={name} loading="lazy" className="max-h-48 max-w-full rounded-lg object-contain" />;
  if (url && kind === "sticker") return <img src={url} alt={name} loading="lazy" className="h-28 w-28 object-contain" />;
  if (url && kind === "video") return <video src={url} controls preload="metadata" playsInline className="max-h-48 max-w-full rounded-lg bg-black" />;
  const file = (
    <>
      <FileText className="h-4 w-4 shrink-0" />
      <span className="truncate" dir="auto">{kind === "document" ? name : `${attachmentLabel(kind)}: ${name}`}</span>
    </>
  );
  const style = "inline-flex max-w-full items-center gap-2 rounded-lg border bg-muted/50 px-3 py-2 text-sm";
  return url ? <a href={url} target="_blank" rel="noreferrer" className={`${style} hover:bg-muted`}>{file}</a> : <span className={style}>{file}</span>;
}

export const STICKER_NOTE = "واتساب لا يعرض نصًا مع الستكر: يصل الستكر أولًا ثم النص برسالة ثانية، فيُحسب كل عميل رسالتين. يعمل مع الأرقام المربوطة بالـQR فقط.";
