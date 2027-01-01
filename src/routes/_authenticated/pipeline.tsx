import { saveBoardFilter } from "@/lib/board-filter";
import { createFileRoute, Link, Outlet, useRouterState } from "@tanstack/react-router";
import { DatePicker } from "@/components/ui/date-picker";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type UIEvent } from "react";
import { toast } from "@/lib/toast";
import { dateFilterActive, inDateRange, DATE_PRESET_LABELS, type DatePreset } from "@/modules/crm/board-date";
import { AlertTriangle, FileSpreadsheet, KanbanSquare, SlidersHorizontal, Settings2, UserPlus, MessageCircle, Plus, ArrowLeftRight, Shuffle, PhoneCall } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { matchesSearch } from "@/lib/fuzzy-search";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { getPipelinePageMeta, moveOpportunityToStage, listOpportunitiesBoard, getBoardStageCounts, reorderBoardColumn, addTicketFollowup, undoTicketFollowup, createOpportunityInStage, listOppLabels, createOppLabel, upsertStage, reorderStages, getOpportunityWorkspace } from "@/modules/crm";
import { getMergedChatForOpportunity } from "@/modules/messaging";
import { setStageQualityLevel } from "@/modules/integrations/conversions.functions";
import { QUALITY_LEVELS, QUALITY_LEVEL_KEYS, type QualityLevel } from "@/modules/integrations/conversion-model";

import { useMyPermissions } from "@/platform/rbac/use-permission";
import { SmartPhoneInput, usePhoneCountry } from "@/components/crm/smart-phone-input";
import { readPhone } from "@/modules/crm/smart-phone";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { quickAssignOpportunity } from "@/modules/assignments/lead-assignments.functions";
import { redistributeLostTickets } from "@/modules/assignments/redistribute.functions";
import { RedistributeDialog, type RedistributeMessage } from "@/components/crm/redistribute-dialog";
import { LabelChip, LabelPicker } from "@/components/crm/ticket-labels";
import { TicketEditDialog } from "@/components/crm/ticket-edit-dialog";
import { TicketValueField } from "@/components/crm/ticket-value-field";
import { ConflictsDialog, useAgentConflicts, useConflictOpportunityIds } from "@/components/pipeline-admin/conflicts-dialog";
import { PipelineAdminDialog } from "@/components/pipeline-admin/pipeline-admin-dialog";
import { ImportTicketsDialog } from "@/components/crm/import-tickets-dialog";
import { BOARD_SORT_LABELS, BOARD_SORTS, formatMoney, formatTotals, floatUnreadFirst, floatsUnreadFirst, isBoardSort, isUnreadTicket, isContactSort, parseAmount, placeInColumn, sortByContact, sortByStageEntered, sumByCurrency, type BoardSort } from "@/modules/crm/board-money";
import { sharePercent } from "@/lib/share-percent";
import { StageDragHandle } from "@/components/crm/stage-drag-handle";
import { stageOrderEffect, stageOrderProblem } from "@/modules/crm/stage-order";
import { askConfirm } from "@/components/ui/confirm-dialog";
import { startDragAutoscroll } from "@/lib/drag-autoscroll";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { cn, formatDateTime } from "@/lib/utils";

