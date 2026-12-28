import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useRef, useState } from "react";
import { toast } from "@/lib/toast";
import { ArrowRight, Plus, Users, Clock } from "lucide-react";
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
import { formatDay } from "@/lib/day";
import { getCampaignForm, saveCampaign, previewCampaignAudience, listTemplates } from "@/modules/campaigns";
import type { CampaignForm } from "@/modules/campaigns/setup.server";
import { TemplateDialog, type EditedTemplate } from "@/components/campaigns/template-dialog";
import { CampaignAudiencePicker, EMPTY_AUDIENCE, type AudienceChoice } from "@/components/campaigns/audience-picker";
import { AttachmentPreview, STICKER_NOTE } from "@/components/campaigns/attachment-preview";
import { listInstances } from "@/modules/channels";

const isId = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);

export const Route = createFileRoute("/_authenticated/campaigns/new")({
  // draft: go on with a saved draft. rest: a new campaign for whoever that campaign did not reach.
  validateSearch: (s: Record<string, unknown>) => ({ draft: isId(s.draft) ? s.draft : undefined, rest: isId(s.rest) ? s.rest : undefined }) as { draft?: string; rest?: string },
  head: () => ({ meta: [{ title: "حملة جديدة - NovaSales" }] }),
  component: NewPage,
});

