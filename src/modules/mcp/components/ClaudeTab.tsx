import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Bot, Copy, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/lib/toast";
import { formatDate } from "@/lib/utils";
import { deleteApiKey, revokeApiKey } from "@/modules/integrations";
import { createClaudeKey, listClaudeKeys, saveVoiceKey } from "../keys.functions";
import { KEY_DAYS } from "../scopes";

const DAYS_LABEL: Record<number, string> = { 30: "شهر", 90: "3 أشهر", 180: "6 أشهر", 365: "سنة" };

function CopyRow({ label, value }: { label: string; value: string }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success("تم النسخ");
    } catch {
      toast.error("تعذر النسخ؛ حدّد النص وانسخه يدوياً");
    }
  };
  return (
    <div>
      <Label>{label}</Label>
      <div className="mt-1 flex items-center gap-2">
        <div dir="ltr" className="min-w-0 flex-1 select-all break-all rounded-lg bg-muted p-3 font-mono text-sm">{value}</div>
        <Button variant="outline" size="icon" aria-label={`نسخ ${label}`} onClick={copy}><Copy className="h-4 w-4" /></Button>
      </div>
    </div>
  );
}

/** Voice notes become text with the organization's own Gemini key: under the voice note in the chat, for Claude, and for the assistant. */
function VoiceKey({ hasKey, assistantOn, onSaved }: { hasKey: boolean; assistantOn: boolean; onSaved: () => void }) {
  const save = useServerFn(saveVoiceKey);
  const [value, setValue] = useState("");
  const [removing, setRemoving] = useState(false);
  const change = useMutation({
    mutationFn: (key: string | null) => save({ data: { key } }),
    onSuccess: (_r, key) => { setValue(""); setRemoving(false); toast.success(key ? "تم الحفظ؛ كل صوتية جديدة ستُكتب نصاً في المحادثة" : "تم حذف المفتاح"); onSaved(); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <div className="mt-4 rounded-lg border p-3">
      <div className="flex flex-wrap items-center gap-2 font-medium">قراءة الرسائل الصوتية <Badge variant="secondary">{hasKey ? "تعمل" : "متوقفة"}</Badge></div>
      <p className="mt-1 text-sm text-muted-foreground">كل صوتية جديدة، من الزبون أو من الموظف، يكتبها Gemini نصاً فور وصولها، مرة واحدة. يظهر النص تحت الصوتية في المحادثة ويقرؤه كلود والرد الذكي. الصوتيات الأقدم من يوم تُكتب عندما يقرؤها كلود. يعني هذا أن الصوتيات تُرسل إلى Google وتُحسب على رصيد المفتاح. استعمل مفتاحاً مفعّلاً عليه الدفع: في الخطة المجانية تستعمل Google المحتوى لتحسين منتجاتها وقد يراجعه أشخاص. الصور لا تحتاج مفتاحاً.</p>
      {hasKey ? (
        removing ? (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
            <span>{assistantOn ? "سيتوقف الرد الذكي أيضاً لأنه يستعمل نفس المفتاح. حذف المفتاح؟" : "حذف المفتاح؟"}</span>
            <Button variant="destructive" size="sm" disabled={change.isPending} onClick={() => change.mutate(null)}>حذف</Button>
            <Button variant="outline" size="sm" onClick={() => setRemoving(false)}>إلغاء</Button>
          </div>
        ) : (
          <Button className="mt-3" variant="outline" size="sm" onClick={() => setRemoving(true)}>حذف المفتاح</Button>
        )
      ) : (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1 basis-56">
            <Label htmlFor="voice-key">مفتاح Gemini لهذه المؤسسة</Label>
            <Input id="voice-key" dir="ltr" type="password" autoComplete="off" maxLength={300} value={value} onChange={(e) => setValue(e.target.value)} />
          </div>
          <Button disabled={!value.trim() || change.isPending} onClick={() => change.mutate(value.trim())}>{change.isPending ? "جارٍ الفحص…" : "حفظ"}</Button>
        </div>
      )}
    </div>
  );
}

/** Keys that let someone's Claude read NovaSales as them. */
export function ClaudeTab() {
  const qc = useQueryClient();
  const list = useServerFn(listClaudeKeys);
  const create = useServerFn(createClaudeKey);
  const revoke = useServerFn(revokeApiKey);
  const del = useServerFn(deleteApiKey);
  const q = useQuery({ queryKey: ["claude-keys"], queryFn: () => list(), retry: false });
  const refresh = () => void qc.invalidateQueries({ queryKey: ["claude-keys"] });

  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [days, setDays] = useState("90");
  const [reach, setReach] = useState<"one" | "all">("one");
  const [may, setMay] = useState<"read" | "write">("read");
  const [key, setKey] = useState<string | null>(null);

  const make = useMutation({
    mutationFn: () => create({ data: { name, days: Number(days), allOrgs: reach === "all", canWrite: may === "write" } }),
    onSuccess: (r) => { setKey(r.key); refresh(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const change = useMutation({
    mutationFn: (a: { id: string; what: "stop" | "delete" }) => (a.what === "stop" ? revoke : del)({ data: { id: a.id } }),
    onSuccess: (_r, a) => toast.success(a.what === "stop" ? "توقف المفتاح" : "تم الحذف"),
    onError: (e: Error) => toast.error(e.message),
    onSettled: refresh,
  });
  const start = () => { setName(""); setDays("90"); setReach("one"); setMay("read"); setKey(null); setOpen(true); };
  const forbidden = q.isError && q.error.message.startsWith("Forbidden");
  const address = typeof window === "undefined" ? "" : `${window.location.origin}/api/mcp`;

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 basis-64">
          <CardTitle className="flex items-center gap-2"><Bot className="h-5 w-5" /> ربط كلود</CardTitle>
          <p className="mt-1 text-sm text-muted-foreground">كلود تبعك يقرأ الدردشات بصوتياتها وصورها والتذاكر والحملات ويلخّصها لك، ويجهّز الحملات كمسودة إذا سمحت له بالتعديل. لا يحذف شيئاً ولا يطلق حملة.</p>
        </div>
        {q.data && <Button onClick={start}>+ مفتاح لكلود</Button>}
      </CardHeader>
      <CardContent>
        {q.isPending ? (
          <div className="py-8 text-center text-muted-foreground">جارٍ التحميل…</div>
        ) : q.isError ? (
          <div className="py-8 text-center text-muted-foreground">{forbidden ? "مفاتيح كلود يديرها مالك المؤسسة أو من أعطاه الصلاحية." : q.error.message}</div>
        ) : q.data.keys.length === 0 ? (
          <div className="py-8 text-center text-muted-foreground">لا توجد مفاتيح بعد.</div>
        ) : (
          <div className="space-y-2">
            {q.data.keys.map((k) => {
              const ended = !!k.expiresAt && Date.parse(k.expiresAt) <= Date.now();
              return (
                <div key={k.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
                  <div className="min-w-0 flex-1 basis-56">
                    <div className="flex flex-wrap items-center gap-2 font-medium">
                      <span className="break-words">{k.name}</span>
                      {k.allOrgs && <Badge variant="secondary">كل المؤسسات</Badge>}
                      {k.canWrite && <Badge variant="secondary">يقرأ ويعدّل</Badge>}
                      {k.revokedAt ? <Badge variant="destructive">متوقف</Badge> : ended ? <Badge variant="destructive">انتهت مدته</Badge> : null}
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground">
                      باسم {k.mine ? "حسابك" : (k.owner ?? "مستخدم محذوف")} · ينتهي {k.expiresAt ? formatDate(k.expiresAt) : "—"} · آخر استخدام: {k.lastUsedAt ? formatDate(k.lastUsedAt) : "لم يُستخدم"}
                    </div>
                  </div>
                  {k.revokedAt || ended ? (
                    <Button variant="ghost" size="icon" aria-label={`حذف ${k.name}`} disabled={change.isPending} onClick={() => change.mutate({ id: k.id, what: "delete" })}><Trash2 className="h-4 w-4" /></Button>
                  ) : (
                    <Button variant="outline" size="sm" disabled={change.isPending} onClick={() => change.mutate({ id: k.id, what: "stop" })}>إيقاف</Button>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {q.data && <VoiceKey hasKey={q.data.voice.hasKey} assistantOn={q.data.voice.assistantOn} onSaved={refresh} />}
      </CardContent>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent dir="rtl" className="max-h-[90dvh] overflow-y-auto" onInteractOutside={(e) => key && e.preventDefault()}>
          <DialogHeader><DialogTitle>{key ? "انسخ المفتاح الآن، لن يظهر مرة أخرى" : "مفتاح جديد لكلود"}</DialogTitle></DialogHeader>
          {key ? (
            <div className="space-y-4">
              <CopyRow label="الرابط" value={address} />
              <CopyRow label="المفتاح" value={key} />
              <div className="rounded-lg border p-3 text-sm">
                <div className="mb-2 font-medium">الخطوات</div>
                <ol className="list-decimal space-y-1 pr-5">
                  <li>افتح <a className="underline" dir="ltr" href="https://claude.ai/customize/connectors" target="_blank" rel="noreferrer">claude.ai/customize/connectors</a></li>
                  <li>اضغط Add ثم Add custom connector.</li>
                  <li>الصق الرابط، ثم Continue.</li>
                  <li>اختر API key، ثم Send as Authorization: Bearer، والصق المفتاح.</li>
                  <li>اضغط Add، واسأل كلود: «شو صار اليوم بالسيلز؟»</li>
                </ol>
              </div>
              <p className="text-xs text-muted-foreground">المفتاح مثل كلمة السر: من يملكه يصل لما تصل إليه أنت. لا ترسله لأحد.</p>
            </div>
          ) : (
            <div className="space-y-4">
              <div>
                <Label htmlFor="claude-key-name">الاسم</Label>
                <Input id="claude-key-name" required aria-label="الاسم" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder="مثلاً: كلود تبعي" />
              </div>
              {q.data?.canReachAll && (
                <div>
                  <Label>يقرأ من</Label>
                  <Select dir="rtl" value={reach} onValueChange={(v) => setReach(v as "one" | "all")}>
                    <SelectTrigger aria-label="يقرأ من"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="one">هذه المؤسسة فقط</SelectItem>
                      <SelectItem value="all">كل المؤسسات</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}
              <div>
                <Label>ماذا يقدر أن يفعل</Label>
                <Select dir="rtl" value={may} onValueChange={(v) => setMay(v as "read" | "write")}>
                  <SelectTrigger aria-label="ماذا يقدر أن يفعل"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="read">يقرأ فقط</SelectItem>
                    <SelectItem value="write">يقرأ ويعدّل</SelectItem>
                  </SelectContent>
                </Select>
                {may === "write" && <p className="mt-2 text-xs text-muted-foreground">ينقل تذكرة، يكتب ملاحظة أو مهمة، ويجهّز قالباً أو حملة كمسودة. الإطلاق يبقى بيدك. انتبه: نقل التذكرة يشغّل الأتمتة المرتبطة بالمرحلة، كما لو نقلتها أنت.</p>}
              </div>
              <div>
                <Label>مدة المفتاح</Label>
                <Select dir="rtl" value={days} onValueChange={setDays}>
                  <SelectTrigger aria-label="مدة المفتاح"><SelectValue /></SelectTrigger>
                  <SelectContent>{KEY_DAYS.map((d) => <SelectItem key={d} value={String(d)}>{DAYS_LABEL[d]}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <p className="text-xs text-muted-foreground">المفتاح باسمك: يرى ما تراه أنت فقط. نصوص الدردشات وصورها التي تطلبها تصل إلى حساب كلود تبعك.</p>
            </div>
          )}
          <DialogFooter>
            {key ? <Button onClick={() => setOpen(false)}>تم</Button> : <Button validate onClick={() => make.mutate()} disabled={make.isPending}>إنشاء</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