function formatRelativeShort(iso: string) {
  const d = new Date(iso).getTime();
  if (!d) return "";
  const diff = Date.now() - d;
  const m = Math.floor(diff / 60000);
  if (m < 1) return "الآن";
  if (m < 60) return `${m}د`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}س`;
  const dd = Math.floor(h / 24);
  if (dd < 7) return `${dd}ي`;
  return new Date(iso).toLocaleDateString("ar", { day: "numeric", month: "short" });
}

export const Route = createFileRoute("/_authenticated/pipeline")({
  head: () => ({
    meta: [
      { title: "المراحل - NovaSales" },
      { name: "description", content: "لوحة كانبان تفاعلية لفرص المبيعات." },
    ],
  }),
  component: PipelinePage,
});

/**
 * Where the user was on the board, kept outside the component so it survives even if the page is rebuilt while a ticket is open:
 * how far the board is scrolled sideways, how far down each column is, and how many tickets each column had loaded.
 */
type BoardScroll = { left: number; cols: Record<string, number> };
let boardScroll: BoardScroll | null = null;
let boardLimits: Record<string, number> = {};

function PipelinePage() {
  const qc = useQueryClient();
  const isDetailRoute = useRouterState({ select: (s) => s.location.pathname.startsWith("/pipeline/") });
  const listMeta = useServerFn(getPipelinePageMeta);
  const listBoard = useServerFn(listOpportunitiesBoard);
  const listCounts = useServerFn(getBoardStageCounts);
  const move = useServerFn(moveOpportunityToStage);
  const doQuickAssign = useServerFn(quickAssignOpportunity);
  const doRedistribute = useServerFn(redistributeLostTickets);

  const [deptFilter, setDeptFilter] = useState<string>("all");
  const [agentFilter, setAgentFilter] = useState<string>("all");
  const [channelFilter, setChannelFilter] = useState<string>("all");
  const [unreadOnly, setUnreadOnly] = useState(false);
  // The day a ticket was opened: last day / 7 days / month / a chosen range.
  const [dateRange, setDateRange] = useState<DatePreset>("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const dateActive = dateFilterActive(dateRange, dateFrom, dateTo);
  // On a phone the board gets the screen: the extra buttons and the filters wait behind one «خيارات» button.
  const [showOptions, setShowOptions] = useState(false);
  const [search, setSearch] = useState("");
  const [pipelineId, setPipelineId] = useState<string | null>(null);

  const metaQ = useQuery({
    queryKey: ["pipeline-page-meta"],
    queryFn: () => listMeta(),
    staleTime: 5 * 60 * 1000,
  });
  const pipesQ = { ...metaQ, data: metaQ.data?.pipelines };
  const deptsQ = { ...metaQ, data: metaQ.data?.departments };
  const membersQ = { ...metaQ, data: metaQ.data?.members };
  // أثناء البحث نجلب كل التذاكر (لا أحدث 500 فقط) حتى تظهر التذاكر القديمة.
  const searching = search.trim().length > 0;
  // A search or a date filter needs every ticket, not only the newest few of each stage.
  const loadAll = searching || dateActive;
  // Each stage shows its newest tickets first; «عرض المزيد» raises that stage's limit.
  const [stageLimits, setStageLimits] = useState<Record<string, number>>(() => boardLimits);
  useEffect(() => {
    boardLimits = stageLimits;
  }, [stageLimits]);
  const loadMore = useCallback((stageId: string) => setStageLimits((l) => ({ ...l, [stageId]: (l[stageId] ?? PER_STAGE) + MORE_STEP })), []);
  // How tickets are ordered inside every column; remembered on this device.
  // New tickets and tickets just moved into a stage come first (and stay visible): the plain «newest» order hid a moved older ticket behind the
  // ten shown per stage. A person who picked another order keeps it.
  const [sort, setSort] = useState<BoardSort>("stage_entered");
  // Tickets moved in this visit: always loaded, wherever they rank in their new stage.
  const [movedIds, setMovedIds] = useState<string[]>([]);
  const rememberMoved = useCallback((id: string) => setMovedIds((ids) => [id, ...ids.filter((x) => x !== id)].slice(0, 20)), []);
  useEffect(() => {
    try {
      const saved = localStorage.getItem("pipeline-sort");
      if (isBoardSort(saved)) setSort(saved);
    } catch {
      /* storage can be unavailable */
    }
  }, []);
  // A ticket with a new message goes to the top of its column. Off by default (the order is then exactly the one chosen); a person
  // who turns it on keeps it on this device.
  const [unreadFirst, setUnreadFirst] = useState(false);
  useEffect(() => {
    try {
      if (localStorage.getItem("pipeline-unread-first") === "1") setUnreadFirst(true);
    } catch {
      /* storage can be unavailable */
    }
  }, []);
  const toggleUnreadFirst = () =>
    setUnreadFirst((on) => {
      try {
        localStorage.setItem("pipeline-unread-first", on ? "0" : "1");
      } catch {
        /* storage can be unavailable */
      }
      return !on;
    });
  const changeSort = (value: BoardSort) => {
    setSort(value);
    try {
      localStorage.setItem("pipeline-sort", value);
    } catch {
      /* storage can be unavailable */
    }
  };
  useEffect(() => {
    saveBoardFilter({ ownerAgentId: agentFilter, departmentId: deptFilter });
  }, [agentFilter, deptFilter]);
  // The new-messages-first rule applies only to the default order (see floatsUnreadFirst).
  const unreadOnTop = floatsUnreadFirst(sort, unreadFirst);
  const boardQ = useQuery({
    queryKey: ["pipeline-board", deptFilter, agentFilter, loadAll, loadAll ? null : stageLimits, sort, unreadOnTop, movedIds.join(",")],
    queryFn: () =>
      listBoard({
        data: {
          ...(deptFilter === "all" ? {} : { departmentId: deptFilter }),
          ...(agentFilter === "all" ? {} : { ownerAgentId: agentFilter }),
          all: loadAll,
          ...(sort !== "newest" ? { sort } : {}),
          ...(movedIds.length && !loadAll ? { include: movedIds } : {}),
          ...(unreadOnTop && !loadAll ? { withUnread: true } : {}),
          ...(loadAll ? {} : { perStage: PER_STAGE, limits: stageLimits }),
        },
      }),

    // Realtime drives instant updates; polling is only a slow safety net so
    // weak connections aren't hammered every 8 seconds.
    staleTime: 15_000,
    gcTime: 24 * 60 * 60 * 1000,
    refetchOnWindowFocus: false,
    placeholderData: (prev: any) => prev,
  });

  const countsQ = useQuery({
    queryKey: ["pipeline-board", "counts", deptFilter, agentFilter],
    queryFn: () =>
      listCounts({
        data: {
          ...(deptFilter === "all" ? {} : { departmentId: deptFilter }),
          ...(agentFilter === "all" ? {} : { ownerAgentId: agentFilter }),
        },
      }),
    staleTime: 15_000,
    refetchOnWindowFocus: false,
    placeholderData: (prev: any) => prev,
  });
  const stageCounts: Record<string, number> = countsQ.data?.counts ?? {};

  useEffect(() => {
    // Also re-pick when the selected pipeline no longer exists (deleted in settings).
    if (pipesQ.data && pipesQ.data.length > 0 && (!pipelineId || !pipesQ.data.some((p: any) => p.id === pipelineId))) {
      const def = pipesQ.data.find((p: any) => p.is_default) ?? pipesQ.data[0];
      setPipelineId(def.id);
    }
  }, [pipesQ.data, pipelineId]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    // Coalesce bursts (a message insert usually comes with a session update)
    // but keep the delay tiny so the board feels instant.
    const refresh = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        qc.refetchQueries({ queryKey: ["pipeline-board"], type: "active" });
      }, 250);
    };

    const ch = supabase
      .channel("pipeline-live")
      .on("postgres_changes", { event: "*", schema: "public", table: "opp_opportunities" }, refresh)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "msg_messages" }, refresh)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "msg_messages" }, refresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "msg_sessions" }, refresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "crm_opportunity_sessions" }, refresh)
      .subscribe();
    return () => {
      if (timer) clearTimeout(timer);
      supabase.removeChannel(ch);
    };
  }, [qc]);


  const moveMut = useMutation({
    mutationFn: (v: { id: string; stageId: string }) =>
      move({ data: { opportunityId: v.id, stageId: v.stageId } }),
    // Move the card at once; the save follows in the background and is undone if it fails.
    onMutate: async (v) => {
      rememberMoved(v.id);
      await qc.cancelQueries({ queryKey: ["pipeline-board"] });
      const previous = qc.getQueriesData({ queryKey: ["pipeline-board"] });
      qc.setQueriesData({ queryKey: ["pipeline-board"] }, (data: any) =>
        Array.isArray(data)
          ? data.map((o: any) => (o.id === v.id ? { ...o, stage_id: v.stageId, stage_entered_at: new Date().toISOString() } : o))
          : data,
      );
      return { previous };
    },
    onError: (e: Error, _v, context) => {
      for (const [key, data] of context?.previous ?? []) qc.setQueryData(key, data);
      toast.error(e.message);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["pipeline-board"] }),
  });

  // The follow-up counter on a card: each press adds one (the number shows at once; a wrong press can be undone from the message).
  const followFn = useServerFn(addTicketFollowup);
  const unfollowFn = useServerFn(undoTicketFollowup);
  const setFollowupCount = useCallback(
    (id: string, update: (count: number) => number) =>
      qc.setQueriesData({ queryKey: ["pipeline-board"] }, (data: any) =>
        Array.isArray(data) ? data.map((o: any) => (o.id === id ? { ...o, followup_count: update(Number(o.followup_count ?? 0)) } : o)) : data,
      ),
    [qc],
  );
  const followupMut = useMutation({
    mutationFn: (id: string) => followFn({ data: { opportunityId: id } }),
    onMutate: (id) => setFollowupCount(id, (n) => n + 1),
    onSuccess: ({ count }, id) => {
      setFollowupCount(id, () => count);
      toast.success(`تسجيل متابعة رقم ${count}`, {
        duration: 6000,
        action: {
          label: "تراجع",
          onClick: () => {
            setFollowupCount(id, (n) => Math.max(0, n - 1));
            unfollowFn({ data: { opportunityId: id } })
              .then((r) => setFollowupCount(id, () => r.count))
              .catch((e: Error) => { toast.error(e.message); qc.invalidateQueries({ queryKey: ["pipeline-board"] }); });
          },
        },
      });
    },
    onError: (e: Error, id) => {
      setFollowupCount(id, (n) => Math.max(0, n - 1));
      toast.error(e.message);
    },
  });
  const handleFollowup = useCallback((id: string) => followupMut.mutate(id), [followupMut.mutate]);

  // Dragging a card onto another card puts it there: inside the column it reorders, from another column it moves it too.
  const reorderFn = useServerFn(reorderBoardColumn);
  const reorderMut = useMutation({
    mutationFn: async (v: { id: string; stageId: string; fromStageId: string | null; orderedIds: string[] }) => {
      const moved = v.fromStageId !== v.stageId;
      if (moved) await move({ data: { opportunityId: v.id, stageId: v.stageId } });
      try {
        await reorderFn({ data: { stageId: v.stageId, orderedIds: v.orderedIds } });
        return { moved, orderFailed: null as string | null };
      } catch (e) {
        // The ticket has already changed stage: only its place inside the stage failed (e.g. the ordering SQL was never run).
        // That must not undo the move.
        if (moved) return { moved, orderFailed: (e as Error).message };
        throw e;
      }
    },
    onMutate: async (v) => {
      rememberMoved(v.id);
      await qc.cancelQueries({ queryKey: ["pipeline-board"] });
      const previous = qc.getQueriesData({ queryKey: ["pipeline-board"] });
      qc.setQueriesData({ queryKey: ["pipeline-board"] }, (data: any) => {
        if (!Array.isArray(data)) return data;
        const placed = new Set(v.orderedIds);
        const byId = new Map(data.map((o: any) => [o.id, o]));
        const column = v.orderedIds.map((id) => byId.get(id)).filter(Boolean).map((o: any) => ({ ...o, stage_id: v.stageId }));
        return [...data.filter((o: any) => !placed.has(o.id)), ...column];
      });
      return { previous };
    },
    onError: (e: Error, _v, context) => {
      for (const [key, data] of context?.previous ?? []) qc.setQueryData(key, data);
      toast.error(e.message);
    },
    // From now on the board shows the agent's own order, unless only the order could not be saved: then the ticket simply moved.
    onSuccess: (r) => {
      if (r.orderFailed) toast.message(`انتقلت التذكرة، لكن مكانها بين التذاكر ما انحفظ: ${r.orderFailed}`);
      else changeSort("manual");
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["pipeline-board"] }),
  });
  const handleReorder = useCallback(
    (draggedId: string, stageId: string, orderedIds: string[]) =>
      reorderMut.mutate({ id: draggedId, stageId, orderedIds, fromStageId: (boardQ.data ?? []).find((o: any) => o.id === draggedId)?.stage_id ?? null }),
    [reorderMut.mutate, boardQ.data],
  );

  const saveStage = useServerFn(upsertStage);
  const renameStageMut = useMutation({
    mutationFn: (v: { stage: any; name: string }) =>
      saveStage({
        data: {
          id: v.stage.id,
          pipelineId: v.stage.pipeline_id,
          name: v.name,
          color: v.stage.color,
          probability: v.stage.probability,
          isWon: v.stage.is_won,
          isLost: v.stage.is_lost,
        },
      }),
    // Show the new name at once; the save follows in the background and is undone if it fails.
    onMutate: async (v) => {
      await qc.cancelQueries({ queryKey: ["pipeline-page-meta"] });
      const previous = qc.getQueryData(["pipeline-page-meta"]);
      qc.setQueryData(["pipeline-page-meta"], (data: any) =>
        !data?.pipelines
          ? data
          : {
              ...data,
              pipelines: data.pipelines.map((pipe: any) =>
                pipe.id !== v.stage.pipeline_id
                  ? pipe
                  : {
                      ...pipe,
                      stages: (pipe.stages ?? []).map((s: any) =>
                        s.id === v.stage.id ? { ...s, name: v.name } : s,
                      ),
                    },
              ),
            },
      );
      return { previous };
    },
    onSuccess: () => {
      toast.success("تم تحديث اسم المرحلة");
    },
    onError: (e: Error, _v, context) => {
      if (context?.previous !== undefined) qc.setQueryData(["pipeline-page-meta"], context.previous);
      toast.error(e.message);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["pipeline-page-meta"] }),
  });

  const saveStageOrder = useServerFn(reorderStages);
  const stageOrderMut = useMutation({
    mutationFn: (v: { pipelineId: string; stages: any[] }) =>
      saveStageOrder({ data: { pipelineId: v.pipelineId, orderedIds: v.stages.map((s) => s.id) } }),
    // The column lands at once; it goes back if the save fails.
    onMutate: async (v) => {
      await qc.cancelQueries({ queryKey: ["pipeline-page-meta"] });
      const previous = qc.getQueryData(["pipeline-page-meta"]);
      qc.setQueryData(["pipeline-page-meta"], (data: any) =>
        !data?.pipelines
          ? data
          : { ...data, pipelines: data.pipelines.map((pipe: any) => (pipe.id === v.pipelineId ? { ...pipe, stages: v.stages } : pipe)) },
      );
      return { previous };
    },
    onSuccess: () => toast.success("تم حفظ ترتيب المراحل"),
    onError: (e: Error, _v, context) => {
      if (context?.previous !== undefined) qc.setQueryData(["pipeline-page-meta"], context.previous);
      toast.error(e.message);
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["pipeline-page-meta"] });
      void qc.invalidateQueries({ queryKey: ["pipelines"] });
    },
  });
  const dropStage = async (draggedId: string, targetId: string, after: boolean) => {
    if (!currentPipe) return;
    const ids = placeInColumn(stages.map((s) => s.id as string), draggedId, targetId, after);
    if (!ids) return;
    const next = ids.map((id) => stages.find((s) => s.id === id));
    const problem = stageOrderProblem(stages, next);
    if (problem) return void toast.error(problem);
    const effect = stageOrderEffect(stages, next);
    if (effect && !(await askConfirm({ title: "تغيير ترتيب المراحل؟", description: effect, confirmLabel: "غيّر الترتيب" }))) return;
    stageOrderMut.mutate({ pipelineId: currentPipe.id, stages: next });
  };

  const saveQuality = useServerFn(setStageQualityLevel);
  const qualityMut = useMutation({
    mutationFn: (v: { stage: any; level: QualityLevel | null }) =>
      saveQuality({ data: { stageId: v.stage.id, qualityLevel: v.level } }),
    onSuccess: (_result, v) => {
      // A level sits on one stage per pipeline, so placing it moves it off the previous stage.
      qc.setQueryData(["pipeline-page-meta"], (previous: any) =>
        !previous?.pipelines
          ? previous
          : {
              ...previous,
              pipelines: previous.pipelines.map((pipe: any) =>
                pipe.id !== v.stage.pipeline_id
                  ? pipe
                  : {
                      ...pipe,
                      stages: (pipe.stages ?? []).map((s: any) =>
                        s.id === v.stage.id
                          ? { ...s, quality_level: v.level }
                          : v.level && s.quality_level === v.level
                            ? { ...s, quality_level: null }
                            : s,
                      ),
                    },
              ),
            },
      );
      toast.success(v.level ? `تم تقييم المرحلة: ${QUALITY_LEVELS[v.level].label}` : "تمت إزالة التقييم");
      void qc.invalidateQueries({ queryKey: ["pipeline-page-meta"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const [newStageOpen, setNewStageOpen] = useState(false);
  const [conflictsOpen, setConflictsOpen] = useState(false);
  const [adminOpen, setAdminOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [newStageName, setNewStageName] = useState("");
  const addStageMut = useMutation({
    mutationFn: (v: { name: string }) =>
      saveStage({
        data: {
          pipelineId: pipelineId!,
          name: v.name,
          color: "#94a3b8",
          probability: 0,
          isWon: false,
          isLost: false,
        },
      }),
    onSuccess: (result, variables) => {
      // Update the visible board immediately; the refetch below remains the source of truth.
      qc.setQueryData(["pipeline-page-meta"], (previous: any) => {
        if (!previous?.pipelines || !pipelineId) return previous;
        return {
          ...previous,
          pipelines: previous.pipelines.map((pipe: any) =>
            pipe.id !== pipelineId
              ? pipe
              : {
                  ...pipe,
                  stages: [
                    ...(pipe.stages ?? []),
                    {
                      id: result?.id ?? crypto.randomUUID(),
                      pipeline_id: pipelineId,
                      name: variables.name,
                      color: "#94a3b8",
                      ord: ((pipe.stages ?? []).length) + 1,
                      probability: 0,
                      is_won: false,
                      is_lost: false,
                    },
                  ],
                },
          ),
        };
      });
      toast.success("تمت إضافة المرحلة");
      setNewStageOpen(false);
      setNewStageName("");
      void qc.invalidateQueries({ queryKey: ["pipeline-page-meta"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });


  const assignMut = useMutation({
    mutationFn: async (v: { opportunityId: string; userId: string }) =>
      doQuickAssign({ data: { opportunityId: v.opportunityId, toUserId: v.userId } }),
    onSuccess: () => {
      toast.success("تم الإسناد");
      qc.invalidateQueries({ queryKey: ["pipeline-board"] });
    },
    onError: (e: any) => toast.error(e?.message ?? "فشل الإسناد"),
  });

  const handleAssign = useCallback(
    (opportunityId: string, userId: string) => assignMut.mutate({ opportunityId, userId }),
    [assignMut.mutate]
  );

  const handleMove = useCallback(
    (opportunityId: string, stageId: string) => moveMut.mutate({ id: opportunityId, stageId }),
    [moveMut.mutate]
  );

  const currentPipe = useMemo(
    () => pipesQ.data?.find((p: any) => p.id === pipelineId) ?? null,
    [pipesQ.data, pipelineId]
  );
  const stages: any[] = currentPipe?.stages ?? [];
  const permsQ = useMyPermissions();
  const canManageStages =
    (permsQ.data ?? []).includes("crm.pipelines.manage") || (permsQ.data ?? []).includes("org.manage");

  const canRedistribute = (permsQ.data ?? []).includes("crm.leads.assign");
  // The first working stage (not won/lost) of the pipeline on screen: where imported tickets land.
  const firstOpenStage = stages.find((st: any) => !st.is_won && !st.is_lost);
  const canAssignTickets = ["crm.leads.assign", "opportunities.assign", "org.manage", "crm.pipelines.manage"].some((p) => (permsQ.data ?? []).includes(p));
  const conflictsQ = useAgentConflicts(canAssignTickets);
  const conflictCount = conflictsQ.data?.conflicts?.length ?? 0;
  const canAddTicket = ["crm.opportunities.create", "crm.opportunities.update", "opportunities.manage", "org.manage"].some((p) => (permsQ.data ?? []).includes(p));
  const canEditTicket = ["crm.opportunities.update", "opportunities.manage", "org.manage"].some((p) => (permsQ.data ?? []).includes(p));
  const [editOpp, setEditOpp] = useState<{ id: string; name: string } | null>(null);
  const createTicket = useServerFn(createOpportunityInStage);
  const labelsFn = useServerFn(listOppLabels);
  const createLabelFn = useServerFn(createOppLabel);
  const labelsQ = useQuery({ queryKey: ["opp-labels"], queryFn: () => labelsFn(), staleTime: 60_000 });
  const createLabelMut = useMutation({
    mutationFn: (input: { name: string; color: string }) => createLabelFn({ data: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["opp-labels"] }),
    onError: (e: Error) => toast.error(e.message),
  });
  const [addStage, setAddStage] = useState<any | null>(null);
  const EMPTY_TICKET = { name: "", phone: "", value: "", notes: "", labelIds: [] as string[] };
  const [addForm, setAddForm] = useState(EMPTY_TICKET);
  const [addCurrency, setAddCurrency] = useState("");
  const currencyNow = addCurrency || (metaQ.data?.defaultCurrency ?? "USD");
  const addAmount = parseAmount(addForm.value);
  const [phoneCountry, setPhoneCountry] = usePhoneCountry();
  const addPhone = addForm.phone.trim() ? readPhone(addForm.phone, phoneCountry) : null;
  const addReady = !!addForm.name.trim() && (!addPhone || addPhone.ok) && addAmount !== null;
  const addTicketMut = useMutation({
    mutationFn: () =>
      createTicket({
        data: {
          stageId: addStage.id,
          name: addForm.name,
          ...(addPhone?.ok ? { phone: addPhone.digits } : {}),
          ...(addAmount ? { value: addAmount, currency: currencyNow } : {}),
          ...(addForm.notes.trim() ? { notes: addForm.notes } : {}),
          ...(addForm.labelIds.length ? { labelIds: addForm.labelIds } : {}),
        },
      }),
    onSuccess: () => {
      toast.success(`أُضيفت التذكرة إلى «${addStage?.name}»`);
      setAddStage(null);
      setAddForm(EMPTY_TICKET);
      setAddCurrency("");
      qc.invalidateQueries({ queryKey: ["pipeline-board"] });
    },
    onError: (e: any) => toast.error(e?.message ?? "تعذرت إضافة التذكرة"),
  });
  // The abandoned stage: the lost stage, or one named «مهمل». The button lives only there.
  // Step 1 only reads the plan; the manager then decides in the dialog whether the agents also send a message.
  const [redistributePlan, setRedistributePlan] = useState<{ stage: any; plan: any } | null>(null);
  const redistributeMut = useMutation({
    mutationFn: async (stage: any) => ({ stage, plan: await doRedistribute({ data: { stageId: stage.id, dryRun: true } }) }),
    onSuccess: ({ stage, plan }) => {
      if (plan.willMove === 0) {
        toast.error(plan.tickets === 0 ? `لا توجد تذاكر في مرحلة «${plan.stageName}»` : "لا يوجد مندوبون متاحون لاستلام هذه التذاكر");
        return;
      }
      setRedistributePlan({ stage, plan });
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const redistributeApplyMut = useMutation({
    mutationFn: (message: RedistributeMessage | null) => doRedistribute({ data: { stageId: redistributePlan!.stage.id, dryRun: false, ...(message ? { message } : {}) } }),
    onSuccess: (r) => {
      if (r.dryRun) return;
      setRedistributePlan(null);
      const queued = "queued" in r ? r.queued : 0;
      toast.success(`أُعيد توزيع ${r.moved} تذكرة إلى «${r.firstStageName}»${queued ? ` · ${queued} رسالة بانتظار الإرسال داخل ساعات العمل` : ""}`);
      qc.invalidateQueries({ queryKey: ["pipeline-board"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const filtered = useMemo(() => {
    // Defense-in-depth: the loader returns one row per opportunity,
    // but never let a duplicated id reach React keys again.
    const seen = new Set<string>();
    return (boardQ.data ?? []).filter((o: any) => {
      if (!o?.id || seen.has(o.id)) return false;
      seen.add(o.id);
      if (channelFilter !== "all" && (o.channel ?? "").toLowerCase() !== channelFilter) return false;
      if (unreadOnly && !isUnreadTicket(o)) return false;
      if (!inDateRange(o.opened_at, dateRange, dateFrom, dateTo)) return false;
      if (search.trim()) {
        const ok = matchesSearch(search, [
          o.contact_name,
          o.title,
          o.notes_text,
          (o.labels ?? []).map((l: any) => l.name).join(" "),
          o.contact_phone,
          o.source,
          o.owner_name,
          o.account_name,
          o.account_label,
          o.last_message,
        ]);
        if (!ok) return false;
      }
      return true;
    });
  }, [boardQ.data, channelFilter, unreadOnly, search, dateRange, dateFrom, dateTo]);


  const byStage = useMemo(() => {
    const map = new Map<string, any[]>();
    filtered.forEach((o: any) => {
      if (!o.stage_id) return;
      const arr = map.get(o.stage_id) ?? [];
      arr.push(o);
      map.set(o.stage_id, arr);
    });
    // The latest moves first: also right after a move, before the board has been read again.
    if (sort === "stage_entered") for (const [stageId, arr] of map) map.set(stageId, sortByStageEntered(arr));
    if (isContactSort(sort)) for (const [stageId, arr] of map) map.set(stageId, sortByContact(arr, sort));
    // A hand-made order, or «last moved first», is the person's own choice: floating the tickets with new messages to the top would put a
    // ticket back where it was the moment it is dropped between two others.
    if (unreadOnTop) for (const [stageId, arr] of map) map.set(stageId, floatUnreadFirst(arr));
    return map;
  }, [filtered, unreadOnTop, sort]);

  const [dragOver, setDragOver] = useState<string | null>(null);
  // Dragging a card near a column's top or bottom (or the board's sides) scrolls it.
  useEffect(() => startDragAutoscroll(), []);

  // Opening a ticket removes the board from the page; coming back must put the user where they were (which stage, how far down
  // each column), not at the first stage's newest tickets. The positions are remembered as the user scrolls and put back when the
  // board returns. The columns may still be filling in or re-sorting, so the position is re-applied for about two seconds, until
  // the user touches the board.
  const restoring = useRef(false);
  const rememberScroll = (e: UIEvent<HTMLElement>) => {
    if (restoring.current) return;
    const el = e.target as HTMLElement;
    const memo = (boardScroll ??= { left: 0, cols: {} });
    if (el.hasAttribute("data-kanban-board")) memo.left = el.scrollLeft;
    else if (el.dataset?.stageId) memo.cols[el.dataset.stageId] = el.scrollTop;
  };
  const boardShown = !isDetailRoute && stages.length > 0;
  useLayoutEffect(() => {
    const memo = boardScroll;
    if (!boardShown || !memo) return;
    const board = document.querySelector<HTMLElement>("[data-kanban-board]");
    if (!board) return;
    restoring.current = true;
    let frames = 0;
    let raf = 0;
    const finish = () => {
      restoring.current = false;
      cancelAnimationFrame(raf);
      for (const type of ["wheel", "touchstart", "pointerdown", "keydown"]) board.removeEventListener(type, finish);
    };
    for (const type of ["wheel", "touchstart", "pointerdown", "keydown"]) board.addEventListener(type, finish, { passive: true });
    const apply = () => {
      if (Math.abs(board.scrollLeft - memo.left) > 1) board.scrollLeft = memo.left;
      for (const [id, top] of Object.entries(memo.cols)) {
        const list = board.querySelector<HTMLElement>(`[data-stage-id="${id}"]`);
        if (list && Math.abs(list.scrollTop - top) > 1) list.scrollTop = top;
      }
      if (++frames < 120) raf = requestAnimationFrame(apply);
      else finish();
    };
    apply();
    return finish;
  }, [boardShown]);

  // Each column shows its share of ALL the tickets in this pipeline (not the stage's win probability).
  // Counts come from the whole stage when no filter is on, otherwise from what is shown.
  const countsExact = !searching && !dateActive && channelFilter === "all" && !unreadOnly;
  const stageTotal = (id: string) => (countsExact ? stageCounts[id] ?? byStage.get(id)?.length ?? 0 : byStage.get(id)?.length ?? 0);
  const grandTotal = stages.reduce((sum: number, st: any) => sum + stageTotal(st.id), 0);

  // The platform super admin oversees the organization and is not offered as an agent.
  const members = (membersQ.data ?? []).filter((m: any) => !m.is_platform_admin);
  // Filter choices limited to what this user can see (null = everything).
  const allowedMemberIds: string[] | null = metaQ.data?.filterMemberIds ?? null;
  const allowedDepartmentIds: string[] | null = metaQ.data?.filterDepartmentIds ?? null;
  const filterMembers = allowedMemberIds ? members.filter((m: any) => allowedMemberIds.includes(m.user_id)) : members;
  const filterDepartments = (deptsQ.data ?? []).filter(
    (d: any) => !allowedDepartmentIds || allowedDepartmentIds.includes(d.id),
  );

  // While a ticket is open the board is NOT removed: it stays in the page, invisible and in place, so every scroll position inside
  // it (the board sideways, each column) is kept by the browser itself and nothing has to be put back when the user returns.
  return (
    <div className="relative">
      {isDetailRoute && <Outlet />}
    <div
      className={cn("h-[calc(100dvh-4rem)] sm:h-[calc(100vh-4rem)] flex flex-col p-2 sm:p-3 gap-2 overflow-hidden", isDetailRoute && "invisible absolute inset-x-0 top-0 pointer-events-none")}
      aria-hidden={isDetailRoute}
      dir="rtl"
    >
      <div className="flex items-center justify-between gap-2 sm:gap-3 sm:flex-wrap shrink-0">
        <div className="hidden sm:block">
          <h1 className="text-lg sm:text-xl font-bold flex items-center gap-2">
            <KanbanSquare className="h-5 w-5" /> المراحل
            <Badge variant="secondary" className="tabular-nums" title="عدد كل التذاكر في هذا القمع">{grandTotal} تذكرة</Badge>
          </h1>
          <p className="hidden xl:block text-xs text-muted-foreground">اسحب الفرصة بين المراحل أو استخدم زر الإسناد السريع.</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto">
          <Select value={pipelineId ?? ""} onValueChange={setPipelineId}>
            <SelectTrigger data-tour="pipeline-select" className="flex-1 sm:flex-none sm:w-40 h-8 text-xs"><SelectValue placeholder="اختر قمعاً" /></SelectTrigger>
            <SelectContent>
              {(pipesQ.data ?? []).map((p: any) => (
                <SelectItem key={p.id} value={p.id}>{p.name} {p.is_default && "★"}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            type="button"
            variant={showOptions ? "default" : "outline"}
            size="sm"
            data-tour="pipeline-options"
            className="relative sm:hidden"
            aria-expanded={showOptions}
            onClick={() => setShowOptions((v) => !v)}
          >
            <SlidersHorizontal className="h-4 w-4 ml-1" /> خيارات
            {(agentFilter !== "all" || deptFilter !== "all" || channelFilter !== "all" || unreadOnly || search || dateActive) && (
              <span aria-label="فلتر مفعّل" className="absolute -top-1 -left-1 h-2.5 w-2.5 rounded-full bg-primary ring-2 ring-background" />
            )}
          </Button>
          <div className={cn("items-center gap-2 flex-wrap w-full sm:w-auto", showOptions ? "flex" : "hidden", "sm:contents")}>
            {canManageStages && pipelineId && (
              <Button data-tour="pipeline-new-stage" size="sm" onClick={() => setNewStageOpen(true)}>
                <Plus className="h-4 w-4 ml-1" /> مرحلة جديدة
              </Button>
            )}
            {canAddTicket && pipelineId && firstOpenStage && (
              <Button variant="outline" size="sm" onClick={() => setImportOpen(true)}>
                <FileSpreadsheet className="h-4 w-4 ml-1" /> استيراد من Excel
              </Button>
            )}
            {canAssignTickets && conflictCount > 0 && (
              <Button variant="outline" size="sm" className="border-amber-500/60 text-amber-700" onClick={() => setConflictsOpen(true)}>
                <AlertTriangle className="h-4 w-4 ml-1" /> عملاء عند أكثر من مندوب ({conflictCount})
              </Button>
            )}
            <Button data-tour="pipeline-trash" variant="outline" size="sm" asChild>
              <Link to="/pipeline/trash">🗄️ الأرشيف</Link>
            </Button>
            {/* The page behind this button needs the same permission as adding a stage; without it the button is not shown. */}
            {canManageStages && (
              <Button data-tour="pipeline-manage" variant="outline" size="sm" onClick={() => setAdminOpen(true)}>
                <Settings2 className="h-4 w-4 ml-1" /> إدارة
              </Button>
            )}
          </div>
        </div>
      </div>

      <PipelineAdminDialog open={adminOpen} onOpenChange={setAdminOpen} />
      <ImportTicketsDialog open={importOpen} onOpenChange={setImportOpen} stageId={firstOpenStage?.id ?? null} stageName={firstOpenStage?.name ?? ""} members={(metaQ.data?.members ?? []) as any[]} onDone={() => { qc.invalidateQueries({ queryKey: ["pipeline-board"] }); void boardQ.refetch(); }} />
      <ConflictsDialog open={conflictsOpen} onOpenChange={setConflictsOpen} />
      <Dialog open={newStageOpen} onOpenChange={setNewStageOpen}>
        <DialogContent dir="rtl">
          <DialogHeader><DialogTitle>مرحلة جديدة</DialogTitle></DialogHeader>
          <div className="space-y-2">
            <Label>اسم المرحلة</Label>
            <Input required aria-label="اسم المرحلة"
              value={newStageName}
              onChange={(e) => setNewStageName(e.target.value)}
              placeholder="مثال: بانتظار الدفع"
              autoFocus
              onKeyDown={(e) => {
                if (e.key === "Enter" && newStageName.trim()) addStageMut.mutate({ name: newStageName.trim() });
              }}
            />
          </div>
          <DialogFooter>
            <Button validate
              disabled={addStageMut.isPending}
              onClick={() => addStageMut.mutate({ name: newStageName.trim() })}
            >
              إضافة
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {redistributePlan && (
        <RedistributeDialog
          plan={redistributePlan.plan}
          pending={redistributeApplyMut.isPending}
          onCancel={() => setRedistributePlan(null)}
          onConfirm={(message) => redistributeApplyMut.mutate(message)}
        />
      )}

      {editOpp && (
        <TicketEditDialog
          oppId={editOpp.id}
          title={editOpp.name}
          defaultCurrency={metaQ.data?.defaultCurrency ?? "USD"}
          labels={labelsQ.data ?? []}
          creatingLabel={createLabelMut.isPending}
          onCreateLabel={async (input) => {
            try {
              return await createLabelMut.mutateAsync(input);
            } catch {
              return undefined;
            }
          }}
          onClose={() => setEditOpp(null)}
        />
      )}

      <Dialog open={!!addStage} onOpenChange={(o) => { if (!o) setAddStage(null); }}>
        <DialogContent dir="rtl" className="max-w-lg">
          <DialogHeader><DialogTitle>تذكرة جديدة في «{addStage?.name}»</DialogTitle></DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(e) => { e.preventDefault(); if (addReady && !addTicketMut.isPending) addTicketMut.mutate(); }}
          >
            <Input aria-label="اسم العميل" placeholder="اسم العميل" autoFocus value={addForm.name} onChange={(e) => setAddForm((f) => ({ ...f, name: e.target.value }))} />
            <SmartPhoneInput optional value={addForm.phone} onChange={(phone) => setAddForm((f) => ({ ...f, phone }))} country={phoneCountry} onCountry={setPhoneCountry} />
            <TicketValueField currency={currencyNow} onCurrency={setAddCurrency} amount={addForm.value} onAmount={(value) => setAddForm((f) => ({ ...f, value }))} invalid={addAmount === null} />
            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground">الليبلز</Label>
              <LabelPicker
                labels={labelsQ.data ?? []}
                value={addForm.labelIds}
                onChange={(labelIds) => setAddForm((f) => ({ ...f, labelIds }))}
                creating={createLabelMut.isPending}
                onCreate={async (input) => {
                  try {
                    return await createLabelMut.mutateAsync(input);
                  } catch {
                    return undefined;
                  }
                }}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ticket-notes" className="text-xs text-muted-foreground">ملاحظات</Label>
              <Textarea id="ticket-notes" aria-label="ملاحظات" rows={8} className="min-h-40 resize-y" placeholder="اكتب أي تفاصيل عن العميل أو المحادثة..." value={addForm.notes} onChange={(e) => setAddForm((f) => ({ ...f, notes: e.target.value }))} />
            </div>
            <Button type="submit" className="w-full" disabled={!addReady || addTicketMut.isPending}>
              {addTicketMut.isPending ? "جارٍ الإضافة..." : "إضافة"}
            </Button>
          </form>
        </DialogContent>
      </Dialog>

      {/* Filters bar */}
      <div data-tour="pipeline-filters" className={cn("items-center gap-1.5 flex-wrap bg-muted/30 p-1.5 rounded-lg shrink-0", showOptions ? "flex" : "hidden sm:flex")}>
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          data-tour="pipeline-search"
          placeholder="ابحث بالاسم أو المصدر..."
          className="w-44 h-8 text-xs"
        />
        {/* A member who sees only their own opportunities has nothing to filter by agent or department. */}
        {metaQ.data?.visibility !== "own" && (
          <Select value={agentFilter} onValueChange={setAgentFilter}>
            <SelectTrigger data-tour="pipeline-agent" className="w-32 h-8 text-xs"><SelectValue placeholder="المندوب" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">كل المناديب</SelectItem>
              {filterMembers.map((m: any) => (
                <SelectItem key={m.id} value={m.user_id}>{m.profile_name ?? m.display_name ?? "—"}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {metaQ.data?.visibility !== "own" && (
          <Select value={deptFilter} onValueChange={setDeptFilter}>
            <SelectTrigger data-tour="pipeline-dept" className="w-32 h-8 text-xs"><SelectValue placeholder="القسم" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">كل الأقسام</SelectItem>
              {filterDepartments.map((d: any) => (
                <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Select value={channelFilter} onValueChange={setChannelFilter}>
          <SelectTrigger data-tour="pipeline-channel" className="w-32 h-8 text-xs"><SelectValue placeholder="القناة" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">كل القنوات</SelectItem>
            <SelectItem value="whatsapp">واتساب</SelectItem>
            <SelectItem value="meta_ads">Meta Ads</SelectItem>
          </SelectContent>
        </Select>
        <Button
          data-tour="pipeline-unread"
          variant={unreadOnly ? "default" : "outline"}
          size="sm"
          onClick={() => setUnreadOnly((v) => !v)}
          className="h-8 text-xs"
        >
          <MessageCircle className="h-4 w-4 ml-1" /> غير مقروء فقط
        </Button>
        <Select value={dateRange} onValueChange={(v) => setDateRange(v as DatePreset)}>
          <SelectTrigger className="w-32 h-8 text-xs" data-tour="pipeline-date" aria-label="تاريخ فتح التذكرة"><SelectValue /></SelectTrigger>
          <SelectContent>
            {(Object.keys(DATE_PRESET_LABELS) as DatePreset[]).map((key) => (
              <SelectItem key={key} value={key}>{DATE_PRESET_LABELS[key]}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        {dateRange === "custom" && (
          <>
            <DatePicker value={dateFrom} max={dateTo || undefined} onChange={setDateFrom} clearable placeholder="من تاريخ" className="w-40 h-8 text-xs" aria-label="من تاريخ" />
            <DatePicker value={dateTo} min={dateFrom || undefined} onChange={setDateTo} clearable placeholder="إلى تاريخ" className="w-40 h-8 text-xs" aria-label="إلى تاريخ" />
          </>
        )}
        <Select value={sort} onValueChange={(v) => { if (isBoardSort(v)) changeSort(v); }}>
          <SelectTrigger className="w-44 h-8 text-xs" data-tour="pipeline-sort" aria-label="ترتيب التذاكر">
            <span className="ml-1 text-muted-foreground">الترتيب:</span>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {BOARD_SORTS.map((key) => (
              <SelectItem key={key} value={key}>{BOARD_SORT_LABELS[key]}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          variant={unreadOnTop ? "default" : "outline"}
          size="sm"
          onClick={toggleUnreadFirst}
          className="h-8 text-xs"
          title={sort !== "newest" ? "يعمل فقط مع «الأحدث أولاً»: مع الترتيب الذي اخترته تبقى التذاكر بترتيبها كما هو" : "التذكرة اللي تصلها رسالة جديدة تصعد فوراً لأول العمود"}
          data-tour="pipeline-unread-first"
          aria-pressed={unreadOnTop}
        >
          الرسائل الجديدة أولاً
        </Button>
        {(agentFilter !== "all" || deptFilter !== "all" || channelFilter !== "all" || unreadOnly || search || dateActive) && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => { setAgentFilter("all"); setDeptFilter("all"); setChannelFilter("all"); setUnreadOnly(false); setSearch(""); setDateRange("all"); setDateFrom(""); setDateTo(""); }}
          >
            مسح الفلاتر
          </Button>
        )}
      </div>

      {metaQ.isError || boardQ.isError ? (
        <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-6 text-center space-y-3">
          <p>تعذر تحميل المراحل. حاول مجددًا، وإذا استمر الخطأ تواصل مع الإدارة.</p>
          <Button variant="outline" onClick={() => { void metaQ.refetch(); void boardQ.refetch(); }}>إعادة المحاولة</Button>
        </div>
      ) : stages.length === 0 ? (
        pipesQ.isLoading || boardQ.isLoading ? (
          <div className="grid grid-flow-col auto-cols-[300px] gap-4 overflow-x-auto pb-2 flex-1 min-h-0">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="rounded-xl border bg-muted/30 p-3 space-y-3">
                <div className="h-6 w-32 rounded bg-muted animate-pulse" />
                <div className="h-24 rounded-lg bg-muted animate-pulse" />
                <div className="h-24 rounded-lg bg-muted animate-pulse" />
              </div>
            ))}
          </div>
        ) : (
          <div className="text-center text-muted-foreground py-16">
            لا توجد مراحل. {canManageStages ? <button type="button" className="text-primary underline" onClick={() => setAdminOpen(true)}>أنشئ مراحل</button> : "اطلب من مدير المؤسسة إنشاء المراحل"}.
          </div>
        )
      ) : (
        <div data-kanban-board data-tour="pipeline-board" onScrollCapture={rememberScroll} className="grid grid-flow-col auto-cols-[86vw] sm:auto-cols-[300px] gap-2 sm:gap-4 overflow-x-auto pb-2 flex-1 min-h-0">
          {stages.map((s: any) => (
            <KanbanColumn
              key={s.id}
              stage={s}
              items={byStage.get(s.id) ?? []}
              total={!searching && !dateActive && channelFilter === "all" && !unreadOnly ? stageCounts[s.id] : undefined}
              grandTotal={grandTotal}
              stageSums={countsQ.data?.sums?.[s.id]}
              currency={metaQ.data?.defaultCurrency ?? "USD"}
              onLoadMore={() => loadMore(s.id)}
              loading={boardQ.isLoading && !boardQ.data}
              members={members}
              canManageStages={canManageStages}
              onStageDrop={metaQ.data?.canOrderStages && stages.length > 1 ? (targetId, after) => void dropStage(s.id, targetId, after) : undefined}
              stageDropBusy={stageOrderMut.isPending}
              onAdd={canAddTicket ? () => setAddStage(s) : undefined}
              isDragOver={dragOver === s.id}
              onDragOver={() => setDragOver(s.id)}
              onDragLeave={() => setDragOver(null)}
              onDropOpp={(id) => { setDragOver(null); moveMut.mutate({ id, stageId: s.id }); }}
              onRename={(name) => renameStageMut.mutate({ stage: s, name })}
              onQualityChange={(level) => qualityMut.mutate({ stage: s, level })}
              onAssign={handleAssign}
              onReorder={canEditTicket ? handleReorder : undefined}
              onFollowup={canEditTicket ? handleFollowup : undefined}
              onEdit={canEditTicket ? (o: any) => setEditOpp({ id: o.id, name: o.contact_name ?? "" }) : undefined}
              onRedistribute={canRedistribute && (s.is_lost || /مهمل/.test(s.name ?? "")) ? () => redistributeMut.mutate(s) : undefined}
              redistributing={redistributeMut.isPending}
              stages={stages}
              onMove={handleMove}
            />
          ))}
        </div>
      )}
    </div>
    </div>
  );
}

const PER_STAGE = 10;
const MORE_STEP = 20;

/* One kanban column. Cards are paged so a column holding hundreds of
 * opportunities never renders hundreds of DOM nodes at once — that was the
 * main source of scroll/drag lag on the board. */
function KanbanColumn({
  stage,
  items,
  total,
  grandTotal,
  stageSums,
  currency,
  onLoadMore,
  loading,
  members,
  canManageStages,
  onStageDrop,
  stageDropBusy,
  onAdd,
  isDragOver,
  onDragOver,
  onDragLeave,
  onDropOpp,
  onRename,
  onQualityChange,
  onAssign,
  onEdit,
  onReorder,
  onFollowup,
  onRedistribute,
  redistributing,
  stages,
  onMove,
}: {
  stage: any;
  items: any[];
  /** All tickets the stage holds (items may be only the newest ones); unset when a filter is active. */
  total?: number;
  /** All tickets in the pipeline, for the column's share. */
  grandTotal: number;
  /** The stage's money per currency over all its tickets (from the server). */
  stageSums?: Record<string, number>;
  currency: string;
  onLoadMore: () => void;
  loading: boolean;
  members: any[];
  stages: any[];
  onMove: (oppId: string, stageId: string) => void;
  canManageStages: boolean;
  /** The column was dropped before or after another stage; unset for whoever may not order the stages. */
  onStageDrop?: (targetId: string, after: boolean) => void;
  stageDropBusy?: boolean;
  onAdd?: () => void;
  isDragOver: boolean;
  onDragOver: () => void;
  onDragLeave: () => void;
  onDropOpp: (id: string) => void;
  onRename: (name: string) => void;
  onQualityChange: (level: QualityLevel | null) => void;
  onAssign: (oppId: string, userId: string) => void;
  onEdit?: (opp: any) => void;
  /** Called with the column's new order (top to bottom) after a card was dropped on another card. */
  onReorder?: (draggedId: string, stageId: string, orderedIds: string[]) => void;
  /** One more follow-up on the ticket (the counter button). */
  onFollowup?: (oppId: string) => void;
  onRedistribute?: () => void;
  redistributing?: boolean;
}) {
  const all = total ?? items.length;
  const handleCardDrop = onReorder
    ? (draggedId: string, targetId: string, after: boolean) => {
        const ids = placeInColumn(items.map((o: any) => o.id as string), draggedId, targetId, after);
        if (ids) onReorder(draggedId, stage.id, ids);
      }
    : undefined;
  // Whole-stage money from the server when the count is exact; otherwise what is shown (a filter is on).
  const totalText = formatTotals(total !== undefined ? stageSums ?? {} : sumByCurrency(items, currency));

  return (
    <div
      data-stage-id={stage.id}
      data-stage-column={stage.id}
      data-stage-name={stage.name}
      className={cn(
        "bg-muted rounded-xl border border-border/80 shadow-sm p-3 flex flex-col min-h-0 transition-colors",
        isDragOver && "bg-primary/10 ring-2 ring-primary"
      )}
      onDragOver={(e) => { e.preventDefault(); onDragOver(); }}
      onDragLeave={onDragLeave}
      onDrop={(e) => {
        e.preventDefault();
        const id = e.dataTransfer.getData("text/opp-id");
        if (id) onDropOpp(id);
      }}
    >
      <div className="mb-2 flex shrink-0 flex-wrap items-center gap-2">
        <StageQualityBadge level={stage.quality_level} canEdit={canManageStages} onChange={onQualityChange} />
        {totalText && (
          <span className="text-[11px] font-semibold tabular-nums text-emerald-700" title="مجموع قيمة تذاكر هذه المرحلة">{totalText}</span>
        )}
      </div>
      <div data-tour="stage-header" className="flex items-center justify-between gap-2 mb-3 pb-2 border-b border-border shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          {onStageDrop && <StageDragHandle name={stage.name} disabled={stageDropBusy} onDrop={onStageDrop} />}
          <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: stage.color }} />
          <StageNameEditor stage={stage} canEdit={canManageStages} onRename={onRename} />
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <Badge variant="secondary">{all}</Badge>
          <span className="text-[10px] text-muted-foreground tabular-nums" title="نسبة تذاكر هذه المرحلة من كل التذاكر">{sharePercent(all, grandTotal)}</span>
          {onAdd && (
            <Button size="icon" variant="ghost" className="h-6 w-6" data-tour="stage-add" aria-label={`إضافة تذكرة في ${stage.name}`} title="إضافة تذكرة" onClick={onAdd}>
              <Plus className="h-4 w-4" />
            </Button>
          )}
        </div>
      </div>
      {onRedistribute && (
        <Button size="sm" variant="outline" className="mb-3 shrink-0" disabled={redistributing || items.length === 0} onClick={onRedistribute}>
          <Shuffle className="h-3.5 w-3.5 ml-1" /> {redistributing ? "جارٍ التجهيز..." : "إعادة توزيع العملاء"}
        </Button>
      )}
      <div data-column-list data-stage-id={stage.id} className="space-y-2 flex-1 overflow-y-auto pr-1 -mr-1">
        {loading && items.length === 0 ? (
          [0, 1, 2].map((i) => <div key={i} className="h-20 rounded-lg bg-background/60 animate-pulse" />)
        ) : (
          <>
            {items.map((o: any) => (
              <KanbanCard key={o.id} opp={o} members={members} stages={stages} onAssign={onAssign} onEdit={onEdit} onFollowup={onFollowup} onCardDrop={handleCardDrop} onMove={onMove} />
            ))}
            {all > items.length && (
              <Button variant="ghost" size="sm" className="w-full text-xs" onClick={onLoadMore}>
                عرض المزيد ({all - items.length})
              </Button>
            )}
            {items.length === 0 && (
              <div className="text-xs text-muted-foreground text-center py-6">لا يوجد</div>
            )}
          </>
        )}
      </div>
    </div>
  );
}


const KanbanCard = memo(function KanbanCard({
  opp,
  members,
  stages,
  onAssign,
  onEdit,
  onFollowup,
  onCardDrop,
  onMove,
}: {
  opp: any;
  members: any[];
  stages: any[];
  onAssign: (oppId: string, userId: string) => void;
  onEdit?: (opp: any) => void;
  onFollowup?: (oppId: string) => void;
  /** Dropping another card on this one: `after` says whether it went below the middle of this card. */
  onCardDrop?: (draggedId: string, targetId: string, after: boolean) => void;
  onMove: (oppId: string, stageId: string) => void;
}) {
  const qc = useQueryClient();
  const warmWs = useServerFn(getOpportunityWorkspace);
  const warmChat = useServerFn(getMergedChatForOpportunity);
  // Warm the ticket's workspace + chat while the pointer is still on the card,
  // so opening it renders from cache instead of waiting on the network.
  const prefetch = useCallback(() => {
    qc.prefetchQuery({
      queryKey: ["opp-workspace", opp.id],
      queryFn: () => warmWs({ data: { opportunityId: opp.id } }),
      staleTime: 60_000,
    });
    qc.prefetchQuery({
      queryKey: ["merged-chat", opp.id],
      queryFn: () => warmChat({ data: { opportunityId: opp.id } }),
      staleTime: 30_000,
    });
  }, [opp.id, qc, warmWs, warmChat]);

  const canDrag = useFinePointer();
  const touchDragRef = useTouchCardDrag(opp.id, opp.stage_id, onMove, onCardDrop);
  // A card dropped on this one by touch (see useTouchCardDrag) is placed through this card's own column.
  const dropHere = useRef(onCardDrop);
  dropHere.current = onCardDrop;
  const onMoveRef = useRef(onMove);
  onMoveRef.current = onMove;
  useEffect(() => {
    const el = touchDragRef.current;
    if (!el) return;
    const handler = (e: Event) => {
      const d = (e as CustomEvent<{ draggedId: string; after: boolean }>).detail;
      if (dropHere.current) dropHere.current(d.draggedId, opp.id, !!d.after);
      else if (opp.stage_id) onMoveRef.current(d.draggedId, opp.stage_id); // no ordering here: at least move it into this stage
    };
    el.addEventListener("nova-card-drop", handler);
    return () => el.removeEventListener("nova-card-drop", handler);
  }, [opp.id, touchDragRef]);
  const doubleOwned = useConflictOpportunityIds().has(opp.id);

  return (
    <div
      ref={touchDragRef}
      data-opp-id={opp.id}
      data-tour="ticket-card"
      // A mouse drags with the browser's drag and drop. On a touch screen that would take every
      // finger on a card as a drag and stop the board from scrolling, so touch uses a long press.
      draggable={canDrag}
      onDragStart={canDrag ? (e) => e.dataTransfer.setData("text/opp-id", opp.id) : undefined}
      onPointerEnter={prefetch}
      onFocusCapture={prefetch}
      onContextMenu={canDrag ? undefined : (e) => e.preventDefault()}
      // A card dragged over this one shows a line above or below it; dropping puts it there.
      onDragOver={canDrag && onCardDrop ? (e) => {
        if (!e.dataTransfer.types.includes("text/opp-id")) return;
        e.preventDefault();
        const box = e.currentTarget.getBoundingClientRect();
        e.currentTarget.dataset.drop = e.clientY > box.top + box.height / 2 ? "after" : "before";
      } : undefined}
      onDragLeave={canDrag && onCardDrop ? (e) => { delete e.currentTarget.dataset.drop; } : undefined}
      onDrop={canDrag && onCardDrop ? (e) => {
        const draggedId = e.dataTransfer.getData("text/opp-id");
        if (!draggedId) return;
        e.preventDefault();
        e.stopPropagation();
        const after = e.currentTarget.dataset.drop === "after";
        delete e.currentTarget.dataset.drop;
        onCardDrop(draggedId, opp.id, after);
      } : undefined}
      className="group relative select-none [-webkit-touch-callout:none] data-[drop=before]:before:absolute data-[drop=before]:before:inset-x-0 data-[drop=before]:before:-top-1.5 data-[drop=before]:before:h-0.5 data-[drop=before]:before:rounded data-[drop=before]:before:bg-primary data-[drop=before]:before:content-[''] data-[drop=after]:after:absolute data-[drop=after]:after:inset-x-0 data-[drop=after]:after:-bottom-1.5 data-[drop=after]:after:h-0.5 data-[drop=after]:after:rounded data-[drop=after]:after:bg-primary data-[drop=after]:after:content-['']"
    >

      <Card className="p-2.5 cursor-move hover:shadow-md transition-shadow relative">
        <Link to="/pipeline/$oppId" params={{ oppId: opp.id }} className="block" draggable={canDrag ? undefined : false}>
          <div className="flex items-start gap-2">
            <Avatar
              className={cn("h-9 w-9 shrink-0", onEdit && "cursor-pointer ring-primary/40 transition-shadow hover:ring-2")}
              {...(onEdit
                ? {
                    role: "button",
                    tabIndex: 0,
                    title: "تعديل التذكرة",
                    onClick: (e: React.MouseEvent) => { e.preventDefault(); e.stopPropagation(); onEdit(opp); },
                    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); onEdit(opp); } },
                  }
                : {})}
            >
              {opp.contact_avatar && <AvatarImage src={opp.contact_avatar} />}
              <AvatarFallback className="text-xs">
                {(opp.contact_name ?? "?").charAt(0).toUpperCase()}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              {opp.labels?.length > 0 && (
                <div className="mb-1 flex flex-wrap gap-1">
                  {opp.labels.map((l: any) => <LabelChip key={l.id} label={l} small />)}
                </div>
              )}
              <div className="font-medium text-sm line-clamp-2 break-words" title={opp.contact_name ?? undefined}>{opp.contact_name ?? (opp.contact_phone ? `+${opp.contact_phone}` : "بدون اسم")}</div>
              {Number(opp.value) > 0 && (
                <div className="mt-0.5 text-[11px] font-semibold tabular-nums text-emerald-700" title="قيمة التذكرة">
                  {formatMoney(Number(opp.value), opp.currency || "USD")}
                </div>
              )}
              {opp.last_message && (
                <div className="text-[11px] text-muted-foreground truncate mt-0.5">
                  {opp.last_message}
                </div>
              )}
              <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
                {opp.channel && (
                  <Badge variant="secondary" className="text-[9px] gap-1 h-4 px-1.5">
                    <span
                      className={cn(
                        "w-1.5 h-1.5 rounded-full",
                        opp.channel === "whatsapp" ? "bg-emerald-500" : "bg-blue-500"
                      )}
                    />
                    {opp.channel === "whatsapp" ? "واتساب" : opp.channel}
                    {(opp.account_label ?? opp.account_name) && (
                      <span className="opacity-70">· {opp.account_label ?? opp.account_name}</span>
                    )}
                  </Badge>
                )}
                {opp.unread_count > 0 && (
                  <Badge variant="destructive" className="text-[9px] h-4 px-1.5">
                    {opp.unread_count}
                  </Badge>
                )}
                {!(opp.unread_count > 0) && opp.marked_unread && (
                  <Badge variant="destructive" className="text-[9px] h-4 px-1.5">غير مقروءة</Badge>
                )}
                {opp.last_message_at ? (
                  <span className="text-[10px] text-muted-foreground">
                    {formatRelativeShort(opp.last_message_at)}
                  </span>
                ) : opp.created_at ? (
                  // A ticket made by hand has no message yet: show when it was created instead of nothing.
                  <span className="text-[10px] text-muted-foreground" title={formatDateTime(opp.created_at)}>
                    أُنشئت {formatRelativeShort(opp.created_at)}
                  </span>
                ) : null}
              </div>

            </div>
          </div>
        </Link>

        {/* Owner + quick assign */}
        <div data-tour="card-owner" className="mt-2 flex items-center justify-between gap-2 pt-2 border-t">
          {opp.owner_agent_id ? (
            <div className="flex items-center gap-1.5 min-w-0">
              <Avatar className="h-5 w-5">
                {opp.owner_avatar && <AvatarImage src={opp.owner_avatar} />}
                <AvatarFallback className="text-[9px]">
                  {opp.owner_name?.charAt(0) ?? "?"}
                </AvatarFallback>
              </Avatar>
              <span className="text-[10px] truncate">{opp.owner_name ?? "مسند"}</span>
            </div>
          ) : (
            <Badge variant="outline" className="text-[10px]">غير مسند</Badge>
          )}
          {doubleOwned && <Badge className="bg-amber-100 text-[10px] text-amber-800 hover:bg-amber-100" title="كتب له أكثر من مندوب من أرقامهم">مسندة لشخصين</Badge>}
          <div className="flex items-center gap-0.5 shrink-0">
          {onFollowup && (
            <Button
              size="icon"
              variant="ghost"
              data-tour="card-followup"
              title="تسجيل متابعة (يزيد العدّاد واحداً)"
              aria-label={`تسجيل متابعة، العدد الحالي ${Number(opp.followup_count ?? 0)}`}
              className="relative h-8 w-8 sm:h-6 sm:w-6 opacity-70 group-hover:opacity-100"
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); onFollowup(opp.id); }}
            >
              <PhoneCall className="h-3.5 w-3.5" />
              {Number(opp.followup_count ?? 0) > 0 && (
                <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[9px] font-bold leading-none text-white tabular-nums">
                  {Number(opp.followup_count) > 99 ? "99+" : Number(opp.followup_count)}
                </span>
              )}
            </Button>
          )}
          <MoveStageMenu opp={opp} stages={stages} onMove={onMove} />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="icon"
                variant="ghost"
                title="إسناد"
                data-tour="card-assign"
                className="h-8 w-8 sm:h-6 sm:w-6 opacity-70 group-hover:opacity-100"
                onClick={(e) => e.stopPropagation()}
              >
                <UserPlus className="h-3.5 w-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuLabel>{opp.owner_agent_id ? "نقل إلى" : "إسناد إلى"}</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {members.length === 0 && (
                <div className="px-2 py-3 text-xs text-muted-foreground text-center">لا يوجد مناديب</div>
              )}
              {members.map((m: any) => (
                <DropdownMenuItem
                  key={m.id}
                  onSelect={() => onAssign(opp.id, m.user_id)}
                >
                  <Avatar className="h-5 w-5 ml-2">
                    <AvatarFallback className="text-[9px]">
                      {(m.profile_name ?? m.display_name ?? "?").charAt(0)}
                    </AvatarFallback>
                  </Avatar>
                  {m.profile_name ?? m.display_name ?? "—"}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          </div>
        </div>
      </Card>
    </div>
  );
});

const LONG_PRESS_MS = 350;
const LONG_PRESS_TOLERANCE_PX = 10;
const DROP_TARGET_CLASSES = ["ring-2", "ring-primary", "bg-primary/10"];

/**
 * Touch drag for a kanban card: a long press anywhere on the card lifts it, the finger carries it
 * across columns (the board scrolls when the finger nears an edge), and lifting the finger over
 * another column moves the card there; lifting it over another card puts it just above or below that card (inside the
 * column this reorders, from another column it moves and places). A finger that moves before the long press is a normal swipe
 * and scrolls the board. Presses on the card's buttons are left alone.
 */
function useTouchCardDrag(
  oppId: string,
  currentStageId: string | null,
  onMove: (oppId: string, stageId: string) => void,
  onCardDrop?: (draggedId: string, targetId: string, after: boolean) => void,
) {
  const ref = useRef<HTMLDivElement>(null);
  const latest = useRef({ oppId, currentStageId, onMove, onCardDrop });
  latest.current = { oppId, currentStageId, onMove, onCardDrop };

  useEffect(() => {
    const card = ref.current;
    if (!card) return;
    let timer: number | null = null;
    let raf = 0;
    let dragging = false;
    let suppressClick = false;
    let ghost: HTMLElement | null = null;
    let over: HTMLElement | null = null;
    // The card under the finger and whether the dragged card would land after it.
    let overCard: HTMLElement | null = null;
    let overAfter = false;
    let startX = 0, startY = 0, x = 0, y = 0, offsetX = 0, offsetY = 0;
    // How long the finger has rested at a side edge of the board: the board starts to slide only after a short rest.
    let edgeSince = 0;

    const setOver = (column: HTMLElement | null) => {
      if (column === over) return;
      over?.classList.remove(...DROP_TARGET_CLASSES);
      over = column;
      over?.classList.add(...DROP_TARGET_CLASSES);
    };
    const setOverCard = (target: HTMLElement | null, after: boolean) => {
      if (overCard && (overCard !== target || overAfter !== after)) delete overCard.dataset.drop;
      overCard = target;
      overAfter = after;
      if (target) target.dataset.drop = after ? "after" : "before";
    };
    const cardAt = (px: number, py: number) => {
      const el = document.elementFromPoint(px, py)?.closest<HTMLElement>("[data-opp-id]") ?? null;
      return el && el.dataset.oppId !== latest.current.oppId ? el : null;
    };
    const columnAt = (px: number, py: number) =>
      (document.elementFromPoint(px, py) as HTMLElement | null)?.closest<HTMLElement>("[data-stage-id]") ?? null;

    // Scroll the board sideways, and the column's list up or down, while the finger rests near an edge.
    const followFinger = () => {
      if (!dragging) return;
      // The board slides sideways only when the finger RESTS near a side edge (a quick pass over the edge does nothing), slowly, and
      // faster the closer the finger is to the edge. Lifting the finger at once drops the card in the column that is under it.
      const board = document.querySelector<HTMLElement>("[data-kanban-board]");
      if (board) {
        const r = board.getBoundingClientRect();
        const zone = 56;
        const depth = x < r.left + zone ? (r.left + zone - x) / zone : x > r.right - zone ? (x - (r.right - zone)) / zone : 0;
        if (depth > 0) {
          if (!edgeSince) edgeSince = performance.now();
          if (performance.now() - edgeSince > 300) {
            const step = 3 + Math.min(1, depth) * 5;
            board.scrollLeft += x < r.left + zone ? -step : step;
          }
        } else edgeSince = 0;
      }
      // Slowly, and only up or down inside the column under the finger.
      const list = over?.querySelector<HTMLElement>(".overflow-y-auto");
      if (list) {
        const r = list.getBoundingClientRect();
        if (y < r.top + 40) list.scrollTop -= 6;
        else if (y > r.bottom - 40) list.scrollTop += 6;
      }
      setOver(columnAt(x, y));
      const target = cardAt(x, y);
      if (target) {
        const box = target.getBoundingClientRect();
        setOverCard(target, y > box.top + box.height / 2);
      } else setOverCard(null, false);
      raf = requestAnimationFrame(followFinger);
    };

    const cleanup = () => {
      if (timer) window.clearTimeout(timer);
      timer = null;
      cancelAnimationFrame(raf);
      ghost?.remove();
      ghost = null;
      edgeSince = 0;
      document.documentElement.classList.remove("card-dragging");
      card.style.opacity = "";
      setOver(null);
      setOverCard(null, false);
      dragging = false;
      document.removeEventListener("touchmove", onTouchMove);
      document.removeEventListener("touchend", onTouchEnd);
      document.removeEventListener("touchcancel", cleanup);
    };

    const lift = () => {
      timer = null;
      dragging = true;
      suppressClick = true;
      navigator.vibrate?.(15);
      const r = card.getBoundingClientRect();
      offsetX = startX - r.left;
      offsetY = startY - r.top;
      ghost = card.cloneNode(true) as HTMLElement;
      Object.assign(ghost.style, {
        position: "fixed",
        left: "0",
        top: "0",
        width: `${r.width}px`,
        zIndex: "60",
        pointerEvents: "none",
        opacity: "0.95",
        borderRadius: "12px",
        boxShadow: "0 12px 28px rgba(0,0,0,0.25)",
        transform: `translate(${r.left}px, ${r.top}px) scale(1.03)`,
      });
      document.body.appendChild(ghost);
      // While a card is held nothing under the finger may scroll (the board and the lists would move under it).
      document.documentElement.classList.add("card-dragging");
      card.style.opacity = "0.35";
      setOver(columnAt(x, y));
      raf = requestAnimationFrame(followFinger);
    };

    function onTouchMove(e: TouchEvent) {
      const t = e.touches[0];
      x = t.clientX;
      y = t.clientY;
      if (!dragging) {
        // Moved before the long press: this is a swipe, let the board scroll.
        if (Math.hypot(x - startX, y - startY) > LONG_PRESS_TOLERANCE_PX) cleanup();
        return;
      }
      e.preventDefault();
      if (ghost) ghost.style.transform = `translate(${x - offsetX}px, ${y - offsetY}px) scale(1.03) rotate(1deg)`;
    }

    function onTouchEnd() {
      const target = dragging ? over?.dataset.stageId : undefined;
      const cardEl = dragging ? overCard : null;
      const after = overAfter;
      const { oppId: id, currentStageId: from, onMove: move } = latest.current;
      cleanup();
      // The card that was dropped ON answers for its own column: the dragged card's column knows nothing of the target's tickets, so
      // dropping onto a card of another stage used to do nothing at all.
      if (cardEl) cardEl.dispatchEvent(new CustomEvent("nova-card-drop", { detail: { draggedId: id, after } }));
      else if (target && target !== from) move(id, target);
    }

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1 || (e.target as HTMLElement).closest("button")) return;
      cleanup();
      suppressClick = false;
      startX = x = e.touches[0].clientX;
      startY = y = e.touches[0].clientY;
      document.addEventListener("touchmove", onTouchMove, { passive: false });
      document.addEventListener("touchend", onTouchEnd);
      document.addEventListener("touchcancel", cleanup);
      timer = window.setTimeout(lift, LONG_PRESS_MS);
    };

    // Lifting the finger after a drag must not also open the card.
    const onClick = (e: MouseEvent) => {
      if (!suppressClick) return;
      suppressClick = false;
      e.preventDefault();
      e.stopPropagation();
    };

    card.addEventListener("touchstart", onTouchStart, { passive: true });
    card.addEventListener("click", onClick, true);
    return () => {
      cleanup();
      card.removeEventListener("touchstart", onTouchStart);
      card.removeEventListener("click", onClick, true);
    };
  }, []);

  return ref;
}

/** True on a mouse or trackpad, false on a touch screen; follows the device if it changes. */
function useFinePointer() {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia("(pointer: fine)");
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    },
    () => window.matchMedia("(pointer: fine)").matches,
    () => true,
  );
}

/* Touch screens cannot drag between columns, so every card also offers a stage menu. */
function MoveStageMenu({
  opp,
  stages,
  onMove,
}: {
  opp: any;
  stages: any[];
  onMove: (oppId: string, stageId: string) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          size="icon"
          variant="ghost"
          title="نقل إلى مرحلة"
          data-tour="card-move"
          aria-label="نقل إلى مرحلة"
          className="h-8 w-8 sm:h-6 sm:w-6 opacity-70 group-hover:opacity-100"
          onClick={(e) => e.stopPropagation()}
        >
          <ArrowLeftRight className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuLabel>نقل إلى مرحلة</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {stages.map((s: any) => (
          <DropdownMenuItem
            key={s.id}
            disabled={s.id === opp.stage_id}
            onSelect={() => onMove(opp.id, s.id)}
            className="py-2.5 sm:py-1.5"
          >
            <span className="w-2.5 h-2.5 rounded-full ml-2 shrink-0" style={{ background: s.color ?? "#94a3b8" }} />
            {s.name}
            {s.id === opp.stage_id && <span className="mr-auto text-[10px] text-muted-foreground">الحالية</span>}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const QUALITY_BADGE_CLASS: Record<QualityLevel, string> = {
  very_bad: "bg-red-100 text-red-700 border-red-200 dark:bg-red-950 dark:text-red-300 dark:border-red-900",
  average: "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-900",
  good: "bg-sky-100 text-sky-700 border-sky-200 dark:bg-sky-950 dark:text-sky-300 dark:border-sky-900",
  excellent: "bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-950 dark:text-emerald-300 dark:border-emerald-900",
};

/* Lead-quality score shown above a stage; managers place or move it from here. */
function StageQualityBadge({
  level,
  canEdit,
  onChange,
}: {
  level: QualityLevel | null | undefined;
  canEdit: boolean;
  onChange: (level: QualityLevel | null) => void;
}) {
  const chip = level ? (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold",
        QUALITY_BADGE_CLASS[level],
      )}
    >
      {QUALITY_LEVELS[level].label} · {QUALITY_LEVELS[level].score}/10
    </span>
  ) : (
    <span className="inline-flex items-center rounded-full border border-dashed px-2 py-0.5 text-[11px] text-muted-foreground">
      + تقييم الجودة
    </span>
  );
  if (!canEdit) return level ? <div className="shrink-0">{chip}</div> : null;
  return (
    <div className="shrink-0">
      <DropdownMenu>
        <DropdownMenuTrigger aria-label="تقييم جودة العملاء في هذه المرحلة" className="rounded-full">
          {chip}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuLabel className="text-xs">تقييم جودة العملاء في هذه المرحلة</DropdownMenuLabel>
          <DropdownMenuSeparator />
          {QUALITY_LEVEL_KEYS.map((key) => (
            <DropdownMenuItem key={key} onSelect={() => onChange(key)}>
              {QUALITY_LEVELS[key].label} — {QUALITY_LEVELS[key].score}/10
            </DropdownMenuItem>
          ))}
          {level && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => onChange(null)}>إزالة التقييم</DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/* Inline rename of a stage directly from the kanban header. */
function StageNameEditor({
  stage,
  canEdit,
  onRename,
}: {
  stage: any;
  canEdit: boolean;
  onRename: (name: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(stage.name);

  useEffect(() => {
    setValue(stage.name);
  }, [stage.name]);

  function commit() {
    setEditing(false);
    const next = value.trim();
    if (!next || next === stage.name) {
      setValue(stage.name);
      return;
    }
    onRename(next);
  }

  if (!canEdit) return <div className="font-semibold text-sm truncate">{stage.name}</div>;

  if (editing) {
    return (
      <Input
        value={value}
        autoFocus
        onChange={(e) => setValue(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          if (e.key === "Escape") {
            setValue(stage.name);
            setEditing(false);
          }
        }}
        className="h-7 text-sm py-0 px-2"
      />
    );
  }

  return (
    <button
      type="button"
      onClick={() => setEditing(true)}
      title="اضغط لتعديل اسم المرحلة"
      className="font-semibold text-sm truncate hover:underline decoration-dotted text-right"
    >
      {stage.name}
    </button>
  );
}
