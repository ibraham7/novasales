import { useEffect, useMemo, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Archive, ArchiveRestore, Check, ChevronLeft, Search as SearchIcon, ChevronRight, Filter, Globe, Inbox, KanbanSquare, Loader2, PanelRightClose, PanelRightOpen, Sparkles, Star, Trash2, UserPlus, X } from "lucide-react";
import { archiveMarketingProspects, deleteMarketingProspects, discoverMarketingProspects, getDiscoveryStatus, deleteSavedSearchFn, enrichMarketingProspects, listMarketingProspects, listMarketingSearches, listSavedSearches, promoteMarketingProspects, addMarketingProspectsToPipeline, saveSearchFn, updateMarketingProspects } from "@/modules/marketing/marketing.functions";
import { EMPTY_FILTERS, countActiveFilters, decodeFilters, encodeFilters, filterChips, PROCESSING_LABELS, type Filters } from "@/modules/marketing/filters";
import { PROSPECT_STATUS_LABELS, type ManualStatus } from "@/modules/marketing/statuses";
import { toast } from "@/lib/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FiltersSidebar } from "./filters-sidebar";
import { PresetsMenu } from "./presets-menu";
import { hidePresetFn, listHiddenPresetsFn, restorePresetsFn } from "@/modules/marketing/marketing.functions";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ProspectSheet, type ProspectRow } from "./prospect-sheet";
import { StatusBadge } from "./status-badge";

const PAGE_SIZE = 25;

/** The business has a suggested website or social page waiting for a person to accept or ignore it. */
const hasSuggestions = (r: { discovered?: { website?: unknown; socials?: Record<string, unknown> } | null }) =>
  Boolean(r.discovered?.website) || Object.keys(r.discovered?.socials ?? {}).length > 0;

const STATUS_CHIPS: { status: ManualStatus | "contacted" | null; label: string }[] = [
  { status: null, label: "الكل" },
  { status: "review", label: "يحتاج مراجعة" },
  { status: "qualified", label: "مؤهلة" },
  { status: "approved", label: "معتمدة للتواصل" },
  { status: "contacted", label: "تم التواصل" },
];

const BULK: { status: ManualStatus; label: string; variant: "default" | "outline" }[] = [
  { status: "qualified", label: "مؤهل", variant: "outline" },
  { status: "approved", label: "اعتماد للتواصل", variant: "default" },
  { status: "review", label: "يحتاج مراجعة", variant: "outline" },
  { status: "excluded", label: "استبعاد", variant: "outline" },
];

