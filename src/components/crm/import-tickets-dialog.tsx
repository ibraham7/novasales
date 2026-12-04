import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { FileSpreadsheet } from "lucide-react";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { audienceFromRows, parseCsv, readAudienceFile, type AudienceFileResult } from "@/modules/campaigns/audience-file";
import { importTicketsFromRows } from "@/modules/crm/ticket-import.functions";

type Member = { user_id: string; profile_name?: string | null; full_name?: string | null };

/** Excel/CSV or pasted numbers → tickets in the first stage of the pipeline being viewed. Nothing is sent to the customers. */
export function ImportTicketsDialog({ open, onOpenChange, stageId, stageName, members, onDone }: { open: boolean; onOpenChange: (v: boolean) => void; stageId: string | null; stageName: string; members: Member[]; onDone: () => void }) {
  const importFn = useServerFn(importTicketsFromRows);
  const [table, setTable] = useState<string[][] | null>(null);
  const [source, setSource] = useState("");
  const [pasted, setPasted] = useState("");
  const [countryCode, setCountryCode] = useState("");
  const [owner, setOwner] = useState("me");
  const result: AudienceFileResult | null = table ? audienceFromRows(table, countryCode) : null;

  const run = useMutation({
    mutationFn: () => importFn({ data: { stageId: stageId!, rows: result!.rows.map((r) => ({ phone: r.phone, name: r.name })), owner: owner === "me" ? { mode: "me" } : owner === "none" ? { mode: "none" } : { mode: "user", userId: owner } } }),
    onSuccess: (r) => {
      const parts = [`أُضيفت ${r.added} تذكرة إلى «${stageName}»`];
      if (r.existing) parts.push(`${r.existing} لها تذكرة مفتوحة أصلاً`);
      (r.failed.length && !r.added ? toast.error : toast.success)(parts.join(" · "));
      if (r.failed.length) toast.error(`تعذّرت ${r.failed.length}: ${r.failed[0]!.error}`);
      setTable(null); setSource(""); setPasted("");
      onDone();
      onOpenChange(false);
    },
    onError: (e: any) => toast.error(e.message),
  });
  const tooMany = (result?.rows.length ?? 0) > 200;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent dir="rtl" className="max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>استيراد من Excel إلى «{stageName}»</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground">ملف فيه عمود للرقم وعمود للاسم (الصف الأول عناوين اختيارياً). لا يُرسل شيء لأحد؛ تُنشأ التذاكر فقط.</p>
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm hover:bg-accent">
            <FileSpreadsheet className="h-4 w-4" /> اختيار ملف Excel أو CSV
            <input type="file" accept=".xlsx,.csv,.txt" className="sr-only" onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              try { setTable(await readAudienceFile(file)); setSource(file.name); } catch (error) { toast.error(error instanceof Error ? error.message : "تعذر قراءة الملف"); }
            }} />
          </label>
          {source && <span className="mr-2 text-xs text-muted-foreground">{source}</span>}
          <Textarea rows={3} dir="ltr" placeholder={"أو الصق: اسم ورقم في كل سطر\nأحمد, 966501234567"} value={pasted} onChange={(e) => setPasted(e.target.value)} onBlur={() => { if (pasted.trim()) { setTable(parseCsv(pasted)); setSource("أرقام ملصقة"); } }} />
          <div className="flex items-center gap-2">
            <Label htmlFor="import-cc" className="shrink-0 text-xs">رمز الدولة للأرقام التي تبدأ بـ 0</Label>
            <Input id="import-cc" dir="ltr" className="h-8 w-24" inputMode="numeric" placeholder="966" value={countryCode} onChange={(e) => setCountryCode(e.target.value.replace(/\D/g, "").slice(0, 4))} />
          </div>
          <div>
            <Label className="text-xs">المسؤول عن التذاكر</Label>
            <select aria-label="المسؤول" className="mt-1 w-full rounded-md border bg-background p-2 text-sm" value={owner} onChange={(e) => setOwner(e.target.value)}>
              <option value="me">أنا</option>
              {members.map((m) => <option key={m.user_id} value={m.user_id}>{m.profile_name || m.full_name || m.user_id}</option>)}
              <option value="none">بدون مسؤول (غير موزعة)</option>
            </select>
          </div>
          {result && (
            <div className="space-y-1 text-sm">
              <p><b>{result.rows.length}</b> رقم صالح{result.duplicates > 0 && <> · {result.duplicates} مكرر حُذف</>}{result.invalid.length > 0 && <> · {result.invalid.length} غير صالح</>}</p>
              {result.invalid.length > 0 && <p className="text-xs text-destructive" dir="ltr">{result.invalid.slice(0, 5).join("، ")}{result.invalid.length > 5 && " …"}</p>}
              {result.rows.length > 0 && <p className="text-xs text-muted-foreground" dir="ltr">{result.rows.slice(0, 3).map((r) => (r.name ? `${r.name} (${r.phone})` : r.phone)).join("، ")}{result.rows.length > 3 && " …"}</p>}
              {tooMany && <p className="text-xs text-destructive">الحد الأقصى 200 رقم في المرة الواحدة؛ قسّم الملف.</p>}
            </div>
          )}
          <Button className="w-full" disabled={!stageId || !result?.rows.length || tooMany || run.isPending} onClick={() => run.mutate()}>
            {run.isPending ? "جارٍ الاستيراد..." : `استيراد ${result?.rows.length ?? 0} تذكرة`}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
