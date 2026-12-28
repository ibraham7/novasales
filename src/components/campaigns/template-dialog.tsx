import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "@/lib/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { saveTemplate } from "@/modules/campaigns";
import { CAPTION_MAX } from "@/modules/campaigns/attachment";
import { AttachmentField, type ChosenAttachment } from "@/components/campaigns/attachment-field";
import type { AttachmentView } from "@/components/campaigns/attachment-preview";

export type EditedTemplate = { id: string; name: string; body: string; attachment?: AttachmentView | null };

function extractVars(body: string): string[] {
  const re = /\{\{\s*(\w+)\s*\}\}/g;
  const out = new Set<string>();
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) out.add(m[1]);
  return Array.from(out);
}

/** Writes a template: a new one (`template` null), or a new version of one. Used by the templates page and inside the campaign form. */
export function TemplateDialog({ open, template, onOpenChange, onSaved }: {
  open: boolean;
  template: EditedTemplate | null;
  onOpenChange: (open: boolean) => void;
  onSaved?: (id: string) => void;
}) {
  const qc = useQueryClient();
  const saveFn = useServerFn(saveTemplate);
  const [name, setName] = useState("");
  const [body, setBody] = useState("");
  // The saved attachment is shown until another is chosen; `undefined` = not touched, so it stays as it is.
  const [saved, setSaved] = useState<AttachmentView | null>(null);
  const [chosen, setChosen] = useState<ChosenAttachment | null | undefined>(undefined);
  const [uploading, setUploading] = useState(false);
  const attachment = chosen === undefined ? saved : chosen;
  useEffect(() => {
    if (!open) return;
    setName(template?.name ?? "");
    setBody(template?.body ?? "");
    setSaved(template?.attachment ?? null);
    setChosen(undefined);
    setUploading(false);
    // Filled once per opening: a background refresh of the list must not undo what is being typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const saveMut = useMutation({
    mutationFn: () =>
      saveFn({
        data: {
          id: template?.id,
          name,
          body,
          variables: extractVars(body),
          attachment: chosen ? { kind: chosen.kind, path: chosen.path, name: chosen.name } : chosen,
        },
      }),
    onSuccess: async (r) => {
      toast.success("تم الحفظ");
      await qc.invalidateQueries({ queryKey: ["templates"] });
      onSaved?.(r.id);
      onOpenChange(false);
    },
    onError: (e: any) => toast.error(e.message),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{template ? "تعديل قالب" : "قالب جديد"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <Label>الاسم</Label>
            <Input
              required
              aria-label="اسم القالب"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div>
            <Label>النص (استخدم {`{{name}}`} للمتغيرات)</Label>
            <Textarea
              required
              aria-label="نص القالب"
              rows={6}
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
            {body && (
              <div className="text-xs text-muted-foreground mt-1">
                المتغيرات:{" "}
                {extractVars(body).map((v) => (
                  <Badge key={v} variant="outline" className="ml-1">
                    {v}
                  </Badge>
                ))}
              </div>
            )}
            {attachment && attachment.kind !== "sticker" && body.length > CAPTION_MAX && (
              <p className="mt-1 text-xs text-destructive">
                النص مع المرفق يجب ألا يتجاوز {CAPTION_MAX} حرفًا (الآن {body.length}).
              </p>
            )}
          </div>
          <div>
            <Label>المرفق (اختياري)</Label>
            <AttachmentField value={attachment} onChange={setChosen} onBusy={setUploading} />
          </div>
        </div>
        <DialogFooter>
          <Button validate onClick={() => saveMut.mutate()} disabled={saveMut.isPending || uploading}>
            حفظ
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