/** The saved businesses: filters on one side, a table with checkboxes on the other, bulk actions on top. */
export function ProspectsPanel({ focusSearchId }: { focusSearchId: string | null }) {
  const qc = useQueryClient();
  const listFn = useServerFn(listMarketingProspects);
  const searchesFn = useServerFn(listMarketingSearches);
  const updateFn = useServerFn(updateMarketingProspects);
  const enrichFn = useServerFn(enrichMarketingProspects);
  const deleteFn = useServerFn(deleteMarketingProspects);
  const archiveFn = useServerFn(archiveMarketingProspects);
  const discoverFn = useServerFn(discoverMarketingProspects);
  const discoveryStatusFn = useServerFn(getDiscoveryStatus);
  const promoteFn = useServerFn(promoteMarketingProspects);
  const toPipelineFn = useServerFn(addMarketingProspectsToPipeline);

  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [debounced, setDebounced] = useState<Filters>(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // The working list, or the archive (businesses put away; kept, hidden, and left out of every campaign).
  const [view, setView] = useState<"active" | "archived">("active");
  const [open, setOpen] = useState<ProspectRow | null>(null);
  const [showFilters, setShowFilters] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [ready, setReady] = useState(false);
  const saveFn = useServerFn(saveSearchFn);
  const savedFn = useServerFn(listSavedSearches);
  const removeSavedFn = useServerFn(deleteSavedSearchFn);
  const hiddenPresetsFn = useServerFn(listHiddenPresetsFn);
  const hidePresetServer = useServerFn(hidePresetFn);
  const restorePresetsServer = useServerFn(restorePresetsFn);

  // A shared link opens with its filters (the «f» parameter).
  useEffect(() => {
    const fromUrl = decodeFilters(new URLSearchParams(window.location.search).get("f"));
    setFilters(fromUrl);
    setDebounced(fromUrl);
    setReady(true);
  }, []);
  // Text typing waits a moment; everything else applies at once through the same timer.
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(filters), 250);
    return () => clearTimeout(timer);
  }, [filters]);
  useEffect(() => {
    if (!ready) return;
    const url = new URL(window.location.href);
    const encoded = encodeFilters(filters);
    if (encoded) url.searchParams.set("f", encoded);
    else url.searchParams.delete("f");
    window.history.replaceState(null, "", url);
  }, [filters, ready]);
  // A search that just finished is shown first.
  useEffect(() => {
    if (focusSearchId) setFilters((f) => ({ ...EMPTY_FILTERS, searchId: focusSearchId, sort: f.sort }));
  }, [focusSearchId]);
  const debouncedKey = JSON.stringify(debounced);
  useEffect(() => {
    setPage(1);
    setSelected(new Set());
  }, [debouncedKey, view]);

  const query = useMemo(() => ({ filters: debounced, page, pageSize: PAGE_SIZE, archived: view === "archived" }), [debounced, page, view]);
  const list = useQuery({ queryKey: ["marketing-prospects", query], queryFn: () => listFn({ data: query }), placeholderData: keepPreviousData, enabled: ready });
  const searches = useQuery({ queryKey: ["marketing-searches"], queryFn: () => searchesFn(), staleTime: 60_000 });

  const rows = (list.data?.rows ?? []) as ProspectRow[];
  const total = list.data?.total ?? 0;
  const counts = (list.data?.counts ?? {}) as Record<string, number>;
  const archivedTotal = list.data?.archivedTotal ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const allOnPage = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const activeFilters = countActiveFilters(filters);
  const chips = filterChips(filters);
  const saved = useQuery({ queryKey: ["marketing-saved-searches"], queryFn: () => savedFn(), staleTime: 60_000 });
  const saveSearch = useMutation({
    mutationFn: (name: string) => saveFn({ data: { name, filters } }),
    onSuccess: () => {
      toast.success("حُفظ البحث");
      qc.invalidateQueries({ queryKey: ["marketing-saved-searches"] });
    },
    onError: (error: Error) => toast.error(error.message),
  });
  const hiddenPresets = useQuery({ queryKey: ["marketing-hidden-presets"], queryFn: () => hiddenPresetsFn(), staleTime: 60_000 });
  const hidePreset = useMutation({
    mutationFn: (id: string) => hidePresetServer({ data: { id } }),
    onSuccess: () => {
      toast.success("حُذف القالب من قائمتك. تقدر ترجعه من أسفل القائمة");
      qc.invalidateQueries({ queryKey: ["marketing-hidden-presets"] });
    },
    onError: (error: Error) => toast.error(error.message),
  });
  const restorePresets = useMutation({
    mutationFn: () => restorePresetsServer(),
    onSuccess: (r) => {
      toast.success(`رجعت ${r.restored} قالب`);
      qc.invalidateQueries({ queryKey: ["marketing-hidden-presets"] });
    },
    onError: (error: Error) => toast.error(error.message),
  });
  const removeSaved = useMutation({
    mutationFn: (id: string) => removeSavedFn({ data: { id } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["marketing-saved-searches"] }),
    onError: (error: Error) => toast.error(error.message),
  });
  const searchOptions = (searches.data ?? []).map((x: any) => ({ id: x.id as string, label: `${[x.params?.what, x.params?.city].filter(Boolean).join(" - ")} (${x.results_count})` }));
  const sidebar = <FiltersSidebar filters={filters} onChange={setFilters} counts={counts} searches={searchOptions} />;

  const bulk = useMutation({
    mutationFn: (status: ManualStatus) => updateFn({ data: { ids: [...selected], status } }),
    onSuccess: (r, status) => {
      if (r.changed) toast.success(`تم تحديث ${r.changed} جهة إلى «${PROSPECT_STATUS_LABELS[status]}»`);
      if (r.stopped) toast.error(`${r.stopped} جهة ألغت اشتراكها ورقمها بقائمة «لا ترسل»؛ احذف الرقم من تبويب «لا ترسل» أولاً لتتمكن من اعتمادها`);
      else if (!r.changed) toast.error("لم تتغير أي جهة: حالتها الحالية لا تسمح بالتغيير اليدوي");
      setSelected(new Set());
      qc.invalidateQueries({ queryKey: ["marketing-prospects"] });
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const promote = useMutation({
    mutationFn: () => promoteFn({ data: { ids: [...selected].slice(0, 50) } }),
    onSuccess: (r) => {
      const done = r.promoted + r.linked;
      const skipped = [r.already && `${r.already} منقولة سابقاً`, r.blocked && `${r.blocked} ألغت الاشتراك`, r.noPhone && `${r.noPhone} بلا رقم`, r.notReady && `${r.notReady} لم تعتمد بعد`].filter(Boolean).join(" · ");
      if (done) toast.success(`نُقلت ${done} جهة إلى العملاء المحتملين${r.linked ? ` (${r.linked} كانت موجودة بالـCRM وارتبطت بها)` : ""}${skipped ? ` · ${skipped}` : ""}`);
      else toast.error(skipped || "لم تُنقل أي جهة");
      if (r.failed.length) toast.error(`تعذّر نقل ${r.failed.length}: ${r.failed[0]!.error}`);
      setSelected(new Set());
      qc.invalidateQueries({ queryKey: ["marketing-prospects"] });
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const toPipeline = useMutation({
    mutationFn: () => toPipelineFn({ data: { ids: [...selected].slice(0, 50) } }),
    onSuccess: (r) => {
      const skipped = [r.existing && `${r.existing} لها تذكرة مفتوحة أصلاً`, r.already && `${r.already} أُضيفت سابقاً`, r.blocked && `${r.blocked} ألغت الاشتراك`, r.notReady && `${r.notReady} مستبعدة أو غير صالحة`].filter(Boolean).join(" · ");
      if (r.added) toast.success(`أُضيفت ${r.added} جهة إلى أول مرحلة بقمع المبيعات${skipped ? ` · ${skipped}` : ""}`);
      else toast.error(skipped || "لم تُضف أي جهة");
      if (r.failed.length) toast.error(`تعذّرت إضافة ${r.failed.length}: ${r.failed[0]!.error}`);
      setSelected(new Set());
      qc.invalidateQueries({ queryKey: ["marketing-prospects"] });
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const archive = useMutation({
    mutationFn: (archived: boolean) => archiveFn({ data: { ids: [...selected], archive: archived } }),
    onSuccess: (r) => {
      toast.success(r.archived ? `أُرشفت ${r.changed} جهة. تجدها في «الأرشيف» ويمكنك استعادتها` : `استُعيدت ${r.changed} جهة إلى القائمة`);
      setSelected(new Set());
      qc.invalidateQueries({ queryKey: ["marketing-prospects"] });
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const remove = useMutation({
    mutationFn: () => deleteFn({ data: { ids: [...selected] } }),
    onSuccess: (r) => {
      toast.success(`حُذفت ${r.deleted} جهة نهائياً`);
      setSelected(new Set());
      qc.invalidateQueries({ queryKey: ["marketing-prospects"] });
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const discoveryStatus = useQuery({ queryKey: ["marketing-discovery-status"], queryFn: () => discoveryStatusFn(), staleTime: 5 * 60_000 });
  const discover = useMutation({
    mutationFn: () => discoverFn({ data: { ids: [...selected].slice(0, 25) } }),
    onSuccess: (r) => {
      const searched = r.requested - r.tooGeneric - r.alreadyComplete;
      const parts = [
        `${r.confirmed} أُضيفت بعد التأكد (رقم الجهة ظهر في النتيجة)`,
        `${r.suggested} اقتراحات تحتاج مراجعتك`,
        `${r.nothingFound} بلا نتيجة موثوقة`,
        r.tooGeneric ? `${r.tooGeneric} اسمها عام جداً للبحث` : null,
        r.alreadyComplete ? `${r.alreadyComplete} مكتملة أصلاً` : null,
      ].filter(Boolean);
      toast.success(`بحثنا عن ${searched} جهة: ${parts.join(" · ")}`);
      if (r.failed) toast.error(r.error ?? `تعذّر البحث لـ ${r.failed} جهة`);
      qc.invalidateQueries({ queryKey: ["marketing-prospects"] });
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const enrich = useMutation({
    mutationFn: () => enrichFn({ data: { ids: [...selected].slice(0, 25) } }),
    onSuccess: (r) => {
      toast.success(
        `قُرئ ${r.done} موقع: بريد عند ${r.withEmail}، أرقام عند ${r.withPhone}، واتساب عند ${r.withWhatsapp}، حسابات عند ${r.withSocial}${r.fromProfileLink ? ` (منها ${r.fromProfileLink} موقعها صفحة سوشال أو رابط واتساب)` : ""}${r.failed ? ` · تعذّر ${r.failed}` : ""}${r.noWebsite ? ` · ${r.noWebsite} بلا موقع في خرائط قوقل فلا يوجد ما يُقرأ` : ""}`,
      );
      qc.invalidateQueries({ queryKey: ["marketing-prospects"] });
    },
    onError: (error: Error) => toast.error(error.message),
  });

  return (
    <div className={sidebarOpen ? "grid gap-4 lg:grid-cols-[17rem_1fr]" : "grid gap-4"}>
      {sidebarOpen && <Card className="hidden h-fit max-h-[80vh] overflow-y-auto p-4 lg:block">{sidebar}</Card>}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" className="lg:hidden" onClick={() => setShowFilters(!showFilters)}>
            <Filter className="ml-1 h-4 w-4" /> الفلاتر{activeFilters > 0 && ` (${activeFilters})`}
          </Button>
          <Button variant="outline" size="sm" className="hidden lg:inline-flex" onClick={() => setSidebarOpen(!sidebarOpen)}>
            {sidebarOpen ? <PanelRightClose className="ml-1 h-4 w-4" /> : <PanelRightOpen className="ml-1 h-4 w-4" />}
            {sidebarOpen ? "إخفاء الفلاتر" : `الفلاتر${activeFilters > 0 ? ` (${activeFilters})` : ""}`}
          </Button>
          <p className="text-sm text-muted-foreground">
            {list.isFetching && !list.isPending ? <Loader2 className="ml-1 inline h-3.5 w-3.5 animate-spin" /> : null}
            {total} جهة{view === "archived" ? " في الأرشيف" : ""}
          </p>
          <Button variant={view === "archived" ? "default" : "outline"} size="sm" onClick={() => setView(view === "archived" ? "active" : "archived")}>
            {view === "archived" ? <ChevronRight className="ml-1 h-4 w-4" /> : <Archive className="ml-1 h-4 w-4" />}
            {view === "archived" ? "العودة للقائمة" : `الأرشيف${archivedTotal > 0 ? ` (${archivedTotal})` : ""}`}
          </Button>
          <div className="mr-auto flex items-center gap-2">
            <Label htmlFor="mk-sort" className="text-xs text-muted-foreground">
              الترتيب
            </Label>
            <select id="mk-sort" className="rounded-md border bg-background p-1.5 text-sm" value={filters.sort} onChange={(e) => setFilters({ ...filters, sort: e.target.value as Filters["sort"] })}>
              <option value="recent">الأحدث</option>
              <option value="rating">الأعلى تقييماً</option>
              <option value="name">الاسم</option>
            </select>
          </div>
        </div>
        {showFilters && <Card className="max-h-[70vh] overflow-y-auto p-4 lg:hidden">{sidebar}</Card>}

        <PresetsMenu
          current={filters}
          active={activeFilters > 0}
          saved={(saved.data ?? []) as { id: string; name: string; filters: Filters }[]}
          onApply={(f) => setFilters(f)}
          onSave={(name) => saveSearch.mutate(name)}
          onDelete={(id) => removeSaved.mutate(id)}
          saving={saveSearch.isPending}
          hiddenPresets={hiddenPresets.data ?? []}
          onHidePreset={(id) => hidePreset.mutate(id)}
          onRestorePresets={() => restorePresets.mutate()}
        />

        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="الحالة">
            {STATUS_CHIPS.map((c) => {
              const on = view === "active" && (c.status === null ? filters.status.include.length === 0 : filters.status.include.length === 1 && filters.status.include[0] === c.status);
              const n = c.status === null ? Object.values(counts).reduce((a, b) => a + b, 0) : counts[c.status] ?? 0;
              return (
                <Button key={c.label} size="sm" variant={on ? "default" : "outline"} className="rounded-full" onClick={() => { setView("active"); setFilters({ ...filters, status: { include: c.status ? [c.status] : [], exclude: [] } }); }}>
                  {c.label} ({n})
                </Button>
              );
            })}
            <Button size="sm" variant={view === "archived" ? "default" : "outline"} className="rounded-full" onClick={() => setView("archived")}>المؤرشفة ({archivedTotal})</Button>
          </div>
          {view === "active" && (
            <div className="flex flex-wrap items-center gap-2 text-sm" role="group" aria-label="المعالجة">
              <span className="text-muted-foreground">المعالجة:</span>
              {(Object.keys(PROCESSING_LABELS) as (keyof typeof PROCESSING_LABELS)[]).map((k) => (
                <Button key={k} size="sm" variant={filters.processing === k ? "default" : "outline"} className="h-7 rounded-full px-3 text-xs" onClick={() => setFilters({ ...filters, processing: filters.processing === k ? "" : k })}>
                  {PROCESSING_LABELS[k]}
                </Button>
              ))}
            </div>
          )}
        </div>

        {chips.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {chips.map((c) => (
              <span
                key={c.id}
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs ${c.tone === "include" ? "border-emerald-500/40 bg-emerald-500/10" : c.tone === "exclude" ? "border-red-500/40 bg-red-500/10" : "bg-muted"}`}
              >
                {c.label}
                <button type="button" aria-label={`إزالة ${c.label}`} onClick={() => setFilters(c.remove(filters))}>
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
            <Button variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={() => setFilters({ ...EMPTY_FILTERS, sort: filters.sort })}>
              مسح الكل
            </Button>
          </div>
        )}

        {selected.size > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 p-2.5">
            <span className="text-sm font-medium">تم تحديد {selected.size}</span>
            {view === "active" && (
              <>
                {BULK.map((b) => (
                  <Button key={b.status} size="sm" variant={b.variant} disabled={bulk.isPending} onClick={() => bulk.mutate(b.status)}>
                    {b.label}
                  </Button>
                ))}
                <Button size="sm" variant="outline" disabled={enrich.isPending} onClick={() => enrich.mutate()}>
                  {enrich.isPending ? <Loader2 className="ml-1 h-3.5 w-3.5 animate-spin" /> : <Sparkles className="ml-1 h-3.5 w-3.5" />}
                  إثراء من المواقع{selected.size > 25 ? " (أول 25)" : ""}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={discover.isPending || discoveryStatus.data?.configured === false}
                  title={discoveryStatus.data?.configured === false ? "خدمة البحث غير مفعّلة على الخادم (SERPER_API_KEY)" : "يبحث على الإنترنت عن موقع الجهة وحساباتها باسمها ومدينتها (حوالي استعلامين لكل جهة)"}
                  onClick={() => discover.mutate()}
                >
                  {discover.isPending ? <Loader2 className="ml-1 h-3.5 w-3.5 animate-spin" /> : <SearchIcon className="ml-1 h-3.5 w-3.5" />}
                  اكتشاف الحساب والموقع{selected.size > 25 ? " (أول 25)" : ""}
                </Button>
                <Button size="sm" variant="outline" disabled={promote.isPending} onClick={() => promote.mutate()}>
                  {promote.isPending ? <Loader2 className="ml-1 h-3.5 w-3.5 animate-spin" /> : <UserPlus className="ml-1 h-3.5 w-3.5" />}
                  نقل إلى العملاء المحتملين
                </Button>
                <Button size="sm" disabled={toPipeline.isPending} onClick={() => toPipeline.mutate()} title="يفتح تذكرة لكل جهة محددة في أول مرحلة من قمع المبيعات">
                  {toPipeline.isPending ? <Loader2 className="ml-1 h-3.5 w-3.5 animate-spin" /> : <KanbanSquare className="ml-1 h-3.5 w-3.5" />}
                  إضافة إلى المراحل
                </Button>
              </>
            )}
            <Button size="sm" variant="outline" disabled={archive.isPending} onClick={() => archive.mutate(view === "active")}>
              {archive.isPending ? <Loader2 className="ml-1 h-3.5 w-3.5 animate-spin" /> : view === "active" ? <Archive className="ml-1 h-3.5 w-3.5" /> : <ArchiveRestore className="ml-1 h-3.5 w-3.5" />}
              {view === "active" ? "أرشفة" : "استعادة من الأرشيف"}
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="text-destructive"
              disabled={remove.isPending}
              onClick={() => {
                if (window.confirm(`حذف ${selected.size} جهة نهائياً؟ لا يمكن التراجع. (أرقام «لا ترسل» تبقى محفوظة)`)) remove.mutate();
              }}
            >
              {remove.isPending ? <Loader2 className="ml-1 h-3.5 w-3.5 animate-spin" /> : <Trash2 className="ml-1 h-3.5 w-3.5" />}
              حذف نهائي
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
              إلغاء التحديد
            </Button>
            <p className="w-full text-xs text-muted-foreground">
              {view === "active"
                ? "«اعتماد للتواصل» لا يرسل شيئاً؛ الإرسال يكون لاحقاً من حملة تعتمدها أنت. «أرشفة» تُخفي الجهة من القائمة وتُخرجها من أي حملة، ولا تحذف شيئاً."
                : "الجهات المؤرشفة لا تظهر في القائمة ولا تدخل أي حملة. «استعادة» تعيدها بحالتها كما كانت."}
            </p>
          </div>
        )}

        <Card className="overflow-hidden">
          {list.isPending ? (
            <div className="space-y-2 p-4">
              {Array.from({ length: 6 }, (_, i) => (
                <Skeleton key={i} className="h-10 w-full" />
              ))}
            </div>
          ) : list.isError ? (
            <p className="p-6 text-sm text-destructive">{(list.error as Error).message}</p>
          ) : rows.length === 0 ? (
            <div className="flex flex-col items-center gap-2 p-10 text-center text-muted-foreground">
              <Inbox className="h-8 w-8" />
              <p className="text-sm">{activeFilters ? "لا توجد جهات تطابق الفلاتر." : view === "archived" ? "الأرشيف فارغ. حدّد جهات من القائمة واضغط «أرشفة»." : "لا توجد جهات بعد. ابدأ ببحث جديد من الأعلى."}</p>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-12 text-start [&:has([role=checkbox])]:pr-3">
                    <Checkbox
                      aria-label="تحديد كل الصفحة"
                      checked={allOnPage}
                      onCheckedChange={(v) => setSelected(v === true ? new Set([...selected, ...rows.map((r) => r.id)]) : new Set([...selected].filter((id) => !rows.some((r) => r.id === id))))}
                    />
                  </TableHead>
                  <TableHead className="text-start">الجهة</TableHead>
                  <TableHead className="w-44 text-start">الهاتف</TableHead>
                  <TableHead className="hidden w-28 text-start md:table-cell">الموقع</TableHead>
                  <TableHead className="hidden w-28 text-start sm:table-cell">التقييم</TableHead>
                  <TableHead className="w-32 text-start">الحالة</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id} className="cursor-pointer" data-state={selected.has(r.id) ? "selected" : undefined} onClick={() => setOpen(r)}>
                    <TableCell className="[&:has([role=checkbox])]:pr-3" onClick={(e) => e.stopPropagation()}>
                      <Checkbox
                        aria-label={`تحديد ${r.name}`}
                        checked={selected.has(r.id)}
                        onCheckedChange={(v) => setSelected((old) => {
                          const next = new Set(old);
                          if (v === true) next.add(r.id);
                          else next.delete(r.id);
                          return next;
                        })}
                      />
                    </TableCell>
                    <TableCell className="max-w-[16rem] text-start">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate font-medium">{r.name}</span>
                        {r.enrich_status === "done" && (
                          <Badge variant="outline" className="shrink-0 gap-0.5 border-emerald-300 bg-emerald-50 text-[10px] text-emerald-700" title="تم إثراء هذه الجهة">
                            <Check className="h-3 w-3" /> مُثرى
                          </Badge>
                        )}
                        {hasSuggestions(r) && (
                          <Badge variant="outline" className="shrink-0 border-sky-300 bg-sky-50 text-[10px] text-sky-700" title="وجدنا حسابات أو موقعاً محتملاً؛ افتح الجهة لتراجعها">مقترحات</Badge>
                        )}
                        {r.enrich_status === "no_website" && (
                          <Badge variant="outline" className="shrink-0 text-[10px] text-muted-foreground" title="جرى الإثراء لكن لا يوجد موقع لقراءته">بلا موقع</Badge>
                        )}
                        {r.enrich_status === "failed" && (
                          <Badge variant="outline" className="shrink-0 border-amber-300 bg-amber-50 text-[10px] text-amber-700" title={r.enrich_error ?? "تعذّر قراءة الموقع"}>تعذّر</Badge>
                        )}
                      </div>
                      <div className="truncate text-xs text-muted-foreground">{[r.category, r.address].filter(Boolean).join(" · ")}</div>
                    </TableCell>
                    <TableCell>
                      {r.phone_raw ? (
                        <div className="flex flex-col items-start gap-0.5">
                          <span dir="ltr" className="whitespace-nowrap text-sm tabular-nums">
                            {r.phone_raw}
                          </span>
                          {r.phone_kind === "mobile" && <Badge variant="outline" className="text-[10px]">جوال</Badge>}
                          {r.phone_kind === "landline" && <Badge variant="outline" className="text-[10px] text-muted-foreground">ثابت</Badge>}
                        </div>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      {r.website || r.emails?.length || r.site_whatsapp || r.site_phones?.length || (r.socials && Object.keys(r.socials).length) ? (
                        <div className="flex flex-col items-start gap-0.5">
                          {r.website ? (
                            <a href={r.website} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline" onClick={(e) => e.stopPropagation()}>
                              <Globe className="h-3.5 w-3.5" /> فتح
                            </a>
                          ) : null}
                          {r.emails?.length ? <Badge variant="outline" className="text-[10px]">بريد</Badge> : null}
                          {r.site_phones?.length ? <Badge variant="outline" className="text-[10px]">رقم من الموقع</Badge> : null}
                          {r.site_whatsapp ? <Badge variant="outline" className="text-[10px]">واتساب</Badge> : null}
                          {r.socials && Object.keys(r.socials).length ? <Badge variant="outline" className="text-[10px]">سوشال</Badge> : null}
                        </div>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="hidden sm:table-cell">
                      {r.rating != null ? (
                        <span className="inline-flex items-center gap-1 text-sm">
                          <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" /> {Number(r.rating).toFixed(1)}
                          <span className="text-xs text-muted-foreground">({r.ratings_count ?? 0})</span>
                        </span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={r.status} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Card>

        {total > PAGE_SIZE && (
          <div className="flex items-center justify-center gap-3 text-sm">
            <Button variant="outline" size="icon" aria-label="الصفحة التالية" disabled={page >= pages} onClick={() => setPage(page + 1)}>
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span>
              صفحة {page} من {pages}
            </span>
            <Button variant="outline" size="icon" aria-label="الصفحة السابقة" disabled={page <= 1} onClick={() => setPage(page - 1)}>
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        )}
      </div>
      <ProspectSheet row={open} onClose={() => setOpen(null)} />
    </div>
  );
}
