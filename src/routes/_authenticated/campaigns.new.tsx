import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "@/lib/toast";
import { ArrowRight, Users, Clock } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DateTimePicker } from "@/components/ui/date-time-picker";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { saveCampaign, previewCampaignAudience, listTemplates } from "@/modules/campaigns";
import { CampaignAudiencePicker, EMPTY_AUDIENCE, type AudienceChoice } from "@/components/campaigns/audience-picker";
import { AttachmentPreview, STICKER_NOTE } from "@/components/campaigns/attachment-preview";
import { listInstances } from "@/modules/channels";

export const Route = createFileRoute("/_authenticated/campaigns/new")({
  head: () => ({ meta: [{ title: "حملة جديدة - NovaSales" }] }),
  component: NewPage,
});

function NewPage() {
  const nav = useNavigate();
  const save = useServerFn(saveCampaign);
  const preview = useServerFn(previewCampaignAudience);
  const tplFn = useServerFn(listTemplates);
  const instFn = useServerFn(listInstances);
  const tplQ = useQuery({ queryKey: ["templates"], queryFn: () => tplFn() });
  const instQ = useQuery({ queryKey: ["instances"], queryFn: () => instFn() });

  const [step, setStep] = useState(1);
  const [name, setName] = useState("");
  const [accountIds, setAccountIds] = useState<string[]>([]);
  const [templateId, setTemplateId] = useState("");
  const [audience, setAudience] = useState<AudienceChoice>(EMPTY_AUDIENCE);
  const [throttle, setThrottle] = useState(20);
  const [scheduledAt, setScheduledAt] = useState<string>("");

  const template = (tplQ.data?.templates ?? []).find((t: any) => t.id === templateId);

  const audience_filter: any = {
    ...(audience.mode === "stage" ? { lifecycle_stage: audience.lifecycle } : { contact_ids: audience.contactIds }),
    ...(audience.excludeIds.length ? { exclude_campaign_ids: audience.excludeIds } : {}),
  };
  const audienceReady = audience.mode === "stage" || audience.contactIds.length > 0;
  const previewMut = useMutation({
    mutationFn: () => preview({ data: { audience_filter, throttle_per_minute: throttle, channel_account_ids: accountIds } }),
    onError: (e: any) => toast.error(e.message),
  });

  const saveMut = useMutation({
    mutationFn: () =>
      save({
        data: {
          name,
          channel_account_ids: accountIds,
          template_id: templateId,
          audience_filter,
          throttle_per_minute: throttle,
          scheduled_at: scheduledAt ? new Date(scheduledAt).toISOString() : null,
        },
      }),
    onSuccess: (r) => {
      toast.success("تم الحفظ كمسودة؛ يلزم إطلاقها من قائمة الحملات");
      nav({ to: "/campaigns/$id", params: { id: r.id } });
    },
    onError: (e: any) => toast.error(e.message),
  });

  return (
    <div className="p-3 sm:p-6 lg:p-8 max-w-3xl mx-auto space-y-6" dir="rtl">
      <div className="flex items-center gap-3">
        <Link to="/campaigns">
          <Button size="sm" variant="ghost">
            <ArrowRight className="h-4 w-4" />
          </Button>
        </Link>
        <h1 className="text-2xl font-bold">حملة جديدة</h1>
        <div data-tour="cnew-steps" className="flex gap-1 mr-auto">
          {[1, 2, 3, 4].map((n) => (
            <Badge key={n} variant={step >= n ? "default" : "outline"}>
              {n}
            </Badge>
          ))}
        </div>
      </div>

      {(tplQ.isError || instQ.isError) && (
        <Card className="p-4 text-destructive">
          تعذر تحميل القوالب أو جلسات واتساب.{" "}
          <Button
            onClick={() => {
              tplQ.refetch();
              instQ.refetch();
            }}
          >
            إعادة المحاولة
          </Button>
        </Card>
      )}
      {instQ.isSuccess && !(instQ.data ?? []).some((i: any) => i.status === "connected") && (
        <Card className="p-4">اربط جلسة واتساب أولًا من صفحة جلسات واتساب.</Card>
      )}
      <Card data-tour="cnew-form" className="p-6 space-y-4">
        {step === 1 && (
          <>
            <h2 className="text-lg font-semibold">1. المعلومات والقناة</h2>
            <div>
              <Label>اسم الحملة</Label>
              <Input
                required
                aria-label="اسم الحملة"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <div>
              <Label id="campaign-numbers">أرقام واتساب المُرسلة</Label>
              <p className="mb-1 text-xs text-muted-foreground">اختر رقمًا أو أكثر.</p>
              <div role="group" aria-labelledby="campaign-numbers" className="max-h-72 divide-y overflow-y-auto rounded-md border">
                {(instQ.data ?? [])
                  .filter((i: any) => i.status === "connected")
                  .map((i: any) => (
                    <label key={i.id} className={`flex cursor-pointer items-center gap-3 px-3 py-2.5 text-sm hover:bg-muted/50 ${accountIds.includes(i.id) ? "bg-primary/10" : ""}`}>
                      <Checkbox
                        checked={accountIds.includes(i.id)}
                        onCheckedChange={(on) => {
                          setAccountIds((ids) => (on === true ? [...ids, i.id] : ids.filter((id) => id !== i.id)));
                          previewMut.reset();
                        }}
                      />
                      <span className="min-w-0 flex-1 truncate">{i.display_name}</span>
                      <span dir="ltr" className="shrink-0 text-xs tabular-nums text-muted-foreground">{i.phone_number ?? "-"}</span>
                    </label>
                  ))}
              </div>
              {accountIds.length > 1 && (
                <p className="mt-2 text-xs text-muted-foreground">
                  {accountIds.length} أرقام: كل زبون تصله رسالة واحدة من الرقم الذي يحاكيه. من لم يحاكِ أيًا منها تصله من رقم مندوبه، أو يُقسَم بالتساوي.
                </p>
              )}
            </div>
            <div className="flex justify-end">
              <Button validate onClick={() => (accountIds.length ? setStep(2) : toast.error("اختر رقم واتساب واحدًا على الأقل"))}>
                التالي
              </Button>
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <h2 className="text-lg font-semibold">2. القالب</h2>
            <div>
              <Label>القالب</Label>
              <Select value={templateId} onValueChange={setTemplateId}>
                <SelectTrigger required aria-label="القالب">
                  <SelectValue placeholder="اختر" />
                </SelectTrigger>
                <SelectContent>
                  {(tplQ.data?.templates ?? []).map((t: any) => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.name} (v{t.version})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {(tplQ.data?.templates ?? []).length === 0 && (
                <div className="text-xs text-muted-foreground mt-1">
                  لا توجد قوالب —{" "}
                  <Link to="/campaigns/templates" className="underline">
                    أنشئ قالباً
                  </Link>
                </div>
              )}
            </div>
            {templateId && (
              <Card className="space-y-2 p-3 bg-muted/50">
                {template?.attachment && <AttachmentPreview attachment={template.attachment} />}
                <pre className="text-xs whitespace-pre-wrap font-sans">{template?.body}</pre>
                {template?.attachment?.kind === "sticker" && (
                  <p className="text-xs text-amber-600">{STICKER_NOTE}</p>
                )}
              </Card>
            )}
            <div className="flex justify-between">
              <Button variant="outline" onClick={() => setStep(1)}>
                السابق
              </Button>
              <Button validate onClick={() => setStep(3)}>
                التالي
              </Button>
            </div>
          </>
        )}

        {step === 3 && (
          <>
            <h2 className="text-lg font-semibold">3. الجمهور والإيقاع</h2>
            <CampaignAudiencePicker
              value={audience}
              onChange={(next) => {
                setAudience(next);
                previewMut.reset();
              }}
            />
            <div>
              <Label>عدد الرسائل في الدقيقة</Label>
              <Input
                type="number"
                value={throttle}
                onChange={(e) => setThrottle(Math.min(1000, Math.max(1, Number(e.target.value) || 1)))}
                min={1}
                max={1000}
              />
              <p className="mt-1 text-xs text-muted-foreground">
                الرسائل تُوزَّع على الدقيقة بفاصل عشوائي. ننصح بـ 10 إلى 20 في الدقيقة، وأقل للأرقام الجديدة.{accountIds.length > 1 && " العدد للحملة كلها ويتوزع على أرقامها."}
              </p>
            </div>
            <Button
              validate
              variant="outline"
              onClick={() => previewMut.mutate()}
              disabled={previewMut.isPending || !audienceReady}
            >
              <Users className="h-4 w-4 ml-1" /> {previewMut.isPending ? "جارٍ الحساب..." : "معاينة الجمهور"}
            </Button>
            {previewMut.data && (
              <Card className="p-3 bg-muted/50 space-y-1">
                <div className="flex items-center gap-2">
                  <Users className="h-4 w-4" /> <b>{previewMut.data.count}</b> مستلم
                </div>
                {previewMut.data.senders.map((s) => (
                  <div key={s.id} className="text-sm">
                    من «<bdi>{s.name}</bdi>»: <b>{s.count}</b>
                    {s.fresh > 0 && <span className="text-xs text-muted-foreground"> (منهم {s.fresh} بدون محادثة سابقة مع هذه الأرقام)</span>}
                  </div>
                ))}
                {previewMut.data.excluded > 0 && (
                  <div className="text-sm">
                    <b>{previewMut.data.excluded}</b> مستثنى لأن حملة سابقة وصلتهم
                  </div>
                )}
                {previewMut.data.count === 0 && (
                  <div className="text-sm text-destructive">لا يوجد أحد ليستلم هذه الحملة. غيّر المستلمين أو الاستثناء.</div>
                )}
                <div className="flex items-center gap-2">
                  <Clock className="h-4 w-4" /> الوقت المتوقع: <b>{previewMut.data.eta.label}</b>
                </div>
                {previewMut.data.unknownNumbers > 0 && (
                  <div className="text-xs text-amber-600">
                    {previewMut.data.unknownNumbers} جهة اتصال بدون رقم معروف (واتساب يخفي رقمها) لن تُرسل لها الحملة.
                  </div>
                )}
                {previewMut.data.sample.length > 0 && (
                  <div className="text-xs text-muted-foreground pt-1">
                    أمثلة:{" "}
                    {previewMut.data.sample
                      .slice(0, 3)
                      .map((r: any) => r.display_name || r.phone)
                      .join("، ")}
                    ...
                  </div>
                )}
              </Card>
            )}
            <div className="flex justify-between">
              <Button variant="outline" onClick={() => setStep(2)}>
                السابق
              </Button>
              <Button validate disabled={!audienceReady || previewMut.data?.count === 0} onClick={() => setStep(4)}>
                التالي
              </Button>
            </div>
          </>
        )}

        {step === 4 && (
          <>
            <h2 className="text-lg font-semibold">4. الجدولة</h2>
            <div>
              <Label>وقت الإطلاق (اترك فارغاً للإطلاق يدوياً لاحقاً)</Label>
              <DateTimePicker aria-label="وقت الإطلاق" value={scheduledAt} onChange={setScheduledAt} future />
            </div>
            <div className="flex justify-between">
              <Button variant="outline" onClick={() => setStep(3)}>
                السابق
              </Button>
              <Button validate onClick={() => saveMut.mutate()} disabled={saveMut.isPending}>
                حفظ كمسودة
              </Button>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
