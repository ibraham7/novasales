import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { FileSpreadsheet, Search, Users, X } from "lucide-react";
import { campaignContactNames, importCampaignAudience, listReachedCampaigns, listStageContacts, searchCampaignContacts } from "@/modules/campaigns";
import { listPipelines } from "@/modules/crm";
import { audienceFromRows, parseCsv, readAudienceFile, type AudienceFileResult } from "@/modules/campaigns/audience-file";
import { isClosedStage } from "@/modules/campaigns/stuck-core";
import { formatDate } from "@/lib/utils";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export type AudienceChoice = {
  /** «stage» is the kind of customer (lead, qualified, customer); «pipeline» the stage of their ticket. */
  mode: "file" | "contacts" | "stage" | "pipeline";
  /** Contacts from the imported file, or the contacts chosen from the system. */
  contactIds: string[];
  lifecycle: string;
  stages: { stageIds: string[]; minDays: number; unticked: string[] };
  /** Earlier campaigns: whoever got one of them is left out. */
  excludeIds: string[];
};

export const EMPTY_AUDIENCE: AudienceChoice = { mode: "file", contactIds: [], lifecycle: "lead", stages: { stageIds: [], minDays: 0, unticked: [] }, excludeIds: [] };

const MODES: [AudienceChoice["mode"], string][] = [
  ["file", "ملف Excel / أرقام"],
  ["contacts", "جهات الاتصال"],
  ["stage", "حسب نوع العميل"],
  ["pipeline", "حسب المرحلة"],
];

/** Who receives the campaign: numbers from an Excel/CSV file or pasted, chosen contacts, or a stage. */
export function CampaignAudiencePicker({ value, onChange }: { value: AudienceChoice; onChange: (value: AudienceChoice) => void }) {
  return (
    <div className="space-y-3">
      <Label>المستلمون</Label>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label="مصدر المستلمين">
        {MODES.map(([mode, label]) => (
          <button
            key={mode}
            type="button"
            role="radio"
            aria-checked={value.mode === mode}
            className={`rounded-lg border p-2 text-sm font-medium transition-colors ${value.mode === mode ? "border-primary bg-primary/5 text-primary" : "hover:bg-accent"}`}
            onClick={() => value.mode !== mode && onChange({ ...value, mode, contactIds: [] })}
          >
            {label}
          </button>
        ))}
      </div>
      {value.mode === "file" && <FileAudience ready={value.contactIds.length} onReady={(contactIds) => onChange({ ...value, contactIds })} />}
      {value.mode === "contacts" && <ContactsAudience selected={value.contactIds} onChange={(contactIds) => onChange({ ...value, contactIds })} />}
      {value.mode === "pipeline" && <StageAudience value={value} onChange={onChange} />}
      {value.mode === "stage" && (
        <select
          aria-label="مرحلة العميل"
          className="w-full rounded-md border bg-background p-2 text-sm"
          value={value.lifecycle}
          onChange={(e) => onChange({ ...value, lifecycle: e.target.value })}
        >
          <option value="lead">Lead</option>
          <option value="qualified">مؤهل</option>
          <option value="customer">عميل</option>
        </select>
      )}
      <ExcludeReached selected={value.excludeIds} onChange={(excludeIds) => onChange({ ...value, excludeIds })} />
    </div>
  );
}

