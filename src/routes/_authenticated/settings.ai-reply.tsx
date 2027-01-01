import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { AlertTriangle, Bot, FileText, KeyRound, Loader2, RotateCcw, Send, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { askConfirm } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { addAiReplyFile, createAiReplyUpload, deleteAiReplyFile, getAiReplySettings, saveAiReplyKey, saveAiReplySettings, tryAiReply } from "@/modules/ai-reply";
import { AI_MODELS, HISTORY_LINES, toneLabel } from "@/modules/ai-reply/rules";

export const Route = createFileRoute("/_authenticated/settings/ai-reply")({
  head: () => ({ meta: [{ title: "الرد الذكي - NovaSales" }] }),
  component: AiReplySettings,
});

const PERSONA_EXAMPLE = `أنت سارة من خدمة زبائن متجر (اكتب اسم المتجر).
نبيع: (اكتب المنتجات وأسعارها).
التوصيل: (المدن، المدة، السعر).
طريقة الدفع: (نقداً عند الاستلام…).

لتسجيل الطلب اسأل سؤالاً واحداً كل مرة، بهذا الترتيب:
1. المنتج والكمية
2. الاسم
3. المدينة والعنوان
بعد اكتمال المعلومات لخّص الطلب وحوّل المحادثة إلى موظف ليؤكده.`;

type Form = {
  enabled: boolean; model: string; accountIds: string[]; testNumbers: string; persona: string; tone: number; maxChars: number;
  handoverMessage: string; allDay: boolean; hoursFrom: string; hoursTo: string; timezone: string; dailyLimit: number;
};

function AiReplySettings() {
  const qc = useQueryClient();
  const load = useServerFn(getAiReplySettings);
  const save = useServerFn(saveAiReplySettings);
  const q = useQuery({ queryKey: ["ai-reply-settings"], queryFn: () => load(), retry: false, refetchOnWindowFocus: false });
  const [form, setForm] = useState<Form | null>(null);
  const [saved, setSaved] = useState("");
  // The form is filled once; adding a file or a key later must not wipe what is being typed.
  useEffect(() => {
    if (!q.data || form) return;
    const d = q.data;
    const next: Form = {
      enabled: d.enabled, model: d.model, accountIds: d.accountIds, testNumbers: d.testNumbers.join("\n"), persona: d.persona, tone: d.tone, maxChars: d.maxChars,
      handoverMessage: d.handoverMessage, allDay: !d.hoursFrom, hoursFrom: d.hoursFrom ?? "20:00", hoursTo: d.hoursTo ?? "09:00", timezone: d.timezone, dailyLimit: d.dailyLimit,
    };
    setForm(next);
    setSaved(JSON.stringify(next));
  }, [q.data, form]);

  const mut = useMutation({
    mutationFn: async (f: Form) => {
      const { allDay, testNumbers, hoursFrom, hoursTo, ...rest } = f;
      await save({ data: { ...rest, hoursFrom: allDay ? null : hoursFrom, hoursTo: allDay ? null : hoursTo, testNumbers: testNumbers.split(/[\n,،]+/).map((x) => x.trim()).filter(Boolean) } });
      return f;
    },
    onSuccess: (f) => {
      // What was typed while saving stays, and still counts as unsaved.
      setForm((now) => now && { ...now, enabled: f.enabled });
      setSaved(JSON.stringify(f));
      toast.success(f.enabled ? "تم الحفظ، والبوت شغّال" : "تم الحفظ، والبوت متوقف");
      void qc.invalidateQueries({ queryKey: ["ai-reply-settings"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (q.isError) return <Card role="alert" className="p-6 text-sm">{(q.error as Error).message || "تعذر تحميل الإعدادات"}</Card>;
  if (!q.data || !form) return <p className="p-4 text-sm">جارِ التحميل...</p>;
  const set = (patch: Partial<Form>) => setForm((now) => now && { ...now, ...patch });
  const dirty = JSON.stringify(form) !== saved;

  return (
    <div className="space-y-5 pb-20" dir="rtl">
      <Card className="flex flex-wrap items-center gap-4 p-4">
        <span className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-xl", form.enabled ? "bg-violet-600 text-white" : "bg-muted text-muted-foreground")}><Bot className="h-6 w-6" /></span>
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-bold">الرد الذكي على واتساب</h2>
          <p className="text-sm text-muted-foreground">يرد على رسائل الزبائن من تعليماتك وملفاتك. يسكت فور ما يرد موظف، ويحوّل المحادثة إلى موظف إذا لم يعرف الجواب.</p>
        </div>
        <label className="flex items-center gap-2 text-sm font-medium">
          {form.enabled ? "شغّال" : "متوقف"}
          <Switch aria-label="تشغيل الرد الذكي" checked={form.enabled} disabled={mut.isPending} onCheckedChange={(enabled) => mut.mutate({ ...form, enabled })} />
        </label>
        <div className="flex w-full gap-4 border-t pt-3 text-xs text-muted-foreground">
          <span>آخر 24 ساعة:</span>
          <span>ردود: <b className="text-foreground">{q.data.today.sent}</b></span>
          <span>تحويل إلى موظف: <b className="text-foreground">{q.data.today.handover}</b></span>
          <span>فشل: <b className="text-foreground">{q.data.today.failed}</b></span>
        </div>
      </Card>

      {q.data.lastError && (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
          <span>آخر مشكلة: {q.data.lastError}{q.data.lastErrorAt ? ` (${new Date(q.data.lastErrorAt).toLocaleString("ar", { dateStyle: "medium", timeStyle: "short", numberingSystem: "latn" })})` : ""}. الرسائل التي لم يرد عليها البوت بانتظار موظف.</span>
        </div>
      )}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-5">
          <KeyCard hasKey={q.data.hasKey} model={form.model} onModel={(model) => set({ model })} onRemoved={() => { set({ enabled: false }); setSaved((now) => JSON.stringify({ ...JSON.parse(now), enabled: false })); }} />

          <Card className="space-y-3 p-4">
            <h3 className="font-semibold">الأرقام التي يرد عليها البوت</h3>
            {q.data.accounts.length === 0 ? <p className="text-sm text-muted-foreground">لا يوجد رقم واتساب مربوط.</p> : (
              <div className="flex flex-wrap gap-2">
                {q.data.accounts.map((a) => (
                  <label key={a.id} className={cn("flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm", form.accountIds.includes(a.id) && "border-violet-600 bg-violet-50 dark:bg-violet-950/40")}>
                    <input type="checkbox" className="accent-violet-600" checked={form.accountIds.includes(a.id)} onChange={(e) => set({ accountIds: e.target.checked ? [...form.accountIds, a.id] : form.accountIds.filter((x) => x !== a.id) })} />
                    {a.name}
                    {!a.connected && <span className="text-xs text-destructive">غير متصل</span>}
                  </label>
                ))}
              </div>
            )}
            <div>
              <Label htmlFor="ai-test-numbers">للتجربة: رد على هذه الأرقام فقط</Label>
              <Textarea id="ai-test-numbers" dir="ltr" rows={2} className="mt-1 text-start" placeholder="+905321234567" value={form.testNumbers} onChange={(e) => set({ testNumbers: e.target.value })} />
              <p className="mt-1 text-xs text-muted-foreground">رقم في كل سطر. إذا تركتها فارغة يرد البوت على كل الزبائن.</p>
            </div>
          </Card>

          <Card className="space-y-3 p-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-semibold">تعليمات البوت</h3>
              {!form.persona.trim() && <Button type="button" variant="outline" size="sm" onClick={() => set({ persona: PERSONA_EXAMPLE })}>ابدأ من مثال</Button>}
            </div>
            <p className="text-xs text-muted-foreground">من هو، ماذا تبيعون، الأسعار، والأسئلة التي يسألها. البوت لا يجيب إلا مما تكتبه هنا ومن الملفات.</p>
            <Textarea aria-label="تعليمات البوت" rows={12} maxLength={12000} value={form.persona} onChange={(e) => set({ persona: e.target.value })} />
            <Files files={q.data.files} />
          </Card>

          <Card className="space-y-5 p-4">
            <h3 className="font-semibold">أسلوب الرد</h3>
            <div>
              <div className="mb-2 flex justify-between text-sm"><span>رسمي</span><b>{toneLabel(form.tone)}</b><span>مرح</span></div>
              <Slider dir="rtl" aria-label="أسلوب الرد" min={0} max={100} step={20} value={[form.tone]} onValueChange={([tone]) => set({ tone: tone ?? 40 })} />
            </div>
            <div>
              <div className="mb-2 flex justify-between text-sm"><span>أطول رد</span><b>{form.maxChars} حرف</b></div>
              <Slider dir="rtl" aria-label="أطول رد" min={100} max={1000} step={50} value={[form.maxChars]} onValueChange={([maxChars]) => set({ maxChars: maxChars ?? 400 })} />
              <p className="mt-2 text-xs text-muted-foreground">400 حرف حوالي 3 إلى 4 أسطر، مناسبة لواتساب.</p>
            </div>
          </Card>

          <Card className="space-y-4 p-4">
            <h3 className="font-semibold">الوقت والتحويل إلى موظف</h3>
            <label className="flex items-center gap-2 text-sm"><Switch checked={form.allDay} onCheckedChange={(allDay) => set({ allDay })} />يرد طوال اليوم</label>
            {!form.allDay && (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <div><Label htmlFor="ai-from">من</Label><Input id="ai-from" type="time" value={form.hoursFrom} onChange={(e) => set({ hoursFrom: e.target.value })} /></div>
                <div><Label htmlFor="ai-to">إلى</Label><Input id="ai-to" type="time" value={form.hoursTo} onChange={(e) => set({ hoursTo: e.target.value })} /></div>
                <div className="col-span-2 sm:col-span-1"><Label htmlFor="ai-zone">المنطقة الزمنية</Label><Input id="ai-zone" dir="ltr" value={form.timezone} onChange={(e) => set({ timezone: e.target.value })} /></div>
              </div>
            )}
            <div>
              <Label htmlFor="ai-handover">رسالة عند التحويل إلى موظف</Label>
              <Input id="ai-handover" className="mt-1" maxLength={500} value={form.handoverMessage} onChange={(e) => set({ handoverMessage: e.target.value })} />
              <p className="mt-1 text-xs text-muted-foreground">اتركها فارغة إذا لا تريد إرسال رسالة. الموظف المسؤول يصله إشعار بكل الأحوال.</p>
            </div>
            <div className="max-w-48">
              <Label htmlFor="ai-limit">أكثر عدد ردود باليوم</Label>
              <Input id="ai-limit" type="number" min={1} max={5000} className="mt-1" value={form.dailyLimit} onChange={(e) => set({ dailyLimit: Math.max(1, Math.min(5000, Number(e.target.value) || 1)) })} />
            </div>
          </Card>
        </div>

        <TryBox form={form} ready={q.data.hasKey} />
      </div>

      {dirty && (
        <div className="fixed inset-x-0 bottom-0 z-30 flex items-center justify-center gap-3 border-t bg-card p-3 shadow-lg">
          <span className="text-sm text-muted-foreground">في تعديلات غير محفوظة</span>
          <Button disabled={mut.isPending} onClick={() => mut.mutate(form)}>{mut.isPending ? "جارٍ الحفظ…" : "حفظ"}</Button>
        </div>
      )}
    </div>
  );
}

function KeyCard({ hasKey, model, onModel, onRemoved }: { hasKey: boolean; model: string; onModel: (id: string) => void; onRemoved: () => void }) {
  const qc = useQueryClient();
  const saveKey = useServerFn(saveAiReplyKey);
  const [key, setKey] = useState("");
  const [changing, setChanging] = useState(false);
  const mut = useMutation({
    mutationFn: (value: string | null) => saveKey({ data: { key: value, model } }),
    onSuccess: (_r, value) => {
      setKey("");
      setChanging(false);
      if (!value) onRemoved();
      toast.success(value ? "المفتاح يعمل، وتم حفظه مشفّراً" : "تم حذف المفتاح وإيقاف البوت");
      void qc.invalidateQueries({ queryKey: ["ai-reply-settings"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Card className="space-y-4 p-4">
      <h3 className="font-semibold">الذكاء الاصطناعي (Google Gemini)</h3>
      <div>
        <Label>النموذج</Label>
        <Select value={model} onValueChange={onModel}>
          <SelectTrigger className="mt-1" aria-label="النموذج"><SelectValue /></SelectTrigger>
          <SelectContent>{AI_MODELS.map((m) => <SelectItem key={m.id} value={m.id}>{m.label}: {m.note}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      <div>
        <Label htmlFor="ai-key">مفتاح Gemini</Label>
        {hasKey && !changing ? (
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <span className="flex items-center gap-1.5 rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"><KeyRound className="h-4 w-4" />المفتاح محفوظ</span>
            <Button type="button" variant="outline" size="sm" onClick={() => setChanging(true)}>تغيير</Button>
            <Button type="button" variant="ghost" size="sm" className="text-destructive" disabled={mut.isPending} onClick={async () => { if (await askConfirm({ title: "حذف مفتاح Gemini؟", description: "سيتوقف البوت عن الرد في كل المحادثات.", confirmLabel: "حذف", destructive: true })) mut.mutate(null); }}>حذف</Button>
          </div>
        ) : (
          <form className="mt-1 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (key.trim()) mut.mutate(key.trim()); }}>
            <Input id="ai-key" type="password" dir="ltr" autoComplete="off" placeholder="الصق المفتاح هنا" value={key} onChange={(e) => setKey(e.target.value)} />
            <Button type="submit" disabled={mut.isPending || !key.trim()}>{mut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : "تحقق واحفظ"}</Button>
          </form>
        )}
        <p className="mt-2 text-xs text-muted-foreground">تحصل على المفتاح من <a className="underline" href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">Google AI Studio</a>. رسائل الزبائن تمر على Google ليكتب الرد، وكل صوتية جديدة في محادثات المؤسسة تُرسل إليه لتُكتب نصاً. في الحساب المجاني يحق لـ Google استخدام هذه الرسائل لتطوير خدماتها، وفي الحساب المدفوع لا؛ فالأفضل تفعيل الدفع قبل الرد على زبائن حقيقيين.</p>
      </div>
    </Card>
  );
}

function Files({ files }: { files: { id: string; name: string; size: number }[] }) {
  const qc = useQueryClient();
  const createUpload = useServerFn(createAiReplyUpload);
  const add = useServerFn(addAiReplyFile);
  const remove = useServerFn(deleteAiReplyFile);
  const input = useRef<HTMLInputElement>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["ai-reply-settings"] });
  const onError = (e: Error) => toast.error(e.message || "فشل رفع الملف");
  const upload = useMutation({
    mutationFn: async (file: File) => {
      const name = file.name.slice(-200);
      const up = await createUpload({ data: { name, size: file.size } });
      const { error } = await supabase.storage.from("crm-files").uploadToSignedUrl(up.path, up.token, file, { contentType: "application/pdf", upsert: false });
      if (error) throw new Error(error.message || "فشل رفع الملف");
      await add({ data: { name, path: up.path } });
    },
    onSuccess: () => { toast.success("تمت إضافة الملف"); return refresh(); },
    onError,
  });
  const del = useMutation({ mutationFn: (id: string) => remove({ data: { id } }), onSuccess: refresh, onError });
  return (
    <div className="space-y-2 border-t pt-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium">ملفات يجيب منها (كتالوج، أسعار)</span>
        <Button type="button" variant="outline" size="sm" className="gap-1.5" disabled={upload.isPending} onClick={() => input.current?.click()}>
          {upload.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}رفع PDF
        </Button>
        <input ref={input} type="file" accept="application/pdf,.pdf" aria-label="رفع ملف PDF" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) upload.mutate(f); }} />
      </div>
      {files.map((f) => (
        <div key={f.id} className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm">
          <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">{f.name}</span>
          <span className="text-xs text-muted-foreground" dir="ltr">{(f.size / 1048576).toFixed(1)} MB</span>
          <Button type="button" variant="ghost" size="icon" className="h-7 w-7" aria-label={`حذف ${f.name}`} disabled={del.isPending} onClick={async () => { if (await askConfirm({ title: `حذف «${f.name}»؟`, confirmLabel: "حذف", destructive: true })) del.mutate(f.id); }}><Trash2 className="h-4 w-4" /></Button>
        </div>
      ))}
      <p className="text-xs text-muted-foreground">حتى 5 ملفات، مجموعها 10MB. كل ملف يُقرأ مع كل رد ويزيد التكلفة، فارفع المفيد فقط.</p>
    </div>
  );
}

/** A chat with the assistant as it is written in the form now. Nothing is sent to anyone. */
function TryBox({ form, ready }: { form: Form; ready: boolean }) {
  const ask = useServerFn(tryAiReply);
  const [messages, setMessages] = useState<{ mine: boolean; text: string; handover?: boolean }[]>([]);
  const [text, setText] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const mut = useMutation({
    mutationFn: (list: typeof messages) => ask({ data: { model: form.model, persona: form.persona, tone: form.tone, maxChars: form.maxChars, messages: list.filter((m) => m.text).slice(-HISTORY_LINES).map(({ mine, text }) => ({ mine, text })) } }),
    onSuccess: (r) => setMessages((list) => [...list, { mine: true, text: r.text, handover: r.handover }]),
    onError: (e: Error) => toast.error(e.message),
  });
  useEffect(() => { if (messages.length) end.current?.scrollIntoView({ block: "nearest" }); }, [messages, mut.isPending]);
  const send = () => {
    const value = text.trim();
    if (!value || mut.isPending) return;
    const list = [...messages, { mine: false, text: value }];
    setMessages(list);
    setText("");
    mut.mutate(list);
  };
  return (
    <Card className="flex h-[32rem] flex-col overflow-hidden xl:sticky xl:top-4">
      <div className="flex items-center justify-between border-b p-3">
        <div>
          <h3 className="font-semibold">جرّب البوت</h3>
          <p className="text-xs text-muted-foreground">اكتب كأنك زبون. لا يُرسل شيء لأحد.</p>
        </div>
        {messages.length > 0 && <Button type="button" variant="ghost" size="icon" aria-label="محادثة جديدة" title="محادثة جديدة" disabled={mut.isPending} onClick={() => setMessages([])}><RotateCcw className="h-4 w-4" /></Button>}
      </div>
      <div className="flex-1 space-y-2 overflow-y-auto bg-muted/20 p-3" aria-live="polite">
        {!ready && <p className="p-4 text-center text-sm text-muted-foreground">أضف مفتاح Gemini أولاً لتجرّب البوت.</p>}
        {messages.map((m, i) => (
          <div key={i} className={cn("flex flex-col", m.mine ? "items-start" : "items-end")}>
            {m.text && <div dir="auto" className={cn("max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-sm", m.mine ? "bg-violet-100 text-violet-950 dark:bg-violet-950 dark:text-violet-50" : "bg-card shadow-sm")}>{m.text}</div>}
            {m.handover && <span className="mt-1 text-xs font-medium text-amber-700 dark:text-amber-400">هنا يحوّل البوت المحادثة إلى موظف</span>}
          </div>
        ))}
        {mut.isPending && <div className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" />البوت يكتب…</div>}
        <div ref={end} />
      </div>
      <form className="flex gap-2 border-t p-3" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <Input aria-label="رسالة تجربة" placeholder="مرحبا، كم سعر…" maxLength={1500} disabled={!ready} value={text} onChange={(e) => setText(e.target.value)} />
        <Button type="submit" size="icon" aria-label="إرسال للتجربة" disabled={!ready || !text.trim() || mut.isPending}><Send className="h-4 w-4 rtl:-scale-x-100" /></Button>
      </form>
    </Card>
  );
}