/** «2026-01-31T10:00» in the person's own time, as the date field writes it. */
const localInput = (iso: string) => {
  const d = new Date(iso);
  return `${formatDay(d)}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

function NewPage() {
  const search = Route.useSearch();
  const nav = useNavigate();
  const formFn = useServerFn(getCampaignForm);
  const wanted = search.draft ? `draft:${search.draft}` : search.rest ? `rest:${search.rest}` : "new";
  // The form writes its own draft into the address after the first save; that must not start the form again.
  const session = useRef({ key: `${Date.now()}`, wanted, saved: "" });
  if (session.current.wanted !== wanted) {
    const own = wanted === `draft:${session.current.saved}`;
    session.current = own ? { ...session.current, wanted } : { key: `${session.current.key}+`, wanted, saved: "" };
  }
  const key = session.current.key;
  const start = useRef({ key: "", search });
  if (start.current.key !== key) start.current = { key, search };
  const from = start.current.search;
  const id = from.draft ?? from.rest;
  const q = useQuery({
    queryKey: ["campaign-form", key],
    queryFn: () => formFn({ data: { id: id!, as: from.draft ? "draft" : "rest" } }),
    enabled: !!id,
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: 1,
  });
  if (id && !q.data)
    return (
      <div className="p-3 sm:p-6 lg:p-8 max-w-3xl mx-auto" dir="rtl">
        {q.isError ? (
          <Card className="space-y-3 p-6">
            <p className="text-destructive">{(q.error as Error).message}</p>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => q.refetch()}>إعادة المحاولة</Button>
              <Button variant="outline" onClick={() => nav({ to: "/campaigns" })}>الحملات</Button>
            </div>
          </Card>
        ) : (
          <Card className="p-6">جارٍ تحميل الحملة…</Card>
        )}
      </div>
    );
  return (
    <CampaignFormPage
      key={key}
      initial={id ? q.data! : null}
      onFirstSave={(draft) => {
        session.current.saved = draft;
        nav({ to: "/campaigns/new", search: { draft }, replace: true });
      }}
    />
  );
}

function CampaignFormPage({ initial, onFirstSave }: { initial: CampaignForm | null; onFirstSave: (id: string) => void }) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const save = useServerFn(saveCampaign);
  const preview = useServerFn(previewCampaignAudience);
  const tplFn = useServerFn(listTemplates);
  const instFn = useServerFn(listInstances);
  const tplQ = useQuery({ queryKey: ["templates"], queryFn: () => tplFn() });
  const instQ = useQuery({ queryKey: ["instances"], queryFn: () => instFn() });

  const [step, setStep] = useState(initial?.step ?? 1);
  const [name, setName] = useState(initial?.name ?? "");
  const [accountIds, setAccountIds] = useState<string[]>(initial?.accountIds ?? []);
  const [templateId, setTemplateId] = useState(initial?.templateId ?? "");
  const [audience, setAudience] = useState<AudienceChoice>(initial?.audience ?? EMPTY_AUDIENCE);
  const [throttle, setThrottle] = useState(initial?.throttle ?? 20);
  const [scheduledAt, setScheduledAt] = useState<string>(initial?.scheduledAt ? localInput(initial.scheduledAt) : "");
  const [editing, setEditing] = useState<{ template: EditedTemplate | null } | null>(null);

  const template = (tplQ.data?.templates ?? []).find((t: any) => t.id === templateId);

  const audience_filter: any = {
    ...(audience.mode === "stage" ? { lifecycle_stage: audience.lifecycle } : { contact_ids: audience.contactIds }),
    ...(audience.excludeIds.length ? { exclude_campaign_ids: audience.excludeIds } : {}),
    setup: {
      mode: audience.mode,
      step,
      ...(audience.mode === "pipeline" ? { stage_ids: audience.stages.stageIds, min_days: audience.stages.minDays, unticked: audience.stages.unticked } : {}),
      // Taking the first campaign off the exclusions makes this an ordinary campaign again (a deleted one was never in the list).
      ...(initial?.root && (audience.excludeIds.includes(initial.root) || !initial.audience.excludeIds.includes(initial.root)) ? { root: initial.root } : {}),
    },
  };
  const audienceReady = audience.mode === "stage" || audience.contactIds.length > 0;
  const previewMut = useMutation({
    mutationFn: () => preview({ data: { audience_filter, throttle_per_minute: throttle, channel_account_ids: accountIds } }),
    onError: (e: any) => toast.error(e.message),
  });

  const payload = {
    name: name.trim(),
    channel_account_ids: accountIds,
    template_id: templateId,
    audience_filter,
    throttle_per_minute: throttle,
    scheduled_at: scheduledAt ? new Date(scheduledAt).toISOString() : null,
  };
  // The draft saves itself from the moment it has a name, a number and a text. Saves run one after the other, so there is one draft.
  const signature = JSON.stringify(payload);
  const complete = !!payload.name && accountIds.length > 0 && !!templateId;
  const [draft, setDraft] = useState<{ state: "none" | "saving" | "saved" | "error"; message?: string }>({ state: initial?.draftId ? "saved" : "none" });
  const io = useRef({ id: initial?.draftId ?? null, savedSignature: initial ? signature : "", signature, payload, complete, closed: false, alive: true, queue: Promise.resolve() as Promise<unknown> });
  Object.assign(io.current, { signature, payload, complete });
  const autosave = () => {
    const s = io.current;
    s.queue = s.queue.then(async () => {
      if (s.closed || !s.complete || s.signature === s.savedSignature) return;
      const sent = s.signature;
      if (s.alive) setDraft({ state: "saving" });
      try {
        const r = await save({ data: { ...s.payload, id: s.id ?? undefined, unfinished: true } });
        const first = !s.id;
        s.id = r.id;
        s.savedSignature = sent;
        qc.invalidateQueries({ queryKey: ["campaigns"] });
        if (!s.alive) return;
        setDraft({ state: "saved" });
        if (first) onFirstSave(r.id);
      } catch (e) {
        if (s.alive) setDraft({ state: "error", message: (e as Error).message });
        else toast.error(`لم تُحفظ مسودة الحملة: ${(e as Error).message}`);
      }
    });
  };
  useEffect(() => {
    if (!complete || signature === io.current.savedSignature) return;
    const timer = setTimeout(autosave, 700);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, complete]);
  useEffect(() => {
    const s = io.current;
    s.alive = true;
    // Another tab or app comes in front, or the page closes: do not wait for the delay.
    const hidden = () => document.visibilityState === "hidden" && autosave();
    document.addEventListener("visibilitychange", hidden);
    // Leaving the page: what was changed in the last moment is saved too.
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      s.alive = false;
      autosave();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const saveMut = useMutation({
    mutationFn: async () => {
      const s = io.current;
      await s.queue;
      const r = await save({ data: { ...s.payload, id: s.id ?? undefined } });
      s.id = r.id;
      s.closed = true;
      return r;
    },
    onSuccess: (r) => {
      toast.success("تم الحفظ كمسودة؛ يلزم إطلاقها من قائمة الحملات");
      qc.invalidateQueries({ queryKey: ["campaigns"] });
      nav({ to: "/campaigns/$id", params: { id: r.id } });
    },
    onError: (e: any) => toast.error(e.message),
  });
  // A chosen number that lost its connection stays in the list, so it can be seen and taken off.
  const numbers = (instQ.data ?? []).filter((i: any) => i.status === "connected" || accountIds.includes(i.id));

  return (
    <div className="p-3 sm:p-6 lg:p-8 max-w-3xl mx-auto space-y-6" dir="rtl">
      <div className="flex items-center gap-3">
        <Link to="/campaigns">
          <Button size="sm" variant="ghost">
            <ArrowRight className="h-4 w-4" />
          </Button>
        </Link>
        <div className="min-w-0">
          <h1 className="text-2xl font-bold">{initial?.source ? "إرسال للمتبقي" : initial?.draftId ? "تعديل الحملة" : "حملة جديدة"}</h1>
          <p className="text-xs text-muted-foreground" role="status">
            {draft.state === "saving" ? "جارٍ حفظ المسودة…" : draft.state === "saved" ? "محفوظة كمسودة، تقدر تطلع وترجع تكمّل" : draft.state === "error" ? <span className="text-destructive">لم تُحفظ المسودة: {draft.message}</span> : "تُحفظ كمسودة تلقائيًا بعد اختيار القالب"}
          </p>
        </div>
        <div data-tour="cnew-steps" className="flex gap-1 mr-auto">
          {[1, 2, 3, 4].map((n) => (
            <Badge key={n} variant={step >= n ? "default" : "outline"}>
              {n}
            </Badge>
          ))}
        </div>
      </div>

      {(initial?.source || !!initial?.notices.length) && (
        <Card className="space-y-1 border-primary/40 bg-primary/5 p-4 text-sm">
          {initial?.source && (
            <p>
              تصل هذه الحملة لمن لم تصلهم «<bdi>{initial.source}</bdi>» ولا أي «متبقي» قبلها. غيّر ما تريد أو اتركه كما هو، ثم احفظ وأطلق.
            </p>
          )}
          {initial?.notices.map((n) => <p key={n} className="text-amber-700">{n}</p>)}
        </Card>
      )}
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
                {numbers.map((i: any) => (
                    <label key={i.id} className={`flex cursor-pointer items-center gap-3 px-3 py-2.5 text-sm hover:bg-muted/50 ${accountIds.includes(i.id) ? "bg-primary/10" : ""}`}>
                      <Checkbox
                        checked={accountIds.includes(i.id)}
                        onCheckedChange={(on) => {
                          setAccountIds((ids) => (on === true ? [...ids, i.id] : ids.filter((id) => id !== i.id)));
                          previewMut.reset();
                        }}
                      />
                      <span className="min-w-0 flex-1 truncate">
                        {i.display_name}
                        {i.status !== "connected" && <span className="text-xs text-destructive"> (غير متصل)</span>}
                      </span>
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
              <div className="mt-2 flex flex-wrap gap-2">
                {template && (
                  <Button type="button" size="sm" variant="outline" onClick={() => setEditing({ template })}>
                    تعديل النص
                  </Button>
                )}
                <Button type="button" size="sm" variant="outline" disabled={!tplQ.data?.canManage} onClick={() => setEditing({ template: null })}>
                  <Plus className="h-4 w-4 ml-1" /> قالب جديد
                </Button>
              </div>
              <TemplateDialog
                open={!!editing}
                template={editing?.template ?? null}
                onOpenChange={(open) => !open && setEditing(null)}
                onSaved={setTemplateId}
              />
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
