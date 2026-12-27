import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, Paperclip, Smile, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/lib/toast";
import { createTemplateUpload, prepareTemplateAttachment } from "@/modules/campaigns";
import { attachmentProblem, type AttachmentKind } from "@/modules/campaigns/attachment";
import { AttachmentPreview, STICKER_NOTE, type AttachmentView } from "./attachment-preview";
import { FILE_ACCEPT, STICKER_ACCEPT, kindOfFile, toPhoto, toSticker } from "./attachment-file";

export type ChosenAttachment = AttachmentView & { path: string };

/** Chooses the template's attachment: uploads it, waits for a video to be prepared, and shows it. */
export function AttachmentField({
  value,
  onChange,
  onBusy,
}: {
  value: AttachmentView | null;
  onChange: (next: ChosenAttachment | null) => void;
  onBusy: (busy: boolean) => void;
}) {
  const createUpload = useServerFn(createTemplateUpload);
  const prepare = useServerFn(prepareTemplateAttachment);
  const fileInput = useRef<HTMLInputElement>(null);
  const stickerInput = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<string | null>(null);
  // Closing the window drops an upload that is still running.
  const alive = useRef(true);
  const preview = useRef<string | null>(null);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (preview.current) URL.revokeObjectURL(preview.current);
    };
  }, []);

  async function attach(original: File, asSticker: boolean) {
    const kind: AttachmentKind | null = asSticker ? "sticker" : kindOfFile(original);
    if (!kind) return void toast.error("نوع الملف غير مدعوم؛ اختر صورة أو فيديو أو PDF");
    onBusy(true);
    setStep("جارٍ رفع الملف…");
    try {
      const file = kind === "sticker" ? await toSticker(original) : kind === "image" ? await toPhoto(original) : original;
      const name = file.name.slice(-150);
      const problem = attachmentProblem(kind, name, file.size);
      if (problem) throw new Error(problem);
      const up = await createUpload({ data: { kind, name, size: file.size } });
      const { error } = await supabase.storage
        .from("crm-files")
        .uploadToSignedUrl(up.path, up.token, file, { contentType: file.type || "application/octet-stream", upsert: false });
      if (error) throw new Error(error.message || "فشل رفع الملف");
      let ready = await prepare({ data: { kind, path: up.path, name } });
      while (ready.state === "working") {
        if (!alive.current) return;
        setStep("جارٍ تجهيز الفيديو لواتساب… قد يأخذ عدة دقائق، لا تغلق النافذة");
        await new Promise((done) => setTimeout(done, 3000));
        ready = await prepare({ data: { kind, path: up.path, name } });
      }
      if (ready.state === "failed") throw new Error(ready.error);
      if (!alive.current) return;
      if (preview.current) URL.revokeObjectURL(preview.current);
      preview.current = URL.createObjectURL(file);
      onChange({ kind, path: ready.attachment.path, name: ready.attachment.name, url: preview.current });
    } catch (e) {
      if (alive.current) toast.error(e instanceof Error ? e.message : "فشل رفع الملف");
    } finally {
      if (alive.current) {
        setStep(null);
        onBusy(false);
      }
    }
  }

  const input = (ref: typeof fileInput, accept: string, asSticker: boolean, label: string) => (
    <input
      ref={ref}
      type="file"
      accept={accept}
      aria-label={label}
      className="hidden"
      onChange={(e) => {
        const file = e.target.files?.[0];
        e.target.value = "";
        if (file) void attach(file, asSticker);
      }}
    />
  );

  return (
    <div className="space-y-2">
      {input(fileInput, FILE_ACCEPT, false, "ملف المرفق")}
      {input(stickerInput, STICKER_ACCEPT, true, "صورة الستكر")}
      {step ? (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin" /> {step}
        </p>
      ) : (
        <>
          {value && (
            <div className="flex items-start gap-2">
              <div className="min-w-0"><AttachmentPreview attachment={value} /></div>
              <Button type="button" size="sm" variant="ghost" aria-label="إزالة المرفق" title="إزالة المرفق" onClick={() => onChange(null)}>
                <X className="h-4 w-4" />
              </Button>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => fileInput.current?.click()}>
              <Paperclip className="ml-1 h-4 w-4" /> صورة أو فيديو أو PDF
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => stickerInput.current?.click()}>
              <Smile className="ml-1 h-4 w-4" /> ستكر
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            {value?.kind === "sticker" ? STICKER_NOTE : "مرفق واحد لكل قالب، والنص يصل تحته. الصورة تُحوّل إلى ستكر تلقائيًا عند اختيار «ستكر» (ثابت، غير متحرك)."}
          </p>
        </>
      )}
    </div>
  );
}
