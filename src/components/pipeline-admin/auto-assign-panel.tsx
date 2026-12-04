import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "@/lib/toast";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { getAutoAssign, saveAutoAssign } from "@/modules/assignments";

const HOW_FAST = (m: number | null) => (m == null ? "—" : m < 60 ? `${m} د` : `${Math.round(m / 60)} س`);

/** Automatic assignment of the tickets that arrive in the first stage, and the welcome message sent from the agent's own number. */
export function AutoAssignPanel() {
  const qc = useQueryClient();
  const getFn = useServerFn(getAutoAssign);
  const saveFn = useServerFn(saveAutoAssign);
  const q = useQuery({ queryKey: ["auto-assign"], queryFn: () => getFn(), retry: false });
  const [form, setForm] = useState<any>(null);
  useEffect(() => { if (q.data && !form) setForm(q.data.settings); }, [q.data, form]);
  const save = useMutation({
    mutationFn: () => saveFn({ data: { enabled: form.enabled, mode: form.mode, fastShare: Number(form.fastShare), participantIds: form.participantIds, sendMessage: form.sendMessage, message: form.message, gapMinutes: Number(form.gapMinutes), windowStart: form.windowStart, windowEnd: form.windowEnd, dailyLimit: Number(form.dailyLimit) } }),
    onSuccess: (r) => { toast.success(form.enabled ? "تم الحفظ. الإسناد التلقائي يعمل على التذاكر الجديدة من الآن." : "تم الحفظ. الإسناد التلقائي متوقف."); setForm(r.settings); qc.invalidateQueries({ queryKey: ["auto-assign"] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  if (q.isLoading) return <p className="p-4 text-sm text-muted-foreground">جارٍ التحميل…</p>;
  if (q.isError || !q.data || !form) return <p className="p-4 text-sm text-destructive">تعذّر تحميل الإعدادات (قد لا تملك صلاحية توزيع العملاء، أو لم يُشغَّل ملف SQL الخاص بالإسناد التلقائي).</p>;
  const set = (patch: any) => setForm({ ...form, ...patch });
  const agents = q.data.agents;
  const toggleAgent = (id: string) => set({ participantIds: form.participantIds.includes(id) ? form.participantIds.filter((x: string) => x !== id) : [...form.participantIds, id] });
  const rated = agents.filter((a: any) => a.replySamples >= q.data.minSamples).length;

  return (
    <div className="space-y-4" dir="rtl">
      <Card className="space-y-2 p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="font-semibold">الإسناد التلقائي</p>
            <p className="text-xs text-muted-foreground">أي تذكرة جديدة تنزل في أول مرحلة بلا مسؤول تُسند فوراً لمندوب. يعمل على التذاكر التي تصل بعد التفعيل فقط، ولا يلمس التذاكر القديمة.</p>
          </div>
          <Switch aria-label="تفعيل الإسناد التلقائي" checked={form.enabled} onCheckedChange={(on) => set({ enabled: on })} />
        </div>
      </Card>

      <Card className="space-y-3 p-4">
        <p className="font-semibold">طريقة التوزيع</p>
        <label className="flex items-start gap-2 text-sm"><input type="radio" name="aa-mode" checked={form.mode === "equal"} onChange={() => set({ mode: "equal" })} /> <span><b>بالتساوي</b> — كل مندوب يأخذ نفس عدد التذاكر، بالتناوب.</span></label>
        <label className="flex items-start gap-2 text-sm"><input type="radio" name="aa-mode" checked={form.mode === "speed"} onChange={() => set({ mode: "speed" })} /> <span><b>حسب السرعة</b> — الأسرع في الرد يأخذ النصيب الأكبر، والباقي يتقاسمون الباقي بالتساوي.</span></label>
        {form.mode === "speed" && (
          <div className="space-y-2 rounded-md border p-3 text-sm">
            <div className="flex items-center gap-2">
              <Label htmlFor="aa-share" className="shrink-0">حصة الأسرع</Label>
              <Input id="aa-share" type="number" min={40} max={90} className="w-20" value={form.fastShare} onChange={(e) => set({ fastShare: e.target.value })} /> <span>% من التذاكر</span>
            </div>
            <p className="text-xs text-muted-foreground">سرعة كل مندوب = وسيط الزمن من وصول التذكرة حتى أول رد منه (آخر 30 يوماً). يلزم {q.data.minSamples} تذاكر على الأقل لكل مندوب ليُحسب، وإلا يُوزَّع بالتساوي. {rated === 0 && "لا توجد بيانات كافية حالياً، فسيُوزَّع بالتساوي."}</p>
          </div>
        )}
      </Card>

      <Card className="space-y-2 p-4">
        <p className="font-semibold">المندوبون المشاركون</p>
        <p className="text-xs text-muted-foreground">لا تحدد أحداً ليشمل كل مندوبي المبيعات الفعّالين. المندوب «غير المتاح» (حالة التوفر) لا يستلم.</p>
        <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-xs text-muted-foreground"><th className="p-1 text-right">المندوب</th><th className="p-1">استلم (30 يوماً)</th><th className="p-1">سرعة الرد</th></tr></thead><tbody>
          {agents.map((a: any) => (
            <tr key={a.id} className="border-t">
              <td className="p-1"><label className="flex items-center gap-2"><input type="checkbox" checked={form.participantIds.includes(a.id)} onChange={() => toggleAgent(a.id)} /> {a.name}{!a.isSales && <span className="text-xs text-muted-foreground"> (ليس مندوب مبيعات)</span>}</label></td>
              <td className="p-1 text-center tabular-nums">{a.assigned}</td>
              <td className="p-1 text-center tabular-nums" title={`${a.replySamples} تذكرة`}>{HOW_FAST(a.replyMedianMinutes)}</td>
            </tr>
          ))}
        </tbody></table></div>
      </Card>

      <Card className="space-y-3 p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="font-semibold">رسالة ترحيب من رقم المندوب عند الإسناد</p>
            <p className="text-xs text-muted-foreground">تُرسل من رقم واتساب المندوب نفسه ليكمل بعدها مع العميل. تتبع مفتاح «إرسال الرسائل للعملاء» ووضع التجربة وقائمة «لا ترسل».</p>
          </div>
          <Switch aria-label="إرسال رسالة ترحيب" checked={form.sendMessage} onCheckedChange={(on) => set({ sendMessage: on })} />
        </div>
        {form.sendMessage && (
          <div className="space-y-3">
            <Textarea rows={3} value={form.message} onChange={(e) => set({ message: e.target.value })} />
            <p className="text-xs text-muted-foreground">المتغيرات: {"{{contact_name}} {{agent_name}} {{department_name}}"} — وللتنويع: {"{مرحباً|أهلاً}"}</p>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div><Label className="text-xs">الفاصل بين رسالتين (دقيقة)</Label><Input type="number" min={1} max={240} value={form.gapMinutes} onChange={(e) => set({ gapMinutes: e.target.value })} /></div>
              <div><Label className="text-xs">الحد اليومي لكل مندوب</Label><Input type="number" min={1} max={500} value={form.dailyLimit} onChange={(e) => set({ dailyLimit: e.target.value })} /></div>
              <div><Label className="text-xs">من الساعة</Label><Input type="time" value={form.windowStart} onChange={(e) => set({ windowStart: e.target.value })} /></div>
              <div><Label className="text-xs">إلى الساعة</Label><Input type="time" value={form.windowEnd} onChange={(e) => set({ windowEnd: e.target.value })} /></div>
            </div>
            <p className="text-xs text-muted-foreground">مثال: تُسند 5 تذاكر دفعة واحدة، فتخرج رسائل كل مندوب واحدة بعد الأخرى بفاصل {form.gapMinutes} دقيقة تقريباً، وداخل الساعات المحددة فقط، حتى لا يُحظر الرقم.</p>
          </div>
        )}
      </Card>

      <Button disabled={save.isPending} onClick={() => save.mutate()}>{save.isPending ? "جارٍ الحفظ…" : "حفظ"}</Button>
    </div>
  );
}
