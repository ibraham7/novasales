import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/lib/toast";
import { getStageLabels, saveStageLabels } from "@/modules/channels";

const NONE = "none";

/** One WhatsApp number: which label on its phone each pipeline stage puts on the customer's chat. */
export function StageLabelsDialog({ accountId, title, onClose }: { accountId: string; title: string; onClose: () => void }) {
  const qc = useQueryClient();
  const load = useServerFn(getStageLabels);
  const save = useServerFn(saveStageLabels);
  const { data, error, isPending } = useQuery({
    queryKey: ["stage-labels", accountId],
    queryFn: () => load({ data: { accountId } }),
    // Read once: a later read would wipe what the manager is typing.
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  const [enabled, setEnabled] = useState(false);
  const [links, setLinks] = useState<Record<string, string>>({});
  const [names, setNames] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!data) return;
    setEnabled(data.enabled);
    setLinks(Object.fromEntries(data.links.map((l) => [l.stageId, l.labelId])));
    setNames(Object.fromEntries(data.labels.map((l) => [l.id, l.name])));
  }, [data]);

  const saveMut = useMutation({
    mutationFn: () =>
      save({
        data: {
          accountId,
          enabled,
          links: Object.entries(links).map(([stageId, labelId]) => ({ stageId, labelId })),
          names: data!.labels.flatMap((l) => {
            const name = (names[l.id] ?? "").trim();
            return name && name !== l.name ? [{ labelId: l.id, name }] : [];
          }),
        },
      }),
    onSuccess: () => {
      toast.success(enabled ? "تم الحفظ. الليبل يتغيّر مع كل نقل جديد من الآن." : "تم الحفظ");
      void qc.invalidateQueries({ queryKey: ["stage-labels", accountId] });
      onClose();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "تعذّر الحفظ"),
  });

  const labelName = (id: string) => names[id]?.trim() || `ليبل رقم ${id}`;
  const nothingLinked = Object.keys(links).length === 0;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent dir="rtl" className="max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>المراحل وليبلز واتساب</DialogTitle>
          <p className="text-sm text-muted-foreground">{title}</p>
        </DialogHeader>

        {isPending ? <p className="py-8 text-center text-muted-foreground">جارٍ التحميل...</p> : null}
        {error ? <p className="py-6 text-center text-sm text-destructive">{error instanceof Error ? error.message : "تعذّر التحميل"}</p> : null}

        {data ? (
          <div className="space-y-5">
            <div className="flex items-start justify-between gap-4 rounded-lg border p-3">
              <div className="space-y-1">
                <Label htmlFor="stage-labels-on">تغيير الليبل على الجوال مع المرحلة</Label>
                <p className="text-xs text-muted-foreground">
                  عند نقل التذكرة يوضع ليبل مرحلتها على المحادثة خلال دقيقة تقريباً، ويُزال ليبل المرحلة السابقة الذي وضعه النظام. الليبلز الأخرى التي وضعها الموظف بيده لا تُمس. التذاكر الموجودة في مراحلها الآن لا تتغيّر.
                </p>
              </div>
              <Switch id="stage-labels-on" checked={enabled} onCheckedChange={setEnabled} />
            </div>

            {!data.engineAnswered ? (
              <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs">تعذّر قراءة الليبلز من الجوال الآن. المعروض هو آخر ما حُفظ.</p>
            ) : null}
            {data.lastError ? (
              <p className="rounded-md border border-destructive/40 bg-destructive/10 p-2 text-xs">آخر ليبل فشل: {data.lastError}</p>
            ) : null}

            {data.labels.length === 0 ? (
              <p className="text-sm text-muted-foreground">لا توجد ليبلز على هذا الجوال. أنشئها من تطبيق واتساب للأعمال ثم افتح هذه النافذة من جديد.</p>
            ) : (
              <>
                <section className="space-y-2">
                  <h3 className="text-sm font-semibold">الليبلز الموجودة على الجوال</h3>
                  <p className="text-xs text-muted-foreground">
                    الاسم العربي لا يصل دائماً. اكتبه هنا، أو اضغط «مزامنة الرقم» ثم عدّل اسم الليبل على الجوال ليصل وحده.
                  </p>
                  {data.labels.map((l) => (
                    <div key={l.id} className="flex items-center gap-2">
                      <span className="w-20 shrink-0 text-xs text-muted-foreground">رقم {l.id}</span>
                      <Input
                        aria-label={`اسم الليبل رقم ${l.id}`}
                        value={names[l.id] ?? ""}
                        maxLength={100}
                        placeholder="اكتب اسمه كما يظهر على الجوال"
                        onChange={(e) => setNames((v) => ({ ...v, [l.id]: e.target.value }))}
                      />
                    </div>
                  ))}
                </section>

                {data.pipelines.map((p) => (
                  <section key={p.id} className="space-y-2">
                    <h3 className="text-sm font-semibold">{p.name}</h3>
                    {p.stages.map((s) => (
                      <div key={s.id} className="flex items-center justify-between gap-3">
                        <span className="min-w-0 truncate text-sm">{s.name}</span>
                        <Select
                          value={links[s.id] ?? NONE}
                          onValueChange={(v) =>
                            setLinks(({ [s.id]: _old, ...rest }) => (v === NONE ? rest : { ...rest, [s.id]: v }))
                          }
                        >
                          <SelectTrigger className="w-48 shrink-0" aria-label={`ليبل مرحلة ${s.name}`}><SelectValue /></SelectTrigger>
                          <SelectContent dir="rtl">
                            <SelectItem value={NONE}>بدون ليبل</SelectItem>
                            {data.labels.map((l) => <SelectItem key={l.id} value={l.id}>{labelName(l.id)}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </div>
                    ))}
                  </section>
                ))}
              </>
            )}

            <p className="text-xs text-muted-foreground">
              بعد أول نقل تأكد من ظهور الليبل على الجوال. إذا لم يظهر، سجّل خروج «Evolution API» من الأجهزة المرتبطة على الجوال نفسه، ثم اضغط «QR» على بطاقة الرقم واربطه من جديد.
            </p>
          </div>
        ) : null}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>إلغاء</Button>
          <Button disabled={!data || saveMut.isPending || (enabled && nothingLinked)} onClick={() => saveMut.mutate()}>
            {saveMut.isPending ? "..." : "حفظ"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
