import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ExternalLink, Lock, Search, Users } from "lucide-react";
import { toast } from "@/lib/toast";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { findPeople, getPeopleStatus, listFoundPeople } from "@/modules/marketing/people.functions";
import { listMarketingProspects } from "@/modules/marketing/marketing.functions";

const LEVELS: [string, string][] = [["executive", "تنفيذي (مدير عام/مالك)"], ["senior", "كبير (مدير/رئيس قسم)"], ["junior", "مبتدئ"]];
const DEPARTMENTS: [string, string][] = [["executive", "الإدارة العليا"], ["management", "الإدارة"], ["sales", "المبيعات"], ["marketing", "التسويق"], ["operations", "العمليات"], ["finance", "المالية"], ["it", "التقنية"], ["hr", "الموارد البشرية"], ["support", "الدعم"], ["health", "الصحة"], ["legal", "القانونية"]];
const LEVEL_LABEL = Object.fromEntries(LEVELS.map(([k, v]) => [k, v.split(" ")[0]]));
const DEPARTMENT_LABEL = Object.fromEntries(DEPARTMENTS);

const toggle = (list: string[], value: string) => (list.includes(value) ? list.filter((x) => x !== value) : [...list, value]);

/** People at the discovered businesses (Hunter): pick up to 10 businesses with a website, optionally narrow by level and department. */
export function PeopleTab() {
  const qc = useQueryClient();
  const statusFn = useServerFn(getPeopleStatus);
  const prospectsFn = useServerFn(listMarketingProspects);
  const findFn = useServerFn(findPeople);
  const listFn = useServerFn(listFoundPeople);
  const [selected, setSelected] = useState<string[]>([]);
  const [levels, setLevels] = useState<string[]>([]);
  const [departments, setDepartments] = useState<string[]>([]);
  const [title, setTitle] = useState("");
  const [page, setPage] = useState(1);

  const status = useQuery({ queryKey: ["people-status"], queryFn: () => statusFn() });
  const prospects = useQuery({ queryKey: ["people-prospects"], queryFn: () => prospectsFn({ data: { page: 1, pageSize: 100 } }) });
  const people = useQuery({ queryKey: ["people-list", levels, departments, title, page], queryFn: () => listFn({ data: { seniority: levels, department: departments, title: title || undefined, page } }) });

  const withSite = (prospects.data?.rows ?? []).filter((p: any) => p.website);
  const max = status.data?.maxPerCall ?? 10;

  const run = useMutation({
    mutationFn: () => findFn({ data: { prospectIds: selected, seniority: levels as any, department: departments as any } }),
    onSuccess: (r) => {
      const parts = [`وُجد ${r.found} شخص من ${r.searched} موقع`];
      if (r.cached) parts.push(`${r.cached} موقع سبق البحث فيه`);
      if (r.noWebsite) parts.push(`${r.noWebsite} بلا موقع`);
      if (r.stoppedByCap) parts.push("توقف: انتهى الحد الشهري");
      (r.failed ? toast.error : toast.success)(r.failed ? r.errors.join(" · ") : parts.join(" · "));
      setSelected([]);
      qc.invalidateQueries({ queryKey: ["people-list"] });
      qc.invalidateQueries({ queryKey: ["people-status"] });
    },
    onError: (e: any) => toast.error(e.message),
  });

  const s = status.data;
  return (
    <div className="space-y-4">
      {s && !s.configured && (
        <Alert>
          <Lock className="h-4 w-4" />
          <AlertTitle>البحث عن الأشخاص غير مفعّل</AlertTitle>
          <AlertDescription>
            يحتاج مفتاح Hunter على الخادم: أضف السطر <span dir="ltr" className="font-mono">HUNTER_API_KEY=...</span> إلى ملف <span dir="ltr" className="font-mono">.env</span> ثم أعد تشغيل الخادم. (حساب مجاني من hunter.io يكفي للتجربة.)
          </AlertDescription>
        </Alert>
      )}
      {s && !s.installed && (
        <Alert>
          <AlertTitle>يلزم تشغيل ملف SQL</AlertTitle>
          <AlertDescription>شغّل ملف SQL الخاص بالبحث عن الأشخاص في Supabase.</AlertDescription>
        </Alert>
      )}

      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-2 text-sm font-semibold"><Search className="h-4 w-4" /> ابحث عن أشخاص في الشركات</p>
          {s && <span className="text-xs text-muted-foreground">استُهلك {s.usedThisMonth} من {s.monthlyCap} بحث هذا الشهر</span>}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <p className="mb-1 text-xs font-medium">المستوى الوظيفي</p>
            <div className="flex flex-wrap gap-2">
              {LEVELS.map(([k, label]) => (
                <label key={k} className="flex items-center gap-1 text-sm"><Checkbox checked={levels.includes(k)} onCheckedChange={() => { setLevels(toggle(levels, k)); setPage(1); }} /> {label}</label>
              ))}
            </div>
          </div>
          <div>
            <p className="mb-1 text-xs font-medium">القسم</p>
            <div className="flex flex-wrap gap-x-3 gap-y-1">
              {DEPARTMENTS.map(([k, label]) => (
                <label key={k} className="flex items-center gap-1 text-sm"><Checkbox checked={departments.includes(k)} onCheckedChange={() => { setDepartments(toggle(departments, k)); setPage(1); }} /> {label}</label>
              ))}
            </div>
          </div>
        </div>
        <div>
          <p className="mb-1 text-xs font-medium">اختر الشركات (حتى {max}؛ التي لها موقع فقط)</p>
          <div className="max-h-56 space-y-1 overflow-y-auto rounded border p-2">
            {prospects.isLoading && <p className="text-sm text-muted-foreground">جارٍ التحميل…</p>}
            {!prospects.isLoading && withSite.length === 0 && <p className="text-sm text-muted-foreground">لا توجد شركات لها موقع. اكتشف عملاء من تبويب «اكتشاف العملاء» أولاً.</p>}
            {withSite.map((p: any) => (
              <label key={p.id} className="flex items-center gap-2 text-sm">
                <Checkbox checked={selected.includes(p.id)} disabled={!selected.includes(p.id) && selected.length >= max} onCheckedChange={() => setSelected(toggle(selected, p.id))} />
                <span className="font-medium">{p.name}</span>
                <span dir="ltr" className="truncate text-xs text-muted-foreground">{p.website}</span>
              </label>
            ))}
          </div>
        </div>
        <Button disabled={!s?.configured || !s?.installed || !selected.length || run.isPending} onClick={() => run.mutate()}>
          {run.isPending ? "جارٍ البحث…" : `ابحث (${selected.length})`}
        </Button>
        <p className="text-xs text-muted-foreground">كل موقع يستهلك بحثاً واحداً من رصيد Hunter، ولا يُعاد البحث في نفس الموقع قبل 30 يوماً.</p>
      </Card>

      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-2 text-sm font-semibold"><Users className="h-4 w-4" /> الأشخاص الذين وُجدوا {people.data ? `(${people.data.total})` : ""}</p>
          <Input className="w-56" placeholder="فلتر المسمى الوظيفي…" value={title} onChange={(e) => { setTitle(e.target.value); setPage(1); }} />
        </div>
        {people.data && people.data.people.length === 0 && <p className="text-sm text-muted-foreground">لا يوجد أشخاص بعد.</p>}
        <div className="space-y-2">
          {(people.data?.people ?? []).map((x: any) => (
            <div key={x.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded border p-2 text-sm">
              <span className="font-medium">{[x.first_name, x.last_name].filter(Boolean).join(" ") || "—"}</span>
              {x.position && <span dir="auto" className="text-muted-foreground">{x.position}</span>}
              {x.company && <Badge variant="outline">{x.company}</Badge>}
              {x.seniority && <Badge variant="secondary">{LEVEL_LABEL[x.seniority] ?? x.seniority}</Badge>}
              {x.department && <Badge variant="secondary">{DEPARTMENT_LABEL[x.department] ?? x.department}</Badge>}
              <span dir="ltr" className="font-mono text-xs">{x.email}</span>
              {x.email_status && <Badge variant={x.email_status === "valid" ? "default" : "outline"}>{x.email_status === "valid" ? "موثّق" : x.email_status}</Badge>}
              {x.linkedin && <a href={x.linkedin} target="_blank" rel="noreferrer noopener" className="text-primary" aria-label="لينكدإن"><ExternalLink className="h-4 w-4" /></a>}
            </div>
          ))}
        </div>
        {people.data && people.data.total > people.data.pageSize && (
          <div className="flex items-center justify-center gap-2">
            <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>السابق</Button>
            <span className="text-xs">{page}</span>
            <Button size="sm" variant="outline" disabled={page * people.data.pageSize >= people.data.total} onClick={() => setPage(page + 1)}>التالي</Button>
          </div>
        )}
        <p className="text-xs text-muted-foreground">هذه بيانات للاطلاع. أي مراسلة تتم عبر الحملات وتحترم قائمة «لا ترسل».</p>
      </Card>
    </div>
  );
}
