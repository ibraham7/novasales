import { createFileRoute, Link } from "@tanstack/react-router";
import { formatDateTime } from "@/lib/utils";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "@/lib/toast";
import { askConfirm } from "@/components/ui/confirm-dialog";
import { ArrowRight, Plus, Trash2, History } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  listTemplates,
  deleteTemplate,
  listTemplateVersions,
} from "@/modules/campaigns";
import { attachmentLabel, parseAttachment } from "@/modules/campaigns/attachment";
import { TemplateDialog, type EditedTemplate } from "@/components/campaigns/template-dialog";
import { AttachmentPreview } from "@/components/campaigns/attachment-preview";

export const Route = createFileRoute("/_authenticated/campaigns/templates")({
  head: () => ({ meta: [{ title: "قوالب الحملات - NovaSales" }] }),
  component: TemplatesPage,
});

function TemplatesPage() {
  const qc = useQueryClient();
  const listFn = useServerFn(listTemplates);
  const delFn = useServerFn(deleteTemplate);
  const versFn = useServerFn(listTemplateVersions);
  const q = useQuery({ queryKey: ["templates"], queryFn: () => listFn() });

  const [editing, setEditing] = useState<{ template: EditedTemplate | null } | null>(null);
  const [historyId, setHistoryId] = useState<string | null>(null);
  const versQ = useQuery({
    queryKey: ["template-versions", historyId],
    queryFn: () => versFn({ data: { templateId: historyId! } }),
    enabled: !!historyId,
  });

  const delMut = useMutation({
    mutationFn: (id: string) => delFn({ data: { id } }),
    onSuccess: () => {
      toast.success("تم الحذف");
      qc.invalidateQueries({ queryKey: ["templates"] });
    },
    onError: (e: any) => toast.error(e.message),
  });

  return (
    <div className="p-3 sm:p-6 lg:p-8 space-y-6 min-w-0" dir="rtl">
      <div className="flex flex-wrap gap-3 items-center justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <Link to="/campaigns">
            <Button size="sm" variant="ghost">
              <ArrowRight className="h-4 w-4" />
            </Button>
          </Link>
          <h1 className="text-2xl font-bold">قوالب الحملات</h1>
        </div>
        <Button data-tour="ctpl-new" disabled={!q.data?.canManage} onClick={() => setEditing({ template: null })}>
          <Plus className="h-4 w-4 ml-1" /> قالب جديد
        </Button>
        <TemplateDialog open={!!editing} template={editing?.template ?? null} onOpenChange={(open) => !open && setEditing(null)} />
      </div>

      {q.isPending && <Card className="p-8">جارٍ التحميل…</Card>}
      {q.isError && (
        <Card className="p-8 text-destructive">
          تعذر تحميل البيانات. <Button onClick={() => q.refetch()}>إعادة المحاولة</Button>
        </Card>
      )}
      <div className="grid grid-cols-1 gap-3">
        {(q.data?.templates ?? []).map((t: any) => (
          <Card key={t.id} className="p-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="min-w-0 basis-full sm:flex-1 sm:basis-0">
                <div className="flex items-center gap-2">
                  <span className="font-semibold">{t.name}</span>
                  <Badge variant="outline">v{t.version}</Badge>
                </div>
                {t.attachment && (
                  <div className="mt-2">
                    <AttachmentPreview attachment={t.attachment} />
                  </div>
                )}
                <div className="text-sm text-muted-foreground mt-1 whitespace-pre-wrap">
                  {t.body}
                </div>
              </div>
              <Button
                size="sm"
                variant="outline"
                disabled={!q.data?.canManage}
                onClick={() => setEditing({ template: t })}
              >
                تعديل
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setHistoryId(t.id)}>
                <History className="h-3 w-3" />
              </Button>
              <Button
                validate
                size="sm"
                variant="ghost"
                disabled={!q.data?.canManage || delMut.isPending}
                aria-label="حذف القالب"
                onClick={async () => {
                  if (
                    await askConfirm({
                      title: `حذف قالب «${t.name}»؟`,
                      description: "يُحذف القالب نهائيًا. لا يمكن حذف قالب تستخدمه حملة.",
                      confirmLabel: "حذف",
                      destructive: true,
                    })
                  )
                    delMut.mutate(t.id);
                }}
              >
                <Trash2 className="h-3 w-3" />
              </Button>
            </div>
          </Card>
        ))}
        {q.data?.templates.length === 0 && (
          <Card className="p-8 text-center text-muted-foreground">لا توجد قوالب.</Card>
        )}
      </div>

      <Dialog open={!!historyId} onOpenChange={(v) => !v && setHistoryId(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>سجل النسخ</DialogTitle>
          </DialogHeader>
          {versQ.isError && <p className="text-destructive">تعذر تحميل سجل النسخ</p>}
          {versQ.isPending && <p>جارٍ تحميل النسخ…</p>}
          <div className="space-y-2 max-h-96 overflow-auto">
            {(versQ.data?.versions ?? [])
              .map((v: any) => ({ ...v, file: parseAttachment(v.media_url) }))
              .map((v: any) => (
              <Card key={v.id} className="p-3">
                <div className="flex items-center gap-2">
                  <Badge>v{v.version}</Badge>
                  <span className="text-xs text-muted-foreground">
                    {formatDateTime(v.created_at)}
                  </span>
                </div>
                {v.file && (
                  <p className="mt-2 text-xs">
                    {attachmentLabel(v.file.kind)}: <bdi>{v.file.name}</bdi>
                  </p>
                )}
                <pre className="text-xs whitespace-pre-wrap mt-2">{v.body}</pre>
              </Card>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
