import {
  createFileRoute,
  Link,
  Outlet,
  useLocation,
} from "@tanstack/react-router";

import {
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";

import {
  useServerFn,
} from "@tanstack/react-start";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  Archive,
  BellOff,
  Check,
  CheckSquare,
  Flame,
  Loader2,
  Mail,
  MailOpen,
  MessagesSquare,
  MoreHorizontal,
  Pin,
  Plus,
  PinOff,
  Search,
} from "lucide-react";

import { useMutation } from "@tanstack/react-query";
import { toast } from "@/lib/toast";
import { SwipeAction, SwipeRow } from "@/components/chat/swipe-row";
import { ChatActionsSheet } from "@/components/chat/chat-actions-sheet";
import { ChatListsDialog } from "@/components/chat/chat-lists-dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { passesFilter, pinnedFirst } from "@/modules/messaging/chat-list-model";
import { clearChatForMe, getMyChatMeta, setChatFlags } from "@/modules/messaging/chat-lists.functions";
import { markUnreadOnPhone } from "@/modules/messaging/phone-unread.functions";

import { useCanDeleteTickets } from "@/components/chat/use-can-delete";
import { TrashChatsDialog } from "@/components/chat/trash-chats-dialog";

import {
  listChatsEnriched,
  getPipelinePageMeta,
} from "@/modules/crm";

import {
  getChatWithMessages,
} from "@/modules/messaging";

import { loadChat } from "@/components/chat/chat-query";
import {
  useChatSignals,
} from "@/components/chat/use-chat-signals";

import {
  Input,
} from "@/components/ui/input";

import {
  StageDot,
} from "@/components/crm/stage-badge";

import {
  matchesSearch,
} from "@/lib/fuzzy-search";

import {
  cn,
} from "@/lib/utils";

import { UserPlus } from "lucide-react";
import { AddNumberDialog } from "@/components/crm/add-number-dialog";
import { useMyPermissions } from "@/platform/rbac/use-permission";
export const Route =
  createFileRoute(
    "/_authenticated/chat",
  )({
    head: () => ({
      meta: [
        {
          title:
            "المحادثات - NovaSales",
        },
        {
          name:
            "description",
          content:
            "مساحة عمل الفرص والمحادثات.",
        },
        {
          property:
            "og:title",
          content:
            "المحادثات - NovaSales",
        },
        {
          property:
            "og:description",
          content:
            "مساحة عمل الفرص والمحادثات.",
        },
      ],
    }),

    component:
      ChatLayout,
  });

type Row =
  Awaited<
    ReturnType<
      typeof listChatsEnriched
    >
  >["rows"][number];

/** Chats asked for at first. The rest comes on the way down; a search looks through all of them. */
const FIRST = 200;
const ALL = 3000;
const NO_CHATS: Row[] = [];

type Filter =
  | "all"
  | "unread"
  | `label:${string}`;