function FileAudience({ ready, onReady }: { ready: number; onReady: (contactIds: string[]) => void }) {
  const importFn = useServerFn(importCampaignAudience);
  const [table, setTable] = useState<string[][] | null>(null);
  const [source, setSource] = useState("");
  const [pasted, setPasted] = useState("");
  const [countryCode, setCountryCode] = useState("");
  const [imported, setImported] = useState<{ count: number; created: number } | null>(null);
  const result: AudienceFileResult | null = table ? audienceFromRows(table, countryCode) : null;

  const load = (rows: string[][], name: string) => {
    setTable(rows);
    setSource(name);
    setImported(null);
    onReady([]);
  };
  const importMut = useMutation({
    mutationFn: () => importFn({ data: { rows: result!.rows } }),
    onSuccess: (r) => {
      setImported({ count: r.contactIds.length, created: r.created });
      onReady(r.contactIds);
      toast.success(`تم اعتماد ${r.contactIds.length} رقم`);
    },
    onError: (e: any) => toast.error(e.message),
  });

  return (
    <div className="space-y-3 rounded-lg border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm hover:bg-accent">
          <FileSpreadsheet className="h-4 w-4" />
          اختيار ملف Excel أو CSV
          <input
            type="file"
            accept=".xlsx,.csv,.txt"
            className="sr-only"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              try {
                load(await readAudienceFile(file), file.name);
              } catch (error) {
                toast.error(error instanceof Error ? error.message : "تعذر قراءة الملف");
              }
            }}
          />
        </label>
        {source && <span className="text-xs text-muted-foreground">{source}</span>}
      </div>
      <Textarea
        rows={3}
        dir="ltr"
        placeholder={"أو الصق الأرقام هنا، رقم في كل سطر\n966501234567"}
        value={pasted}
        onChange={(e) => setPasted(e.target.value)}
        onBlur={() => pasted.trim() && load(parseCsv(pasted), "أرقام ملصقة")}
      />
      <div className="flex items-center gap-2">
        <Label htmlFor="country-code" className="shrink-0 text-xs">
          رمز الدولة للأرقام التي تبدأ بـ 0
        </Label>
        <Input
          id="country-code"
          dir="ltr"
          className="h-8 w-24"
          inputMode="numeric"
          placeholder="966"
          value={countryCode}
          onChange={(e) => {
            setCountryCode(e.target.value.replace(/\D/g, "").slice(0, 4));
            setImported(null);
            onReady([]);
          }}
        />
      </div>
      {!result && ready > 0 && <p className="text-sm text-primary">تم اعتماد {ready} رقم</p>}
      {result && (
        <div className="space-y-2 text-sm">
          <p>
            <b>{result.rows.length}</b> رقم صالح
            {result.duplicates > 0 && <> · {result.duplicates} مكرر حُذف</>}
            {result.invalid.length > 0 && <> · {result.invalid.length} غير صالح</>}
          </p>
          {result.invalid.length > 0 && (
            <p className="text-xs text-destructive" dir="ltr">
              {result.invalid.slice(0, 5).join("، ")}
              {result.invalid.length > 5 && " …"}
            </p>
          )}
          {result.rows.length > 0 && (
            <p className="text-xs text-muted-foreground" dir="ltr">
              {result.rows
                .slice(0, 3)
                .map((r) => (r.name ? `${r.name} (${r.phone})` : r.phone))
                .join("، ")}
              {result.rows.length > 3 && " …"}
            </p>
          )}
          {imported ? (
            <p className="text-primary">
              تم اعتماد {imported.count} رقم{imported.created > 0 && ` (منها ${imported.created} جهة اتصال جديدة)`}
            </p>
          ) : (
            <Button type="button" size="sm" disabled={!result.rows.length || importMut.isPending} onClick={() => importMut.mutate()}>
              {importMut.isPending ? "جارٍ الاعتماد..." : `اعتماد ${result.rows.length} رقم`}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function ContactsAudience({ selected, onChange }: { selected: string[]; onChange: (ids: string[]) => void }) {
  const searchFn = useServerFn(searchCampaignContacts);
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  const [names, setNames] = useState<Record<string, string>>({});
  // People chosen before (a draft, or «إرسال للمتبقي»): only their ids are known here, so the names shown are asked for.
  const namesFn = useServerFn(campaignContactNames);
  const unnamed = selected.slice(0, 12).filter((id) => !names[id]);
  const namesQ = useQuery({ queryKey: ["campaign-contact-names", unnamed.join()], queryFn: () => namesFn({ data: { ids: unnamed } }), enabled: unnamed.length > 0, placeholderData: (old) => old });
  const nameOf = (id: string) => names[id] || namesQ.data?.[id] || (namesQ.isFetching ? "…" : "جهة اتصال");
  // The results close after a choice and open again when searching.
  const [open, setOpen] = useState(selected.length === 0);
  useEffect(() => {
    const timer = setTimeout(() => setTerm(search), 300);
    return () => clearTimeout(timer);
  }, [search]);
  const q = useQuery({ queryKey: ["campaign-contacts", term], queryFn: () => searchFn({ data: { search: term } }) });
  const results = q.data ?? [];
  const reachable = results.filter((c) => !c.unknown);
  const toggle = (c: { id: string; name: string | null; phone: string | null }) => {
    setNames((old) => ({ ...old, [c.id]: c.name || c.phone || "" }));
    const adding = !selected.includes(c.id);
    onChange(adding ? [...selected, c.id] : selected.filter((id) => id !== c.id));
    if (adding) setOpen(false);
  };

  return (
    <div className="space-y-2 rounded-lg border p-3">
      <div className="relative">
        <Search className="absolute right-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
        <Input
          className="pr-8"
          placeholder="ابحث بالاسم أو الرقم"
          value={search}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setSearch(e.target.value);
            setOpen(true);
          }}
        />
      </div>
      {selected.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-medium">
            <Users className="ml-1 inline h-3.5 w-3.5" />
            {selected.length} محدد
          </span>
          {selected.slice(0, 12).map((id) => (
            <span key={id} className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary">
              <bdi>{nameOf(id)}</bdi>
              <button type="button" aria-label="إزالة" onClick={() => onChange(selected.filter((x) => x !== id))}>
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
          {selected.length > 12 && <span className="text-xs text-muted-foreground">+{selected.length - 12}</span>}
        </div>
      )}
      {open ? (
        <>
          <div className="max-h-64 divide-y overflow-y-auto rounded-md border">
            {q.isLoading && <p className="p-3 text-xs text-muted-foreground">جارٍ البحث...</p>}
            {q.isError && <p className="p-3 text-xs text-destructive">تعذر تحميل جهات الاتصال</p>}
            {!q.isLoading && !results.length && <p className="p-3 text-xs text-muted-foreground">لا توجد نتائج</p>}
            {results.map((c) => (
              <label
                key={c.id}
                className={`flex items-center gap-2 p-2 text-sm ${c.unknown ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:bg-accent"}`}
                title={c.unknown ? "واتساب لا يعرض رقم هذا الشخص؛ لا يمكن إرسال حملة له" : undefined}
              >
                <input type="checkbox" disabled={c.unknown} checked={selected.includes(c.id)} onChange={() => toggle(c)} />
                <span dir="auto" className="min-w-0 flex-1 truncate text-right">{c.name || "بدون اسم"}</span>
                <span className="text-xs text-muted-foreground" dir={c.unknown ? undefined : "ltr"}>
                  {c.unknown ? "رقم غير معروف" : c.phone}
                </span>
              </label>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            {reachable.length > 0 && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setNames((old) => ({ ...old, ...Object.fromEntries(reachable.map((c) => [c.id, c.name || c.phone || ""])) }));
                  onChange([...new Set([...selected, ...reachable.map((c) => c.id)])]);
                  setOpen(false);
                }}
              >
                تحديد كل النتائج ({reachable.length})
              </Button>
            )}
            {selected.length > 0 && (
              <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
                إخفاء القائمة
              </Button>
            )}
          </div>
        </>
      ) : (
        <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}>
          إضافة جهات اتصال أخرى
        </Button>
      )}
    </div>
  );
}

/**
 * Customers by the stage of their ticket: one stage, several, or all of them. Everyone in the list is ticked; the person unticks
 * whoever should not get the campaign, and they stay unticked when the list changes.
 */
function StageAudience({ value, onChange }: { value: AudienceChoice; onChange: (value: AudienceChoice) => void }) {
  const pipesFn = useServerFn(listPipelines);
  const contactsFn = useServerFn(listStageContacts);
  const pipes = useQuery({ queryKey: ["campaign-pipelines"], queryFn: () => pipesFn(), staleTime: 60_000 });
  const { stageIds, minDays, unticked } = value.stages;
  const pipelines = ((pipes.data ?? []) as any[]).filter((p) => p.stages?.length);
  const set = (stages: Partial<AudienceChoice["stages"]>) => onChange({ ...value, contactIds: [], stages: { ...value.stages, ...stages } });
  const key = [...stageIds].sort();
  const q = useQuery({
    queryKey: ["campaign-stage-contacts", key, minDays],
    queryFn: () => contactsFn({ data: { stageIds: key, minDays } }),
    enabled: stageIds.length > 0,
    staleTime: 0,
  });
  const contacts = stageIds.length ? (q.data?.contacts ?? []) : [];
  const off = new Set(unticked);
  const chosen = contacts.filter((c) => !off.has(c.id)).map((c) => c.id);
  const chosenKey = chosen.join();
  useEffect(() => {
    // While the list loads (or failed to), the people already chosen stay as they are.
    if (stageIds.length && !q.data) return;
    if (chosenKey !== value.contactIds.join()) onChange({ ...value, contactIds: chosen });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chosenKey, value.contactIds, !!q.data]);
  const toggleStages = (ids: string[], on: boolean) => set({ stageIds: on ? [...new Set([...stageIds, ...ids])] : stageIds.filter((id) => !ids.includes(id)) });
  const chip = (on: boolean) => `rounded-full border px-3 py-1.5 text-sm transition-colors ${on ? "border-primary bg-primary/10 font-medium text-primary" : "hover:bg-accent"}`;

  return (
    <div className="space-y-3 rounded-lg border p-3">
      {pipes.isLoading && <p className="text-xs text-muted-foreground">جارٍ تحميل المراحل...</p>}
      {pipes.isError && <p className="text-xs text-destructive">تعذر تحميل المراحل</p>}
      {pipelines.map((p) => {
        const open = p.stages.filter((s: any) => !isClosedStage(s)).map((s: any) => s.id as string);
        const all = p.stages.map((s: any) => s.id as string);
        const picked = stageIds.filter((id) => all.includes(id));
        const allOn = picked.length === all.length;
        const openOnly = picked.length === open.length && open.every((id: string) => picked.includes(id));
        /** Exactly these stages of this pipeline; the other pipelines stay as they are. */
        const pick = (ids: string[]) => set({ stageIds: [...stageIds.filter((id) => !all.includes(id)), ...ids] });
        return (
          <div key={p.id} className="space-y-2">
            {pipelines.length > 1 && <p className="text-xs font-medium text-muted-foreground">{p.name}</p>}
            <div className="flex flex-wrap gap-2" role="group" aria-label={`مراحل ${p.name}`}>
              {all.length > 1 && (
                <button type="button" aria-pressed={allOn} className={chip(allOn)} onClick={() => pick(allOn ? [] : all)}>
                  كل المراحل
                </button>
              )}
              {open.length > 1 && open.length < all.length && (
                <button type="button" aria-pressed={openOnly} className={chip(openOnly)} title="بدون المراحل المغلقة مثل الربح والخسارة" onClick={() => pick(openOnly ? [] : open)}>
                  المفتوحة فقط
                </button>
              )}
              {p.stages.map((s: any) => {
                const on = stageIds.includes(s.id);
                return (
                  <button key={s.id} type="button" aria-pressed={on} className={chip(on)} onClick={() => toggleStages([s.id], !on)}>
                    {s.name}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
      <label className="flex flex-wrap items-center gap-2 text-sm">
        بالمرحلة من
        <NumberInput aria-label="عدد الأيام بالمرحلة" min={0} max={365} className="w-20" value={minDays} onChange={(days) => set({ minDays: days })} />
        يوم أو أكثر
        <span className="text-xs text-muted-foreground">(0 = الكل)</span>
      </label>
      {!stageIds.length && !pipes.isLoading && <p className="text-xs text-muted-foreground">اختر مرحلة أو أكثر لتظهر قائمة العملاء.</p>}
      {stageIds.length > 0 && q.isLoading && <p className="text-xs text-muted-foreground">جارٍ التحميل...</p>}
      {stageIds.length > 0 && q.isError && (
        <p className="text-xs text-destructive">
          تعذر تحميل العملاء <button type="button" className="underline" onClick={() => q.refetch()}>إعادة المحاولة</button>
        </p>
      )}
      {stageIds.length > 0 && q.data && (
        <>
          <p className="text-xs font-medium">
            <Users className="ml-1 inline h-3.5 w-3.5" />
            {contacts.length} عميل · المحدد {chosen.length}
            {q.data.noNumber > 0 && <span className="font-normal text-muted-foreground"> · {q.data.noNumber} بدون رقم واتساب معروف</span>}
          </p>
          {contacts.length === 0 && <p className="text-xs text-muted-foreground">لا يوجد عملاء بهذه الشروط.</p>}
          {contacts.length > 0 && (
            <>
              <div className="max-h-64 divide-y overflow-y-auto rounded-md border">
                {contacts.map((c) => (
                  <label key={c.id} className="flex cursor-pointer items-center gap-2 p-2 text-sm hover:bg-accent">
                    <input type="checkbox" checked={!off.has(c.id)} onChange={() => set({ unticked: off.has(c.id) ? unticked.filter((id) => id !== c.id) : [...unticked, c.id] })} />
                    <span className="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-center sm:gap-2">
                      <span dir="auto" className="min-w-0 truncate text-right sm:flex-1">{c.name || "بدون اسم"}</span>
                      <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                        <span className="min-w-0 truncate sm:max-w-40">{c.stage}</span>
                        <span className="shrink-0">{c.days} يوم</span>
                        <span className="shrink-0" dir="ltr">{c.phone}</span>
                      </span>
                    </span>
                  </label>
                ))}
              </div>
              <div className="flex gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => set({ unticked: [] })}>تحديد الكل</Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => set({ unticked: [...new Set([...unticked, ...contacts.map((c) => c.id)])] })}>إلغاء التحديد</Button>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

/** Leaves out whoever an earlier campaign reached, e.g. the same offer for the new customers only. */
function ExcludeReached({ selected, onChange }: { selected: string[]; onChange: (ids: string[]) => void }) {
  const listFn = useServerFn(listReachedCampaigns);
  const q = useQuery({ queryKey: ["campaign-reached"], queryFn: () => listFn(), staleTime: 0 });
  const [open, setOpen] = useState(selected.length > 0);
  const campaigns = q.data ?? [];
  if (q.isSuccess && !campaigns.length && !selected.length) return null;

  return (
    <div className="space-y-2 rounded-lg border p-3">
      <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
        <input
          type="checkbox"
          checked={open}
          onChange={(e) => {
            setOpen(e.target.checked);
            if (!e.target.checked) onChange([]);
          }}
        />
        استثناء حملات محددة
      </label>
      {open && (
        <>
          <p className="text-xs text-muted-foreground">
            علّم على حملة أو أكثر: من وصلته واحدة منها لن تصله هذه الحملة. الحملات التي لا تعلّم عليها لا تؤثر، ومن فشل الإرسال له سيستلم.
          </p>
          {selected.length > 0 && (
            <p className="text-xs font-medium text-primary">
              مستثنى من وصلتهم:{" "}
              {selected.map((id, i) => (
                <span key={id}>
                  {i > 0 && "، "}«<bdi>{campaigns.find((c) => c.id === id)?.name ?? "حملة سابقة"}</bdi>»
                </span>
              ))}
            </p>
          )}
          {q.isLoading && <p className="text-xs text-muted-foreground">جارٍ التحميل...</p>}
          {q.isError && <p className="text-xs text-destructive">تعذر تحميل الحملات السابقة</p>}
          <div className="max-h-52 divide-y overflow-y-auto rounded-md border empty:hidden">
            {campaigns.map((c) => (
              <label key={c.id} className="flex cursor-pointer items-center gap-2 p-2 text-sm hover:bg-accent">
                <input type="checkbox" checked={selected.includes(c.id)} onChange={() => onChange(selected.includes(c.id) ? selected.filter((id) => id !== c.id) : [...selected, c.id])} />
                <span className="flex min-w-0 flex-1 flex-col gap-x-2 sm:flex-row sm:items-center">
                  <span dir="auto" className="min-w-0 truncate text-right sm:flex-1">{c.name}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{formatDate(c.at)}</span>
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  وصلت {c.reached}
                  {c.waiting > 0 && ` · بالطابور ${c.waiting}`}
                </span>
              </label>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