function ChatLayout() {
  const myPerms = useMyPermissions();
  const canAddNumber = ["crm.opportunities.create", "crm.opportunities.update", "opportunities.manage", "org.manage"].some((p) => (myPerms.data ?? []).includes(p));
  const [addNumberOpen, setAddNumberOpen] = useState(false);
  const qc =
    useQueryClient();

  const fetchChats =
    useServerFn(
      listChatsEnriched,
    );

  const fetchChat =
    useServerFn(
      getChatWithMessages,
    );

  // Start loading a conversation as soon as the pointer reaches it, before the click lands.
  // It waits a moment, so scrolling or passing over the list does not load every chat on the way.
  const prefetchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cancelPrefetch = () => clearTimeout(prefetchTimer.current);
  const prefetchChat = (chatId: string) => {
    cancelPrefetch();
    prefetchTimer.current = setTimeout(() => void qc.prefetchQuery({
      queryKey: ["chat", chatId],
      queryFn: () => loadChat(() => fetchChat({ data: { chatId } })),
      staleTime: 10_000,
    }), 70);
  };

  const location =
    useLocation();

  const [
    search,
    setSearch,
  ] = useState("");

  const [
    filter,
    setFilter,
  ] =
    useState<Filter>(
      "all",
    );

  const searching =
    search
      .trim()
      .length > 0;
  // Selecting several chats to move them to the trash.
  const canDelete = useCanDeleteTickets();
  const [selecting, setSelecting] = useState(false);
  // Chat id → its ticket: a picked chat may leave the screen when the filter changes.
  const [picked, setPicked] = useState<Map<string, string>>(new Map());
  const [trashOpen, setTrashOpen] = useState(false);
  const stopSelecting = () => { setSelecting(false); setPicked(new Map()); };

  // My own lists and settings for each chat (pin, mute, marked unread, lists). Each person has their own.
  const metaFn = useServerFn(getMyChatMeta);
  const flagsFn = useServerFn(setChatFlags);
  const phoneUnreadFn = useServerFn(markUnreadOnPhone);
  const clearFn = useServerFn(clearChatForMe);
  const metaQ = useQuery({ queryKey: ["my-chat-meta"], queryFn: () => metaFn(), staleTime: 30_000, retry: false });
  const myLabels = metaQ.data?.labels ?? [];
  const metaOf = (id: string) => metaQ.data?.chats?.[id];
  const [sheet, setSheet] = useState<{ chat: any; mode: "more" | "all" } | null>(null);
  const [listsFor, setListsFor] = useState<any | null>(null);
  const [manageLists, setManageLists] = useState(false);
  const [clearFor, setClearFor] = useState<any | null>(null);
  const [trashOne, setTrashOne] = useState<string | null>(null);
  const flagMut = useMutation({
    // The order and the numbers of the list follow these marks.
    onSettled: () => void qc.invalidateQueries({ queryKey: ["chats-enriched"] }),
    mutationFn: (v: { sessionId: string; pinned?: boolean; muted?: boolean; markedUnread?: boolean }) => flagsFn({ data: v }),
    onSuccess: (_r, v) => {
      void qc.invalidateQueries({ queryKey: ["my-chat-meta"] });
      // The phone follows afterwards: the list here does not wait for it.
      if (v.markedUnread)
        void phoneUnreadFn({ data: { sessionId: v.sessionId } })
          .then((r) => r.ok)
          .catch(() => false)
          .then((ok) => { if (!ok) toast.warning("تعلّمت غير مقروءة هون، بس ما وصلت لواتساب الجوال"); });
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const clearMut = useMutation({
    mutationFn: (sessionId: string) => clearFn({ data: { sessionId } }),
    onSuccess: (_r, sessionId) => {
      toast.success("تم مسح المحادثة من عندك فقط");
      setClearFor(null);
      void qc.invalidateQueries({ queryKey: ["chat", sessionId] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // Live updates: the database signals chat activity; refetch the list once per burst of signals.
  const refreshTimer =
    useRef<ReturnType<typeof setTimeout> | null>(null);

  const live = useChatSignals(() => {
    if (refreshTimer.current) return;
    refreshTimer.current = setTimeout(() => {
      refreshTimer.current = null;
      void qc.invalidateQueries({
        queryKey: ["chats-enriched"],
      });
    }, 300);
  });

  // A supervisor sees several agents' chats and can show one agent's only. The list is every member the viewer may see, with the number of
  // chats each has (zero too).
  const [agent, setAgent] = useState<string>("all");

  // The server filters over all chats and sends the first `limit`; reaching the end of the list asks for more.
  // Another tab or agent starts from the first ones again.
  const scope = `${filter}|${agent}`;
  const [reached, setReached] = useState({ scope, limit: FIRST });
  const limit = reached.scope === scope ? reached.limit : FIRST;
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => { listRef.current?.scrollTo({ top: 0 }); }, [scope]);
  const want = { filter, owner: agent, limit: searching ? ALL : limit };
  const listQ = useQuery({
    queryKey: ["chats-enriched", want],
    queryFn: () => fetchChats({ data: want }),
    // Without live signals, look for news from time to time while the page is on screen.
    refetchInterval: live ? false : 25_000,
    // Until the answer arrives, what is already here is shown (and filtered on the page).
    placeholderData: (previous) => previous,
  });
  const chats: Row[] = listQ.data?.rows ?? NO_CHATS;
  const counts = listQ.data?.counts;
  const loadingMore = listQ.isPlaceholderData || listQ.isPending;
  const hasMore = !loadingMore && !searching && chats.length < (listQ.data?.matching ?? 0) && limit < ALL;
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const end = endRef.current;
    if (!hasMore || !end) return;
    const watcher = new IntersectionObserver(
      ([entry]) => { if (entry?.isIntersecting) setReached({ scope, limit: Math.min(ALL, limit * 2) }); },
      { root: listRef.current, rootMargin: "800px" },
    );
    watcher.observe(end);
    return () => watcher.disconnect();
  }, [hasMore, limit, scope]);

  // Only supervisors and managers (who see more than their own tickets) get the agent filter; an agent never does.
  const pageMetaFn = useServerFn(getPipelinePageMeta);
  const pageMetaQ = useQuery({ queryKey: ["pipeline-page-meta"], queryFn: () => pageMetaFn(), staleTime: 60_000, retry: false });
  const isSupervisor = !!pageMetaQ.data && pageMetaQ.data.visibility !== "own";
  const agents = useMemo(() => {
    const byId = new Map<string, { id: string; name: string; count: number }>();
    // Every member the viewer may see is offered, also the ones with no chats yet.
    const meta: any = pageMetaQ.data;
    const allowed: string[] | null = meta?.filterMemberIds ?? null;
    for (const m of (meta?.members ?? []) as any[]) {
      if (allowed && !allowed.includes(m.user_id)) continue;
      // The platform super admin is not an agent; they show up only if they hold chats themselves.
      if (m.is_platform_admin) continue;
      byId.set(m.user_id, { id: m.user_id, name: m.full_name || "مندوب", count: 0 });
    }
    for (const o of counts?.owners ?? []) {
      const row = byId.get(o.id) ?? { id: o.id, name: o.id === "none" ? "غير مسندة" : o.name ?? "مندوب", count: 0 };
      byId.set(o.id, { ...row, count: o.count });
    }
    return [...byId.values()].sort((a, b) => (a.id === "none" ? 1 : b.id === "none" ? -1 : a.name.localeCompare(b.name, "ar")));
  }, [counts, pageMetaQ.data]);
  useEffect(() => {
    if (agent !== "all" && (!isSupervisor || !agents.some((a) => a.id === agent))) setAgent("all");
  }, [agent, agents, isSupervisor]);

  const filtered =
    useMemo(() => {
      const value =
        search.trim();

      const list = chats.filter(
        (chat) => {
          if (!passesFilter(chat, metaQ.data?.chats ?? {}, filter)) {
            return false;
          }
          if (agent !== "all" && ((chat as any).owner_id ?? "none") !== agent) {
            return false;
          }

          if (!value) {
            return true;
          }

          return matchesSearch(
            value,
            [
              chat.title,
              chat.phone,
              (
                chat as any
              ).contact_name,
              (
                chat as any
              ).account_name,
              chat.last_message_text,
            ],
          );
        },
      );
      // Pinned chats stay on top (the order of the rest is kept).
      return pinnedFirst(list, metaQ.data?.chats ?? {});
    }, [
      chats,
      search,
      filter,
      metaQ.data,
      agent,
    ]);

  const total = counts?.total ?? 0;
  const unreadTotal = counts?.unreadMessages ?? 0;

  const inConversation =
    /^\/chat\/[^/]+/.test(
      location.pathname,
    );

  const TABS: {
    key: Filter;
    label: string;
  }[] = [
      {
        key: "all",
        label: "الكل",
      },
      {
        key: "unread",
        label: "غير مقروءة",
      },
    ];

  return (
    <div
      className="flex h-[calc(100dvh-3.5rem)] lg:h-screen overflow-hidden"
      dir="rtl"
    >
      <TrashChatsDialog open={trashOpen} onOpenChange={setTrashOpen} opportunityIds={[...picked.values()]} onDone={stopSelecting} />
      <TrashChatsDialog open={!!trashOne} onOpenChange={(o) => { if (!o) setTrashOne(null); }} opportunityIds={trashOne ? [trashOne] : []} />
      <ChatActionsSheet
        open={!!sheet}
        onOpenChange={(o) => { if (!o) setSheet(null); }}
        title={sheet?.chat?.title ?? ""}
        chatId={sheet?.chat?.id ?? null}
        opportunityId={sheet?.chat?.opportunity_id ?? null}
        flags={{ pinned: !!metaOf(sheet?.chat?.id ?? "")?.pinned, muted: !!metaOf(sheet?.chat?.id ?? "")?.muted, markedUnread: !!metaOf(sheet?.chat?.id ?? "")?.markedUnread }}
        mode={sheet?.mode ?? "more"}
        canTrash={canDelete}
        onFlag={(patch) => sheet && flagMut.mutate({ sessionId: sheet.chat.id, ...patch })}
        onAddToList={() => setListsFor(sheet?.chat ?? null)}
        onClear={() => setClearFor(sheet?.chat ?? null)}
        onTrash={() => setTrashOne(sheet?.chat?.opportunity_id ?? null)}
      />
      <ChatListsDialog
        open={manageLists}
        onOpenChange={setManageLists}
        sessionId={null}
        title=""
        labels={myLabels}
        selected={[]}
      />
      <ChatListsDialog
        open={!!listsFor}
        onOpenChange={(o) => { if (!o) setListsFor(null); }}
        sessionId={listsFor?.id ?? null}
        title={listsFor?.title ?? ""}
        labels={myLabels}
        selected={metaOf(listsFor?.id ?? "")?.labelIds ?? []}
      />
      <AlertDialog open={!!clearFor} onOpenChange={(o) => { if (!o) setClearFor(null); }}>
        <AlertDialogContent dir="rtl">
          <AlertDialogHeader>
            <AlertDialogTitle>مسح المحادثة؟</AlertDialogTitle>
            <AlertDialogDescription>ستختفي رسائل هذه المحادثة من عندك فقط. زملاؤك والسجلات يحتفظون بها، ولا يُحذف شيء من واتساب. الرسائل الجديدة ستظهر عادي.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={clearMut.isPending}>إلغاء</AlertDialogCancel>
            <AlertDialogAction disabled={clearMut.isPending} onClick={(e) => { e.preventDefault(); if (clearFor) clearMut.mutate(clearFor.id); }} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">مسح</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {/* Chat list */}
      <aside
        className={cn(
          "bg-card flex-col border-l min-w-0",
          "w-full lg:w-[320px] xl:w-[340px] lg:shrink-0",
          inConversation
            ? "hidden lg:flex"
            : "flex",
        )}
      >
        {/* Header */}
        <div data-tour="chat-list-header" className="px-3 pt-3 pb-2 space-y-2 shrink-0">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="font-bold text-lg">
                المحادثات
              </h1>

              <p className="text-xs text-muted-foreground mt-0.5">
                {total}{" "}
                محادثة
              </p>
            </div>

            {canDelete && (

              <div className="flex items-center gap-1.5">

                <Link to="/pipeline/trash" className="h-8 px-2 rounded-md border text-xs hover:bg-accent flex items-center gap-1" data-tour="chat-trash" title="المحادثات والتذاكر المؤرشفة">

                  <Archive className="h-3.5 w-3.5" />

                  الأرشيف

                </Link>


              <button type="button" data-tour="chat-select" onClick={() => (selecting ? stopSelecting() : setSelecting(true))} className="h-8 px-2 rounded-md border text-xs hover:bg-accent flex items-center gap-1" aria-pressed={selecting}>


                <CheckSquare className="h-3.5 w-3.5" />


                {selecting ? "إلغاء التحديد" : "تحديد"}


              </button>


              </div>

            )}

            {unreadTotal >
              0 && (
                <span className="bg-primary/10 text-primary rounded-full min-w-8 h-8 px-2 flex items-center justify-center text-xs font-bold">
                  {
                    unreadTotal
                  }
                </span>
              )}
          </div>

          {canAddNumber && (
            <button type="button" data-tour="chat-add-number" onClick={() => setAddNumberOpen(true)} className="h-9 w-full rounded-lg border border-primary/40 text-primary text-sm font-semibold hover:bg-primary/10 flex items-center justify-center gap-1.5">
              <UserPlus className="h-4 w-4" />
              إضافة رقم
            </button>
          )}
          <AddNumberDialog open={addNumberOpen} onClose={() => setAddNumberOpen(false)} />

          {/* Search */}
          <div className="relative">
            <Search className="h-4 w-4 absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground" />

            <Input
              value={
                search
              }
              onChange={(
                event,
              ) =>
                setSearch(
                  event.target
                    .value,
                )
              }
              data-tour="chat-search"
              placeholder="ابحث عن اسم، رقم أو رسالة..."
              className="h-9 pr-9 rounded-lg bg-muted/60 border-0"
            />
          </div>

          {isSupervisor && agents.length > 1 && (
            <select
              aria-label="المندوب"
              data-tour="chat-agent-filter"
              value={agent}
              onChange={(e) => setAgent(e.target.value)}
              className={cn("h-9 w-full rounded-lg border px-2 text-sm bg-background", agent !== "all" && "border-primary text-primary font-semibold")}
            >
              <option value="all">كل المندوبين ({total})</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>{a.name} ({a.count})</option>
              ))}
            </select>
          )}

          {/* Tabs */}
          <div data-tour="chat-tabs" className="flex gap-2 overflow-x-auto">
            {TABS.map(
              (tab) => {
                const active =
                  filter ===
                  tab.key;

                const count =
                  tab.key ===
                    "unread"
                    ? counts?.unreadChats ?? 0
                    : total;

                return (
                  <button
                    key={
                      tab.key
                    }
                    type="button"
                    onClick={() =>
                      setFilter(
                        tab.key,
                      )
                    }
                    className={cn(
                      "h-7 px-3 rounded-full text-xs font-medium whitespace-nowrap transition-colors flex items-center gap-1.5",
                      active
                        ? "bg-primary text-primary-foreground"
                        : "bg-muted text-muted-foreground hover:bg-accent",
                    )}
                  >
                    <span>
                      {
                        tab.label
                      }
                    </span>

                    <span
                      className={cn(
                        "text-[10px]",
                        active
                          ? "text-primary-foreground/80"
                          : "text-muted-foreground",
                      )}
                    >
                      {
                        count
                      }
                    </span>
                  </button>
                );
              },
            )}
            {myLabels.map((label) => {
              const key = `label:${label.id}` as Filter;
              const active = filter === key;
              const count = counts?.labels[label.id] ?? 0;
              return (
                <button
                  key={label.id}
                  type="button"
                  onClick={() => setFilter(active ? "all" : key)}
                  className={cn(
                    "h-7 px-3 rounded-full text-xs font-medium whitespace-nowrap transition-colors flex items-center gap-1.5",
                    active ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:bg-accent",
                  )}
                >
                  <span className="h-2 w-2 rounded-full" style={{ background: label.color }} />
                  <span>{label.name}</span>
                  <span className={cn("text-[10px]", active ? "text-primary-foreground/80" : "text-muted-foreground")}>{count}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setManageLists(true)}
              aria-label="إنشاء قائمة جديدة أو إدارة قوائمي"
              title="قائمة جديدة"
              className="h-7 shrink-0 rounded-full bg-muted px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent flex items-center gap-1"
            >
              <Plus className="h-3.5 w-3.5" />
              {myLabels.length === 0 && <span>قائمة</span>}
            </button>
          </div>
        </div>

        {selecting && (


          <div className="shrink-0 border-y bg-muted/40 px-3 py-2 flex items-center gap-2 text-xs">


            <span className="font-semibold">محدّد: {picked.size}</span>


            <button type="button" className="underline text-muted-foreground" onClick={() => setPicked(new Map(filtered.flatMap((c) => (c.opportunity_id ? [[c.id, c.opportunity_id] as const] : []))))}>تحديد كل الظاهر</button>


            <button type="button" className="underline text-muted-foreground" onClick={() => setPicked(new Map())}>مسح</button>


            <button type="button" disabled={picked.size === 0} onClick={() => setTrashOpen(true)} className="ms-auto rounded-md bg-destructive px-3 py-1.5 font-semibold text-destructive-foreground disabled:opacity-50">أرشفة</button>


          </div>


        )}

        {/* List */}
        <div ref={listRef} className="flex-1 overflow-y-auto overscroll-contain">
          {filtered.length === 0 && loadingMore && !listQ.isError ? (
            <ListLoading />
          ) : filtered.length ===
            0 ? (
            <div className="h-full min-h-64 flex items-center justify-center p-8">
              <div className="text-center text-muted-foreground">
                <div className="h-14 w-14 rounded-full bg-muted flex items-center justify-center mx-auto mb-3">
                  <MessagesSquare className="h-7 w-7 opacity-50" />
                </div>

                <p className="font-medium text-foreground">
                  لا توجد
                  محادثات
                </p>

                <p className="text-xs mt-1">
                  لا توجد
                  نتائج مطابقة
                  للبحث الحالي.
                </p>
              </div>
            </div>
          ) : (
            filtered.map(
              (chat) => {
                const active =
                  location.pathname ===
                  `/chat/${chat.id}`;

                const unread =
                  Number(
                    chat.unread_count ??
                    0,
                  );

                const initial =
                  String(
                    chat.title ??
                    chat.phone ??
                    "?",
                  )
                    .trim()
                    .charAt(
                      0,
                    )
                    .toUpperCase();

                const meta = metaOf(chat.id);
                const rowLabels = myLabels.filter((l) => meta?.labelIds.includes(l.id));
                const canArchive = canDelete && !!chat.opportunity_id;

                return (
                  <SwipeRow
                    key={chat.id}
                    className="[content-visibility:auto] [contain-intrinsic-size:auto_72px]"
                    disabled={selecting}
                    leftWidth={144}
                    rightWidth={canArchive ? 144 : 72}
                    left={
                      <>
                        <SwipeAction tone="blue" label={meta?.markedUnread ? "مقروءة" : "غير مقروءة"} icon={meta?.markedUnread ? <MailOpen /> : <Mail />} onClick={() => flagMut.mutate({ sessionId: chat.id, markedUnread: !meta?.markedUnread })} />
                        <SwipeAction tone="muted" label={meta?.pinned ? "إلغاء التثبيت" : "تثبيت"} icon={meta?.pinned ? <PinOff /> : <Pin />} onClick={() => flagMut.mutate({ sessionId: chat.id, pinned: !meta?.pinned })} />
                      </>
                    }
                    right={
                      <>
                        <SwipeAction tone="muted" label="المزيد" icon={<MoreHorizontal />} onClick={() => setSheet({ chat, mode: "more" })} />
                        {canArchive && <SwipeAction tone="green" label="أرشفة" icon={<Archive />} onClick={() => setTrashOne(chat.opportunity_id)} />}
                      </>
                    }
                  >
                  <Link
                    to="/chat/$chatId"
                    params={{
                      chatId:
                        chat.id,
                    }}
                    onClick={(e) => {

                      if (!selecting) return;

                      e.preventDefault();

                      if (!chat.opportunity_id) return;

                      const ticket = chat.opportunity_id;
                      setPicked((cur) => { const next = new Map(cur); if (next.has(chat.id)) next.delete(chat.id); else next.set(chat.id, ticket); return next; });

                    }}
                    onMouseEnter={() => { if (!selecting) prefetchChat(chat.id); }}
                    onMouseLeave={cancelPrefetch}
                    data-tour="chat-item"
                    onTouchStart={() => { if (!selecting) prefetchChat(chat.id); }}
                    onTouchMove={cancelPrefetch}
                    className={cn(
                      "block transition-colors active:bg-accent/60",
                      active
                        ? "bg-accent/70"
                        : "hover:bg-accent/40",
                    )}
                  >
                    <div className="px-3 py-2 flex gap-3 items-center">
                      {selecting && (

                        <span
                          aria-hidden
                          className={cn(
                            "h-5 w-5 shrink-0 rounded border-2 flex items-center justify-center transition-colors",
                            picked.has(chat.id) ? "bg-primary border-primary text-primary-foreground" : "border-muted-foreground/50",
                            !chat.opportunity_id && "opacity-40",
                          )}
                        >
                          {picked.has(chat.id) && <Check className="h-3.5 w-3.5" />}
                        </span>

                      )}
                      {/* Avatar */}
                      <div className="relative shrink-0">
                        <div
                          className={cn(
                            "relative h-11 w-11 rounded-full flex items-center justify-center overflow-hidden font-bold",
                            unread >
                              0
                              ? "bg-primary/15 text-primary"
                              : "bg-muted text-muted-foreground",
                          )}
                        >
                          {initial}
                          {chat.avatar_url && (
                            <img src={chat.avatar_url} alt="" loading="lazy" referrerPolicy="no-referrer" className="absolute inset-0 h-full w-full rounded-full object-cover" onError={(e) => { e.currentTarget.style.display = "none"; }} />
                          )}
                        </div>

                        <span className="absolute -bottom-0.5 -left-0.5 bg-card rounded-full p-[2px]">
                          <StageDot
                            stage={
                              chat.stage ??
                              "new"
                            }
                          />
                        </span>
                      </div>

                      {/* Center */}
                      <div className="flex-1 min-w-0 border-b border-border/60 pb-2 -mb-2">
                        <div className="flex items-start gap-2">
                          <div
                            title={chat.title}
                            className={cn(
                              "flex-1 line-clamp-2 break-words text-sm",
                              unread >
                                0
                                ? "font-bold text-foreground"
                                : "font-semibold",
                            )}
                          >
                            {
                              chat.title
                            }
                          </div>

                          {meta?.pinned && <Pin className="h-3 w-3 shrink-0 text-muted-foreground" aria-label="مثبّتة" />}
                          {meta?.muted && <BellOff className="h-3 w-3 shrink-0 text-muted-foreground" aria-label="مكتومة" />}

                          <div
                            className={cn(
                              "text-[10px] shrink-0 pt-0.5 lg:me-6",
                              unread >
                                0
                                ? "text-primary font-semibold"
                                : "text-muted-foreground",
                            )}
                          >
                            {chat.last_message_at
                              ? formatRelative(
                                chat.last_message_at,
                              )
                              : ""}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 mt-1 min-w-0">
                          <div
                            className={cn(
                              "text-xs flex-1 truncate",
                              unread >
                                0
                                ? "text-foreground font-medium"
                                : "text-muted-foreground",
                            )}
                          >
                            {chat.last_message_text ??
                              "لا توجد رسائل"}
                          </div>

                          {chat.priority >=
                            2 && (
                              <Flame
                                className="h-3.5 w-3.5 shrink-0 text-[var(--color-stage-negotiation)]"
                                aria-label="أولوية"
                              />
                            )}

                          {unread === 0 && meta?.markedUnread && (
                            <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-primary" aria-label="غير مقروءة" />
                          )}

                          {unread >
                            0 && (
                              <span className={cn("text-primary-foreground text-[10px] font-bold rounded-full h-5 min-w-5 px-1.5 flex items-center justify-center shrink-0", meta?.muted ? "bg-muted-foreground/60" : "bg-primary")}>
                                {unread >
                                  99
                                  ? "99+"
                                  : unread}
                              </span>
                            )}
                        </div>

                        {rowLabels.length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {rowLabels.map((l) => (
                              <span key={l.id} className="rounded px-1.5 py-px text-[10px] font-medium text-white" style={{ background: l.color }}>{l.name}</span>
                            ))}
                          </div>
                        )}

                        {chat.owner_name && (
                          <div className="text-[10px] text-muted-foreground mt-0.5 truncate">
                            {chat.owner_name}
                            {chat.department_name ? ` · ${chat.department_name}` : ""}
                          </div>
                        )}
                      </div>
                    </div>
                  </Link>
                  {!selecting && (
                    <button
                      type="button"
                      aria-label="خيارات المحادثة"
                      onClick={() => setSheet({ chat, mode: "all" })}
                      className="absolute left-1.5 top-1.5 hidden h-7 w-7 items-center justify-center rounded-full text-muted-foreground hover:bg-accent lg:flex"
                    >
                      <MoreHorizontal className="h-4 w-4" />
                    </button>
                  )}
                  </SwipeRow>
                );
              },
            )
          )}
          {filtered.length > 0 && !listQ.isError && (hasMore || listQ.isPlaceholderData) && (
            <div ref={endRef}><ListLoading /></div>
          )}
        </div>
      </aside>

      {/* Conversation outlet */}
      <div
        className={cn(
          "flex-1 flex-col bg-muted/20 min-w-0",
          inConversation
            ? "flex"
            : "hidden lg:flex",
        )}
      >
        <Outlet />
      </div>
    </div>
  );
}

function ListLoading() {
  return (
    <div className="flex items-center justify-center gap-2 py-6 text-xs text-muted-foreground" role="status">
      <Loader2 className="h-4 w-4 animate-spin" />
      جارٍ التحميل…
    </div>
  );
}

function formatRelative(
  iso: string,
) {
  const date =
    new Date(iso);

  const now =
    new Date();

  const diff =
    now.getTime() -
    date.getTime();

  const minutes =
    Math.floor(
      diff / 60000,
    );

  if (minutes < 1) {
    return "الآن";
  }

  if (minutes < 60) {
    return `${minutes}د`;
  }

  const hours =
    Math.floor(
      minutes / 60,
    );

  if (hours < 24) {
    return `${hours}س`;
  }

  const days =
    Math.floor(
      hours / 24,
    );

  if (days === 1) {
    return "أمس";
  }

  if (days < 7) {
    return `${days}ي`;
  }

  return date.toLocaleDateString(
    "ar",
    {
      day: "2-digit",
      month: "2-digit",
    },
  );
}
