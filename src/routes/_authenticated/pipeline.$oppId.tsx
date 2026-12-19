import { readBoardFilter } from "@/lib/board-filter";
import { RichMessage } from "@/components/chat/rich-message";
import { asRich } from "@/modules/messaging/rich";
import { dayKey, dayLabel } from "@/lib/chat-day";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "@/lib/toast";
import { MediaPreviewDialog, makeItems, type PreviewItem } from "@/components/chat/media-preview-dialog";

import {
  ArrowRight,
  Send,
  Check,
  CheckCheck,
  Clock,
  Phone,
  Mail,
  MapPin,
  Building2,
  Tag,
  Calendar,
  DollarSign,
  MessageSquare,
  Pencil,
  Search,
  UserPlus,
  Layers,
  Lock,
  Paperclip,
  RefreshCw,
  Smile,
  Mic,
  StopCircle,
  X,
  Image as ImageIcon,
  Film,
  FileUp,
  Trash2 as TrashIcon,
  ChevronDown,
  Info,
  Reply,
  Forward,
  Pin,
  Star,
} from "lucide-react";
import { NoteItem } from "@/components/crm/note-item";
import { getOpportunityWorkspace, updateContactName, addOppNote, listOppNotes, addOppTag, updateOpportunity, softDeleteOpportunity, sendFirstTicketMessage, searchTicketsForMerge, mergeTickets } from "@/modules/crm";
import { usePermission } from "@/platform/rbac/use-permission";
import { VoicePlayer } from "@/components/chat/voice-player";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { moveOpportunityToStage } from "@/modules/crm";
import { listFiles, createUploadUrl, registerFile, deleteFile } from "@/modules/crm/files.functions";
import { listMembers, listDepartments } from "@/modules/organization";
import { quickAssignOpportunity } from "@/modules/assignments/lead-assignments.functions";
import { listPipelines } from "@/modules/crm";
import { DIRECT_UPLOAD_OVER_BYTES, MAX_ATTACHMENT_BYTES, MAX_ATTACHMENT_LABEL, uploadChatMediaDirect } from "@/components/chat/direct-media-upload";
import { getMergedChatForOpportunity, sendMessageFn, sendMediaMessageFn, createChatMediaUploadFn, deleteMessageFn, editMessageFn, syncOpportunityHistory, reactToMessageFn } from "@/modules/messaging";
import { ForwardDialog } from "@/components/chat/forward-dialog";
import { supabase } from "@/integrations/supabase/client";
import { BookMeetingButton } from "@/components/calendar/book-meeting-button";
import { CallButton } from "@/components/calls/call-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useMarkRead } from "@/hooks/use-mark-read";
import { friendlySendError } from "@/modules/messaging/send-error";
import { AlertTriangle, Archive, Merge, Trash2, Download, FileText, FileImage, FileVideo, FileAudio, File as FileIcon } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn, formatDate } from "@/lib/utils";
import { markSelfSend } from "@/lib/self-send-guard";

export const Route = createFileRoute("/_authenticated/pipeline/$oppId")({
  head: () => ({
    meta: [
      { title: "تفاصيل الفرصة - المراحل" },
      { name: "description", content: "بطاقة تذكرة المبيعات مع شات العميل والفرص المجاورة." },
    ],
  }),
  component: PipelineOppDetail,
});

function PipelineOppDetail() {
  const { oppId } = Route.useParams();
  const nav = useNavigate();
  const getWs = useServerFn(getOpportunityWorkspace);
  // On phones the three columns can't sit side by side, so one is shown at a time.
  const [mobileTab, setMobileTab] = useState<"chat" | "info" | "siblings">("chat");

  const qc = useQueryClient();
  // The board's filters (employee / department) are kept for this tab, so the «same stage» list matches what the board showed.
  const boardFilter = readBoardFilter();
  const wsQ = useQuery({
    queryKey: ["opp-workspace", oppId, boardFilter.ownerAgentId ?? "", boardFilter.departmentId ?? ""],
    queryFn: () => getWs({ data: { opportunityId: oppId, ...boardFilter } }),
    // Moving to another ticket keeps the page on screen (dimmed) until the new one arrives, instead of a blank «loading» page.
    placeholderData: (prev: any) => prev,
    staleTime: 15_000,
  });
  const switching = wsQ.isPlaceholderData;
  // The next ticket is fetched as soon as a finger or the mouse is on it, so opening it is instant.
  const getMerged = useServerFn(getMergedChatForOpportunity);
  const prefetchTicket = (id: string) => {
    void qc.prefetchQuery({
      queryKey: ["opp-workspace", id, boardFilter.ownerAgentId ?? "", boardFilter.departmentId ?? ""],
      queryFn: () => getWs({ data: { opportunityId: id, ...boardFilter } }),
      staleTime: 15_000,
    });
    void qc.prefetchQuery({
      queryKey: ["merged-chat", id],
      queryFn: () => getMerged({ data: { opportunityId: id } }),
      staleTime: 15_000,
    });
  };

  if (wsQ.isLoading) {
    return <div className="p-6 text-muted-foreground">جارٍ التحميل...</div>;
  }
  if (!wsQ.data) {
    return (
      <div className="p-6" dir="rtl">
        <p className="text-muted-foreground">الفرصة غير موجودة.</p>
        <Button variant="outline" className="mt-4" onClick={() => nav({ to: "/pipeline" })}>
          العودة للقمع
        </Button>
      </div>
    );
  }

  const ws = wsQ.data;

  return (
    // The key restarts the page state (drafts, replies) for each ticket, so nothing typed for one customer reaches another.
    <div key={oppId} className={cn("h-dvh flex flex-col min-h-0 transition-opacity", switching && "opacity-60 pointer-events-none")} dir="rtl">
      {/* Top bar */}
      <div className="border-b bg-card px-4 py-2 flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button variant="ghost" size="sm" onClick={() => nav({ to: "/pipeline" })}>
          <ArrowRight className="h-4 w-4 ml-1" /> القمع
        </Button>
        <div className="text-sm text-muted-foreground">/</div>
        <div className="font-semibold text-sm truncate max-w-[40%]">{ws.contact?.name ?? "—"}</div>
        {ws.opportunity.stage_name && (
          <Badge
            variant="outline"
            className="gap-1"
            style={{ borderColor: ws.opportunity.stage_color ?? undefined }}
          >
            <span
              className="w-2 h-2 rounded-full"
              style={{ background: ws.opportunity.stage_color ?? "#94a3b8" }}
            />
            {ws.opportunity.stage_name}
          </Badge>
        )}
        {ws.channel && (
          <Badge variant="secondary" className="gap-1 text-[10px]">
            <ChannelIcon channel={ws.channel} /> {ws.channel}
          </Badge>
        )}
        <div className="ms-auto flex flex-wrap items-center justify-end gap-2">
          <SyncHistoryButton oppId={oppId} />
          <CallButton iconOnly opportunityId={oppId} />
          <BookMeetingButton iconOnly opportunityId={oppId} ownerId={ws.owner?.id ?? null} contactId={ws.contact?.id ?? null} contactName={ws.contact?.name ?? null} />
          <MergeTicketButton oppId={oppId} contactName={ws.contact?.name ?? null} />
          <DeleteOpportunityButton oppId={oppId} contactName={ws.contact?.name ?? null} onDeleted={() => nav({ to: "/pipeline" })} />
        </div>
      </div>


      {/* Three-column layout (RTL): Siblings on right (first), Chat middle, Info on left (last) */}
      <div className="lg:hidden flex border-b bg-card text-sm">
        {([["chat", "المحادثة"], ["info", "المعلومات"], ["siblings", "نفس المرحلة"]] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setMobileTab(key)}
            className={cn(
              "flex-1 py-2 font-medium border-b-2 transition-colors",
              mobileTab === key ? "border-primary text-primary" : "border-transparent text-muted-foreground",
            )}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="flex-1 flex min-h-0">
        {/* Right column (first in RTL DOM order): siblings in same stage */}
        <SiblingsColumn
          currentId={oppId}
          siblings={ws.siblings}
          onPrefetch={prefetchTicket}
          stageName={ws.opportunity.stage_name}
          className={mobileTab === "siblings" ? "flex-1 w-full" : "hidden lg:block"}
        />

        {/* Middle: merged chat */}
        <div className={cn("flex-1 flex-col min-w-0 bg-muted/10 border-x", mobileTab === "chat" ? "flex" : "hidden lg:flex")}>
          <MergedChatPane opportunityId={oppId} contact={ws.contact} owner={ws.owner} />
        </div>

        {/* Left column (last in RTL DOM order): contact info + quick actions */}
        <ContactColumn ws={ws} oppId={oppId} className={mobileTab === "info" ? "flex-1 w-full" : "hidden lg:block"} />
      </div>
    </div>
  );
}

/* ------------------------ Channel Icon ------------------------ */

function ChannelIcon({ channel }: { channel: string | null }) {
  if (!channel) return null;
  const ch = channel.toLowerCase();
  if (ch.includes("whatsapp"))
    return <span className="text-emerald-600 text-[10px]">●</span>;
  if (ch.includes("meta") || ch.includes("facebook"))
    return <span className="text-blue-600 text-[10px]">●</span>;
  return <span className="text-slate-500 text-[10px]">●</span>;
}

/* ------------------------ Left: Contact + Actions ------------------------ */

function ContactColumn({ ws, oppId, className }: { ws: any; oppId: string; className?: string }) {
  const c = ws.contact;
  const o = ws.opportunity;
  const qc = useQueryClient();

  const listAgents = useServerFn(listMembers);
  const listDepts = useServerFn(listDepartments);
  const listPipes = useServerFn(listPipelines);
  const doQuickAssign = useServerFn(quickAssignOpportunity);
  const doMove = useServerFn(moveOpportunityToStage);
  const doNote = useServerFn(addOppNote);
  const doTag = useServerFn(addOppTag);
  const getNotes = useServerFn(listOppNotes);
  const doUpdate = useServerFn(updateOpportunity);

  // Reference data barely changes — cache it across tickets so re-opening a
  // ticket doesn't re-fetch members/departments/pipelines every time.
  const REF = { staleTime: 10 * 60 * 1000, gcTime: 30 * 60 * 1000, refetchOnWindowFocus: false } as const;
  const membersQ = useQuery({ queryKey: ["all-members"], queryFn: () => listAgents({ data: {} }), ...REF });
  const deptsQ = useQuery({ queryKey: ["departments"], queryFn: () => listDepts(), ...REF });
  const pipesQ = useQuery({ queryKey: ["pipelines"], queryFn: () => listPipes(), ...REF });
  const notesQ = useQuery({
    queryKey: ["opp-notes", oppId],
    queryFn: () => getNotes({ data: { opportunityId: oppId } }),
    staleTime: 60 * 1000,
  });


  const [noteBody, setNoteBody] = useState("");
  const [tagName, setTagName] = useState("");

  const stages = useMemo(() => {
    const p = (pipesQ.data ?? []).find((x: any) => x.id === (o as any).pipeline_id) ?? (pipesQ.data ?? [])[0];
    return p?.stages ?? [];
  }, [pipesQ.data, o]);

  const assignMut = useMutation({
    mutationFn: async (userId: string) =>
      doQuickAssign({ data: { opportunityId: oppId, toUserId: userId } }),
    onSuccess: () => {
      toast.success("تم الإسناد");
      qc.invalidateQueries({ queryKey: ["opp-workspace", oppId] });
      qc.invalidateQueries({ queryKey: ["pipeline-board"] });
      qc.invalidateQueries({ queryKey: ["merged-chat", oppId] });
    },
    onError: (e: any) => toast.error(e?.message ?? "فشل الإسناد"),
  });

  const moveMut = useMutation({
    mutationFn: (stageId: string) => doMove({ data: { opportunityId: oppId, stageId } }),
    onSuccess: () => {
      toast.success("تم تغيير المرحلة");
      qc.invalidateQueries({ queryKey: ["opp-workspace", oppId] });
      qc.invalidateQueries({ queryKey: ["pipeline-board"] });
    },
  });

  const noteMut = useMutation({
    mutationFn: () => doNote({ data: { opportunityId: oppId, body: noteBody } }),
    onSuccess: () => {
      setNoteBody("");
      qc.invalidateQueries({ queryKey: ["opp-notes", oppId] });
      toast.success("تمت إضافة الملاحظة");
    },
  });

  const tagMut = useMutation({
    mutationFn: () => doTag({ data: { opportunityId: oppId, name: tagName } }),
    onSuccess: () => {
      setTagName("");
      qc.invalidateQueries({ queryKey: ["opp-workspace", oppId] });
    },
  });

  return (
    <aside data-tour="tk-panel" className={cn("lg:w-[340px] shrink-0 overflow-y-auto bg-background p-4 space-y-4 border-r", className)}>
      {/* Quick actions bar */}
      <div className="grid grid-cols-2 gap-2">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button data-tour="tk-assign" size="sm" variant="default" className="gap-1">
              <UserPlus className="h-3.5 w-3.5" /> إسناد
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuLabel>اختر مندوب</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {(membersQ.data ?? []).map((m: any) => (
              <DropdownMenuItem key={m.id} onClick={() => assignMut.mutate(m.user_id)}>
                {m.profile_name ?? m.display_name ?? "—"}
              </DropdownMenuItem>
            ))}
            {(!membersQ.data || membersQ.data.length === 0) && (
              <div className="px-2 py-3 text-xs text-muted-foreground text-center">لا يوجد مناديب</div>
            )}
          </DropdownMenuContent>
        </DropdownMenu>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button data-tour="tk-stage" size="sm" variant="outline" className="gap-1">
              <Layers className="h-3.5 w-3.5" /> المرحلة
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuLabel>نقل إلى</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {stages.map((s: any) => (
              <DropdownMenuItem key={s.id} onClick={() => moveMut.mutate(s.id)}>
                <span className="w-2 h-2 rounded-full ml-2" style={{ background: s.color }} />
                {s.name}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button data-tour="tk-dept" size="sm" variant="outline" className="gap-1">
              <Building2 className="h-3.5 w-3.5" /> القسم
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>{ws.department?.name ?? "بدون قسم"}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={async () => {
                try {
                  await doUpdate({ data: { opportunityId: oppId, departmentId: null } as any });
                  toast.success("تم إزالة القسم");
                  qc.invalidateQueries({ queryKey: ["opp-workspace", oppId] });
                  qc.invalidateQueries({ queryKey: ["pipeline-board"] });
                } catch (e: any) {
                  toast.error(e?.message ?? "فشل");
                }
              }}
            >
              — بدون قسم —
            </DropdownMenuItem>
            {(deptsQ.data ?? []).map((d: any) => (
              <DropdownMenuItem
                key={d.id}
                onClick={async () => {
                  try {
                    await doUpdate({ data: { opportunityId: oppId, departmentId: d.id } as any });
                    toast.success(`تم تغيير القسم إلى ${d.name}`);
                    qc.invalidateQueries({ queryKey: ["opp-workspace", oppId] });
                    qc.invalidateQueries({ queryKey: ["pipeline-board"] });
                  } catch (e: any) {
                    toast.error(e?.message ?? "فشل تغيير القسم");
                  }
                }}
              >
                {d.name}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>

        <FilesPopover oppId={oppId} />
      </div>

      {/* Avatar / name header */}
      <div className="text-center pt-2">
        <Avatar className="h-16 w-16 mx-auto">
          {c?.avatar_url && <AvatarImage src={c.avatar_url} />}
          <AvatarFallback className="text-2xl">{(c?.name ?? "?").charAt(0).toUpperCase()}</AvatarFallback>
        </Avatar>
        <EditableName contactId={c?.id} initial={c?.name ?? ""} />
        {c?.phone && (
          <div className="text-xs text-muted-foreground font-mono mt-0.5" dir="ltr">
            +{String(c.phone).replace(/^\+/, "")}
          </div>
        )}
      </div>

      <Section title="بيانات الاتصال">
        <InfoRow icon={<Phone className="h-3.5 w-3.5" />} label="الهاتف" value={c?.phone ?? "—"} />
        <InfoRow icon={<Mail className="h-3.5 w-3.5" />} label="البريد" value={c?.email ?? "—"} />
        <InfoRow
          icon={<MapPin className="h-3.5 w-3.5" />}
          label="الموقع"
          value={[c?.city, c?.country].filter(Boolean).join("، ") || "—"}
        />
      </Section>

      <Section title="الفرصة">
        <InfoRow icon={<Tag className="h-3.5 w-3.5" />} label="المصدر" value={o.source ?? "—"} />
        <InfoRow
          icon={<DollarSign className="h-3.5 w-3.5" />}
          label="القيمة"
          value={o.value != null ? `${o.value} ${o.currency ?? ""}` : "—"}
        />
        <InfoRow
          icon={<Calendar className="h-3.5 w-3.5" />}
          label="افتُتحت"
          value={formatDate(o.opened_at)}
        />
        {ws.channel && <InfoRow icon={<MessageSquare className="h-3.5 w-3.5" />} label="القناة" value={ws.channel} />}
      </Section>

      <Section title="الفريق">
        <div className="flex items-center gap-2 text-xs">
          <Avatar className="h-6 w-6">
            {ws.owner?.avatar_url && <AvatarImage src={ws.owner.avatar_url} />}
            <AvatarFallback className="text-[10px]">
              {ws.owner?.name?.charAt(0) ?? "?"}
            </AvatarFallback>
          </Avatar>
          <span className="font-medium">{ws.owner?.name ?? "غير مسند"}</span>
        </div>
        <InfoRow icon={<Building2 className="h-3.5 w-3.5" />} label="القسم" value={ws.department?.name ?? "—"} />
      </Section>

      <Section title="التاغز">
        <div className="flex flex-wrap gap-1">
          {(ws.tags ?? []).map((t: any) => (
            <Badge key={t.id} variant="secondary" style={{ background: (t.color ?? "#94a3b8") + "22", color: t.color }}>
              {t.name}
            </Badge>
          ))}
        </div>
        <div className="flex gap-1 mt-2">
          <Input
            value={tagName}
            onChange={(e) => setTagName(e.target.value)}
            data-tour="tk-tags"
            placeholder="اسم التاغ"
            className="h-7 text-xs"
          />
          <Button validate size="sm" variant="outline" className="h-7" onClick={() => tagName.trim() && tagMut.mutate()}>
            +
          </Button>
        </div>
      </Section>

      <FilesGallery oppId={oppId} />

      <Section title="ملاحظات">
        <div className="space-y-2 max-h-64 overflow-y-auto">
          {(notesQ.data ?? []).map((n: any) => (
            <NoteItem key={n.id} oppId={oppId} note={n} className="text-xs bg-background rounded p-2 border" />
          ))}
          {(!notesQ.data || notesQ.data.length === 0) && (
            <div className="text-xs text-muted-foreground text-center py-2">لا يوجد</div>
          )}
        </div>
        <Textarea
          data-tour="tk-notes" required aria-label="الملاحظة" id="note-input"
          value={noteBody}
          onChange={(e) => setNoteBody(e.target.value)}
          placeholder="أضف ملاحظة..."
          rows={2}
          className="mt-2 text-xs"
        />
        <Button validate
          size="sm"
          className="mt-1 w-full"
          disabled={noteMut.isPending}
          onClick={() => noteMut.mutate()}
        >
          حفظ
        </Button>
      </Section>

      <Button data-tour="tk-full" asChild variant="outline" size="sm" className="w-full">
        <Link to="/opportunities/$oppId" params={{ oppId: o.id }}>
          عرض الفرصة الكاملة
        </Link>
      </Button>
    </aside>
  );
}

function EditableName({ contactId, initial }: { contactId?: string; initial: string }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(initial);
  const qc = useQueryClient();
  const upd = useServerFn(updateContactName);

  useEffect(() => setValue(initial), [initial]);

  const mut = useMutation({
    mutationFn: () => upd({ data: { contactId: contactId!, name: value } }),
    onSuccess: () => {
      setEditing(false);
      toast.success("تم تحديث الاسم");
      qc.invalidateQueries();
    },
    onError: (e: any) => toast.error(e?.message ?? "فشل"),
  });

  if (!contactId) return <div className="mt-3 font-semibold">{initial || "بدون اسم"}</div>;
  if (editing) {
    return (
      <div className="mt-3 flex gap-1 items-center">
        <Input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="h-7 text-sm"
          autoFocus
          onKeyDown={(e) => e.key === "Enter" && mut.mutate()}
        />
        <Button validate size="sm" className="h-7" onClick={() => mut.mutate()} disabled={mut.isPending}>
          <Check className="h-3 w-3" />
        </Button>
      </div>
    );
  }
  return (
    <button
      onClick={() => setEditing(true)}
      className="mt-3 font-semibold flex items-center gap-1 mx-auto hover:text-primary group"
    >
      {initial || "بدون اسم"}
      <Pencil className="h-3 w-3 opacity-40 group-hover:opacity-100" />
    </button>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">{title}</div>
      <div className="space-y-1 bg-muted/30 rounded-md p-2.5">{children}</div>
    </div>
  );
}

function InfoRow({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="text-muted-foreground">{icon}</span>
      <span className="text-muted-foreground w-14 shrink-0">{label}:</span>
      <span className="truncate font-medium">{value}</span>
    </div>
  );
}

function quotedPreviewText(snap: any): string {
  if (!snap) return "";
  if (snap.content) return String(snap.content).slice(0, 120);
  switch (snap.message_type) {
    case "image": return "📷 صورة";
    case "video": return "🎬 فيديو";
    case "audio": return "🎙️ رسالة صوتية";
    case "document": return `📎 ${snap.media_meta?.file_name ?? "ملف"}`;
    default: return "رسالة";
  }
}

const REACTION_EMOJIS = ["👍", "❤️", "😂", "😮", "😢", "🙏"] as const;

/* ------------------------ Middle: Merged Chat (all numbers → same contact) ------------------------ */

function MergedChatPane({
  opportunityId,
  contact,
  owner,
}: {
  opportunityId: string;
  contact: any;
  owner: any;
}) {
  const qc = useQueryClient();
  const fetchMerged = useServerFn(getMergedChatForOpportunity);
  const send = useServerFn(sendMessageFn);
  const doDeleteMsg = useServerFn(deleteMessageFn);
  const deleteMsgMut = useMutation({
    mutationFn: (messageId: string) => doDeleteMsg({ data: { messageId } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["merged-chat", opportunityId] }),
    onError: (e: any) => toast.error(e?.message ?? "فشل حذف الرسالة"),
  });
  const scrollRef = useRef<HTMLDivElement>(null);

  const { data } = useQuery({
    queryKey: ["merged-chat", opportunityId],
    queryFn: () => fetchMerged({ data: { opportunityId } }),
    // Realtime keeps this fresh; polling is only a safety net.
    refetchInterval: 20000,
    refetchOnWindowFocus: false,
    placeholderData: (prev: any) => prev,
  });

  const primarySessionId: string | null = data?.primary_session_id ?? null;
  const sessionIds: string[] = (data?.sessions ?? []).map((s: any) => s.id);
  useMarkRead(sessionIds, (data?.sessions ?? []).reduce((n: number, s: any) => n + Number(s.unread_count ?? 0), 0));

  useEffect(() => {
    if (sessionIds.length === 0) return;
    const ch = supabase
      .channel(`merged-${opportunityId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "msg_messages" },
        (payload: any) => {
          const sid = (payload.new ?? payload.old)?.session_id;
          if (sid && sessionIds.includes(sid)) {
            qc.invalidateQueries({ queryKey: ["merged-chat", opportunityId] });
          }
        },
      )
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [opportunityId, sessionIds.join("|"), qc]);

  const [text, setText] = useState("");
  const [isInternal, setIsInternal] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [replyTo, setReplyTo] = useState<any>(null);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const highlightTimer = useRef<number | null>(null);

  function jumpToMessage(id: string) {
    const el = document.getElementById(`msg-${id}`);
    if (!el) {
      toast.info("الرسالة الأصلية غير محمّلة في هذه الشاشة");
      return;
    }
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    setHighlightId(id);
    if (highlightTimer.current) window.clearTimeout(highlightTimer.current);
    highlightTimer.current = window.setTimeout(() => setHighlightId(null), 2200);
  }

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");

  // Emoji reactions + forwarding (WhatsApp-style).
  const [forwardId, setForwardId] = useState<string | null>(null);
  const doReact = useServerFn(reactToMessageFn);
  const reactMut = useMutation({
    mutationFn: (v: { messageId: string; emoji: string }) => doReact({ data: v }),
    onMutate: (v) => {
      qc.setQueryData(["merged-chat", opportunityId], (old: any) =>
        old
          ? {
              ...old,
              messages: (old.messages ?? []).map((m: any) =>
                m.id === v.messageId
                  ? {
                      ...m,
                      reactions: [
                        ...((m.reactions ?? []).filter((r: any) => !r?.__mine)),
                        ...(v.emoji ? [{ emoji: v.emoji, name: "أنت", __mine: true }] : []),
                      ],
                    }
                  : m,
              ),
            }
          : old,
      );
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["merged-chat", opportunityId] }),
    onError: (e: any) => {
      toast.error(e?.message ?? "فشل التفاعل");
      qc.invalidateQueries({ queryKey: ["merged-chat", opportunityId] });
    },
  });

  const doEditMsg = useServerFn(editMessageFn);
  const editMsgMut = useMutation({
    mutationFn: (v: { messageId: string; text: string }) => doEditMsg({ data: v }),
    onSuccess: () => {
      setEditingId(null);
      qc.invalidateQueries({ queryKey: ["merged-chat", opportunityId] });
    },
    onError: (e: any) => toast.error(e?.message ?? "فشل تعديل الرسالة"),
  });

  const sendFirst = useServerFn(sendFirstTicketMessage);
  const sendMut = useMutation({
    mutationFn: (payload: { text: string; isInternal: boolean; replyToMessageId?: string }) => {
      if (!primarySessionId) {
        // No chat yet: the first message starts it, from the owner's WhatsApp number.
        if (payload.isInternal) throw new Error("ابدأ المحادثة أولاً بإرسال رسالة للعميل");
        return sendFirst({ data: { opportunityId, text: payload.text } }).then((res: any) => {
          qc.invalidateQueries({ queryKey: ["merged-chat", opportunityId] });
          qc.invalidateQueries({ queryKey: ["opp-workspace", opportunityId] });
          return res;
        });
      }
      markSelfSend();
      return send({ data: { chatId: primarySessionId, text: payload.text, isInternal: payload.isInternal, replyToMessageId: payload.replyToMessageId } as any });
    },
    onMutate: async (payload) => {
      // No cancelQueries/await here: the optimistic bubble must appear in the
      // same frame the user hits Enter.
      const tmpId = `tmp-${Date.now()}`;
      const optimistic = {
        id: tmpId,
        session_id: primarySessionId,
        content: payload.text,
        message_type: "text",
        from_me: true,
        direction: "outbound",
        is_internal: payload.isInternal,
        status: "sending",
        created_at: new Date().toISOString(),
        _optimistic: true,
      };
      qc.setQueryData(["merged-chat", opportunityId], (old: any) =>
        old ? { ...old, messages: [...(old.messages ?? []), optimistic] } : old,
      );
      return { tmpId };
    },
    onSuccess: (res: any, _v, ctx) => {
      // Swap the placeholder for the persisted row instead of refetching.
      qc.setQueryData(["merged-chat", opportunityId], (old: any) =>
        old
          ? {
              ...old,
              messages: (old.messages ?? []).map((m: any) =>
                m.id === ctx?.tmpId ? { ...m, ...res, _optimistic: false, status: res?.status ?? "sent" } : m,
              ),
            }
          : old,
      );
    },
    onError: (e, _v, ctx) => {
      // Keep the bubble visible and mark it failed (do not roll it back).
      qc.setQueryData(["merged-chat", opportunityId], (old: any) =>
        old
          ? {
              ...old,
              messages: (old.messages ?? []).map((m: any) =>
                m.id === ctx?.tmpId ? { ...m, status: "failed", _optimistic: false } : m,
              ),
            }
          : old,
      );
      toast.error(e instanceof Error ? e.message : "فشل الإرسال");
    },

  });

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [data?.messages?.length]);

  const filteredMessages = useMemo(() => {
    if (!search.trim()) return data?.messages ?? [];
    const s = search.toLowerCase();
    return (data?.messages ?? []).filter((m: any) =>
      String(m.content ?? "").toLowerCase().includes(s)
    );
  }, [data?.messages, search]);

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {/* WhatsApp-style header with avatar/name/phone + agent badge */}
      <div className="border-b bg-card px-4 py-2.5 flex items-center gap-3">
        <Avatar className="h-10 w-10">
          {contact?.avatar_url && <AvatarImage src={contact.avatar_url} />}
          <AvatarFallback>{(contact?.name ?? "?").charAt(0).toUpperCase()}</AvatarFallback>
        </Avatar>
        <div className="flex-1 min-w-0">
          <div className="font-semibold text-sm truncate">{contact?.name ?? "—"}</div>
          {contact?.phone && (
            <div className="text-[11px] text-muted-foreground font-mono" dir="ltr">
              +{String(contact.phone).replace(/^\+/, "")}
            </div>
          )}
        </div>
        {owner && (
          <div className="flex items-center gap-1.5 bg-muted rounded-full pl-2 pr-1 py-0.5">
            <span className="text-[10px] text-muted-foreground">مسند إلى</span>
            <Avatar className="h-6 w-6">
              {owner.avatar_url && <AvatarImage src={owner.avatar_url} />}
              <AvatarFallback className="text-[9px]">{owner.name?.charAt(0) ?? "?"}</AvatarFallback>
            </Avatar>
            <span className="text-[11px] font-medium max-w-[80px] truncate">{owner.name}</span>
          </div>
        )}
        <Button data-tour="tk-search" variant="ghost" size="icon" className="h-8 w-8" onClick={() => setSearchOpen((v) => !v)}>
          <Search className="h-4 w-4" />
        </Button>
      </div>

      {searchOpen && (
        <div className="border-b bg-muted/20 px-3 py-2">
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث في الرسائل..."
            className="h-8"
            autoFocus
          />
        </div>
      )}

      {(data?.sessions ?? []).some((x: any) => x.account_status && x.account_status !== "connected") && (
        <div className="flex items-center gap-2 bg-red-50 text-red-700 border-b border-red-200 px-3 py-2 text-xs">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>واتساب غير مرتبط بهذا الرقم — الرسائل لن تصل حتى تعيد الربط من الإعدادات ← قنوات الواتساب.</span>
        </div>
      )}
      {(data?.sessions ?? []).some((x: any) => x.send_paused) && (
        <div className="flex items-center gap-2 bg-amber-50 text-amber-800 border-b border-amber-200 px-3 py-2 text-xs">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>الإرسال من هذا الرقم متوقف مؤقتاً لحمايته من الحظر.</span>
        </div>
      )}
      <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-2 bg-[#ece5dd]/30">
        {!data ? (
          <div className="text-center text-muted-foreground text-sm py-12">جارٍ التحميل...</div>
        ) : filteredMessages.length === 0 ? (
          <div className="text-center text-muted-foreground text-sm py-12">
            {search ? "لا يوجد نتائج" : "لا توجد رسائل بعد"}
          </div>
        ) : (
          filteredMessages.map((m: any, mi: number) => {
            const kind = m.message_type ?? "text";
            const isDeleted = m.status === "deleted";
            const hasMedia = !isDeleted && kind !== "text" && m.media_url;
            const newDay = dayKey(m.created_at) !== dayKey(filteredMessages[mi - 1]?.created_at);
            return (
            <Fragment key={m.id}>
            {newDay && (
              <div className="flex justify-center py-2">
                <span className="rounded-full bg-chat-in/90 px-3.5 py-1 text-[11px] font-medium text-chat-meta shadow-sm backdrop-blur">
                  {dayLabel(m.created_at)}
                </span>
              </div>
            )}
            <div
              id={`msg-${m.id}`}
              className={cn(
                "group flex items-center gap-1 rounded-lg transition-colors duration-500",
                m.from_me ? "justify-start" : "justify-end",
                highlightId === m.id && "bg-emerald-300/40 ring-2 ring-emerald-400"
              )}
            >

              {!m.is_internal && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button className="opacity-0 group-hover:opacity-100 transition p-1 rounded hover:bg-black/10">
                      <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="w-48" onCloseAutoFocus={(e) => e.preventDefault()}>
                    <DropdownMenuItem disabled><Info className="h-3.5 w-3.5 ml-2" /> معلومات الرسالة</DropdownMenuItem>
                    <DropdownMenuItem onClick={() => setReplyTo(m)}>
                      <Reply className="h-3.5 w-3.5 ml-2" /> رد
                    </DropdownMenuItem>
                    <div className="px-2 py-1.5">
                      <div className="flex items-center gap-1">
                        {REACTION_EMOJIS.map((emo) => {
                          const mine = (m.reactions ?? []).some((r: any) => (r?.__mine || r?.mine) && r?.emoji === emo);
                          return (
                            <button
                              key={emo}
                              type="button"
                              onClick={() => reactMut.mutate({ messageId: m.id, emoji: mine ? "" : emo })}
                              className={cn(
                                "h-7 w-7 rounded-full text-base leading-none hover:bg-muted transition",
                                mine && "bg-emerald-100 ring-1 ring-emerald-400",
                              )}
                            >
                              {emo}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <DropdownMenuSeparator />
                    {hasMedia && (
                      <DropdownMenuItem asChild>
                        <a href={m.media_url} download target="_blank" rel="noreferrer">
                          <Download className="h-3.5 w-3.5 ml-2" /> تنزيل
                        </a>
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuItem
                      disabled={isDeleted || String(m.id).startsWith("tmp-")}
                      onClick={() => setForwardId(m.id)}
                    >
                      <Forward className="h-3.5 w-3.5 ml-2" /> إعادة توجيه
                    </DropdownMenuItem>
                    <DropdownMenuItem disabled><Pin className="h-3.5 w-3.5 ml-2" /> تثبيت</DropdownMenuItem>
                    <DropdownMenuItem disabled><Star className="h-3.5 w-3.5 ml-2" /> إضافة للنجوم</DropdownMenuItem>
                    {m.from_me && !isDeleted && kind === "text" && (
                      <DropdownMenuItem onClick={() => { setEditingId(m.id); setEditingText(m.content ?? ""); }}>
                        <Pencil className="h-3.5 w-3.5 ml-2" /> تعديل
                      </DropdownMenuItem>
                    )}
                    {m.from_me && !isDeleted && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          className="text-red-600 focus:text-red-600"
                          onClick={() => {
                            if (confirm("حذف الرسالة من الطرفين؟")) deleteMsgMut.mutate(m.id);
                          }}
                        >
                          <TrashIcon className="h-3.5 w-3.5 ml-2" /> حذف
                        </DropdownMenuItem>
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
              <div
                className={cn(
                  "max-w-[70%] rounded-2xl px-3.5 py-2 text-sm shadow-sm",
                  isDeleted
                    ? "bg-red-50 text-red-600 italic border border-red-300"
                    : m.is_internal
                    ? "bg-amber-50 border border-amber-200 text-amber-900 rounded-md"
                    : m.from_me
                    ? "bg-emerald-600 text-white rounded-br-md"
                    : "bg-white border rounded-bl-md"
                )}
              >
                {isDeleted ? (
                  <div className="flex items-center gap-1 text-xs">
                    <TrashIcon className="h-3 w-3" /> تم حذف هذه الرسالة
                  </div>
                ) : (
                <>
                {m.reply_to_snapshot && (
                  <div
                    role={m.reply_to_message_id ? "button" : undefined}
                    onClick={() => m.reply_to_message_id && jumpToMessage(m.reply_to_message_id)}
                    className={cn(
                      "border-r-4 px-2 py-1 mb-1.5 rounded text-[11px] leading-tight",
                      m.reply_to_message_id && "cursor-pointer hover:opacity-80",
                      m.from_me ? "bg-white/15 border-white/60" : "bg-emerald-50 border-emerald-500"
                    )}
                  >
                    <div className={cn("font-semibold text-[10px] mb-0.5", m.from_me ? "text-white/90" : "text-emerald-700")}>
                      {m.reply_to_snapshot.from_me ? "أنت" : (contact?.name ?? "العميل")}
                    </div>
                    <div className={cn("truncate", m.from_me ? "text-white/80" : "text-muted-foreground")}>
                      {quotedPreviewText(m.reply_to_snapshot)}
                    </div>
                  </div>
                )}

                {m.is_internal && (
                  <div className="flex items-center gap-1 text-[10px] font-semibold mb-1 opacity-80">
                    <Lock className="h-2.5 w-2.5" /> ملاحظة داخلية للفريق
                  </div>
                )}
                {m.from_me && !m.is_internal && (m.agent?.name || m.account_name) && (
                  <div className="flex items-center gap-1 text-[10px] font-semibold mb-1 opacity-90">
                    {m.agent?.avatar_url && (
                      <img src={m.agent.avatar_url} alt="" className="h-3.5 w-3.5 rounded-full object-cover" />
                    )}
                    <span>{m.agent?.name ?? "المندوب"}</span>
                    {m.account_name && <span className="opacity-70">· {m.account_name}</span>}
                  </div>
                )}
                {!m.from_me && !m.is_internal && m.account_name && (
                  <div className="text-[10px] font-semibold mb-1 opacity-70 text-emerald-700">
                    وصلت على: {m.account_name}
                  </div>
                )}
                {hasMedia && kind === "image" && (
                  <a href={m.media_url} target="_blank" rel="noreferrer" className="block mb-1">
                    <img src={m.media_url} alt="" className="rounded-lg max-h-72 object-cover" />
                  </a>
                )}
                {hasMedia && kind === "video" && (
                  <video src={m.media_url} controls className="rounded-lg max-h-72 mb-1 w-full" />
                )}
                {hasMedia && kind === "audio" && (
                  <VoicePlayer src={m.media_url} fromMe={!!m.from_me} />
                )}
                {hasMedia && kind === "document" && (
                  <a
                    href={m.media_url}
                    target="_blank"
                    rel="noreferrer"
                    className={cn(
                      "flex items-center gap-2 rounded-lg px-2 py-1.5 mb-1 text-xs",
                      m.from_me ? "bg-emerald-700/40" : "bg-muted"
                    )}
                  >
                    <Paperclip className="h-4 w-4" />
                    <span className="truncate">{m.media_meta?.file_name ?? "ملف"}</span>
                  </a>
                )}
                {(() => {
                  const rich = asRich((m.media_meta as any)?.rich);
                  return rich ? <RichMessage rich={rich} /> : null;
                })()}
                {m.content && editingId !== m.id && !(m.media_meta as any)?.rich && (
                  <div className="whitespace-pre-wrap break-words">{m.content}</div>
                )}
                {editingId === m.id && (
                  <div className="flex items-center gap-1 my-1">
                    <Input
                      required aria-label="نص الرسالة" value={editingText}
                      onChange={(e) => setEditingText(e.target.value)}
                      autoFocus
                      className="h-8 text-sm text-foreground bg-background"
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && editingText.trim()) {
                          editMsgMut.mutate({ messageId: m.id, text: editingText.trim() });
                        }
                        if (e.key === "Escape") setEditingId(null);
                      }}
                    />
                    <Button validate
                      size="sm"
                      className="h-8"
                      disabled={editMsgMut.isPending}
                      onClick={() => editMsgMut.mutate({ messageId: m.id, text: editingText.trim() })}
                    >
                      حفظ
                    </Button>
                    <Button size="sm" variant="ghost" className="h-8" onClick={() => setEditingId(null)}>
                      إلغاء
                    </Button>
                  </div>
                )}
                <div
                  className={cn(
                    "text-[10px] mt-1 flex items-center gap-1 opacity-80",
                    !m.from_me && !m.is_internal && "text-muted-foreground"
                  )}
                >
                  <span>
                    {new Date(m.created_at).toLocaleTimeString("ar", { hour: "2-digit", minute: "2-digit" })}
                  </span>
                  {m.edited_at && <span className="opacity-70">· تم التعديل</span>}
                  {m.from_me &&
                    !m.is_internal &&
                    (m.status === "read" ? (
                      <CheckCheck className="h-3.5 w-3.5 text-[#53bdeb]" />
                    ) : m.status === "delivered" ? (
                      <CheckCheck className="h-3.5 w-3.5" />
                    ) : m.status === "failed" ? (
                      <span className="text-red-200 inline-flex items-center gap-1" title={friendlySendError((m.media_meta as any)?.send_error)}>
                        <AlertTriangle className="h-3 w-3" />
                        فشل
                      </span>
                    ) : m.status === "sending" || m.status === "queued" ? (
                      <Clock className="h-3 w-3" />
                    ) : (
                      <Check className="h-3.5 w-3.5" />
                    ))}

                </div>
                {m.from_me && !m.is_internal && m.status === "failed" && (
                  <div className="mt-1 text-[11px] text-red-100 bg-red-900/30 rounded px-1.5 py-0.5">
                    {friendlySendError((m.media_meta as any)?.send_error)}
                  </div>
                )}
                {Array.isArray(m.reactions) && m.reactions.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-1">
                    {Object.entries(
                      (m.reactions as any[]).reduce((acc: Record<string, number>, r: any) => {
                        if (r?.emoji) acc[r.emoji] = (acc[r.emoji] ?? 0) + 1;
                        return acc;
                      }, {}),
                    ).map(([emo, count]) => (
                      <button
                        key={emo}
                        type="button"
                        title={(m.reactions as any[]).filter((r: any) => r?.emoji === emo).map((r: any) => r?.name ?? "").join("، ")}
                        onClick={() => reactMut.mutate({ messageId: m.id, emoji: emo })}
                        className={cn(
                          "flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[11px] leading-none border",
                          m.from_me ? "bg-white/20 border-white/30" : "bg-white border-muted",
                        )}
                      >
                        <span>{emo}</span>
                        {(count as number) > 1 && <span className="opacity-80">{count as number}</span>}
                      </button>
                    ))}
                  </div>
                )}
                </>
                )}
              </div>
            </div>
            </Fragment>
            );
          })
        )}
      </div>

      <ChatComposer
        chatId={primarySessionId}
        text={text}
        setText={setText}
        isInternal={isInternal}
        setIsInternal={setIsInternal}
        replyTo={replyTo}
        onCancelReply={() => setReplyTo(null)}
        contactName={contact?.name ?? "العميل"}
        onSendText={() => {
          if (text.trim()) {
            const t = text.trim();
            const ii = isInternal;
            const rid = replyTo?.id && !String(replyTo.id).startsWith("tmp-") ? replyTo.id : undefined;
            setText("");
            setReplyTo(null);
            sendMut.mutate({ text: t, isInternal: ii, replyToMessageId: rid });
          }
        }}
        sending={sendMut.isPending}
        opportunityId={opportunityId}
      />

      <ForwardDialog
        open={Boolean(forwardId)}
        onOpenChange={(v) => !v && setForwardId(null)}
        messageId={forwardId}
      />
    </div>
  );
}

/* ------------------------ Composer with emoji / attachments / voice ------------------------ */

const COMMON_EMOJI = [
  "😀","😁","😂","🤣","😊","😍","😘","😉","😎","🤔",
  "😏","😐","😢","😭","😡","🥰","🤩","🤗","🙏","👍",
  "👎","👏","🙌","💪","🔥","💯","✨","🎉","❤️","💔",
  "💕","💖","😴","🤝","👋","🤷","🤦","🙋","✅","❌",
  "⏰","📞","📱","📩","📎","🎁","💰","🛒","🚀","🌟",
];

function ChatComposer({
  chatId,
  text,
  setText,
  isInternal,
  setIsInternal,
  onSendText,
  sending,
  opportunityId,
  replyTo,
  onCancelReply,
  contactName,
}: {
  chatId: string | null;
  text: string;
  setText: (v: string) => void;
  isInternal: boolean;
  setIsInternal: (v: boolean | ((p: boolean) => boolean)) => void;
  onSendText: () => void;
  sending: boolean;
  opportunityId: string;
  replyTo?: any;
  onCancelReply?: () => void;
  contactName?: string;
}) {
  const qc = useQueryClient();
  const sendMedia = useServerFn(sendMediaMessageFn);
  const createMediaUpload = useServerFn(createChatMediaUploadFn);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recSec, setRecSec] = useState(0);
  const mediaRecRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recTimerRef = useRef<number | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [previewItems, setPreviewItems] = useState<PreviewItem[]>([]);
  const [previewCaption, setPreviewCaption] = useState("");
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState<Record<string, number>>({});

  const mediaMut = useMutation({
    mutationFn: (payload: {
      kind: "image" | "video" | "audio" | "document";
      fileName: string;
      mimeType: string;
      base64?: string;
      storagePath?: string;
      caption?: string;
    }) => {
      if (!chatId) throw new Error("ابدأ المحادثة أولاً برسالة نصية، ثم أرسل الملفات.");
      markSelfSend();
      const rid = replyTo?.id && !String(replyTo.id).startsWith("tmp-") ? replyTo.id : undefined;
      return sendMedia({ data: { chatId, ...payload, replyToMessageId: rid } as any });
    },
    onSuccess: () => {
      onCancelReply?.();
      qc.invalidateQueries({ queryKey: ["merged-chat", opportunityId] });
    },
    onError: (e: any) => toast.error(e?.message ?? "فشل الإرسال"),
  });

  async function fileToBase64(file: Blob, onPct?: (p: number) => void): Promise<string> {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onprogress = (ev) => {
        if (ev.lengthComputable && onPct) onPct(Math.round((ev.loaded / ev.total) * 40));
      };
      r.onload = () => {
        onPct?.(40);
        const s = String(r.result ?? "");
        const i = s.indexOf(",");
        resolve(i >= 0 ? s.slice(i + 1) : s);
      };
      r.onerror = () => reject(r.error);
      r.readAsDataURL(file);
    });
  }

  function handleFileSelect(files: FileList | null) {
    if (!files || files.length === 0) return;
    const accepted: File[] = [];
    for (const file of Array.from(files)) {
      if (file.size > MAX_ATTACHMENT_BYTES) {
        toast.error(`${file.name}: الحد الأقصى ${MAX_ATTACHMENT_LABEL}`);
        continue;
      }
      accepted.push(file);
    }
    if (accepted.length === 0) return;
    setPreviewItems((prev) => [...prev, ...makeItems(accepted)]);
    setPreviewCaption((c) => c || text.trim());
    setText("");
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function closePreview() {
    setPreviewItems([]);
    setPreviewCaption("");
    setProgress({});
    setUploading(false);
    setTimeout(() => textareaRef.current?.focus(), 50);
  }

  // WhatsApp style: pressing send closes the preview at once and the files show in the chat as «sending»;
  // the upload and the send go on in the background and the refreshed chat replaces the placeholders.
  function setOptimisticStatus(tmpId: string, status: string) {
    qc.setQueryData(["merged-chat", opportunityId], (old: any) =>
      old ? { ...old, messages: (old.messages ?? []).map((m: any) => (m.id === tmpId ? { ...m, status } : m)) } : old,
    );
  }

  function deliverPreviewItem(item: PreviewItem, tmpId: string, caption: string | undefined) {
    setOptimisticStatus(tmpId, "sending");
    void (async () => {
      try {
        const direct = item.file.size > DIRECT_UPLOAD_OVER_BYTES;
        const storagePath = direct ? await uploadChatMediaDirect(createMediaUpload as any, chatId as string, item.file) : undefined;
        const base64 = direct ? undefined : await fileToBase64(item.file);
        await mediaMut.mutateAsync({
          kind: item.kind,
          fileName: item.file.name,
          mimeType: item.file.type || "application/octet-stream",
          base64,
          storagePath,
          caption,
        });
      } catch (e: any) {
        setOptimisticStatus(tmpId, "failed");
        toast.error(`${item.file.name}: ${e?.message ?? "فشل الإرسال"}`);
      }
    })();
  }

  function sendPreviewItems() {
    if (previewItems.length === 0) return;
    if (!chatId) {
      toast.error("ابدأ المحادثة أولاً برسالة نصية، ثم أرسل الملفات.");
      return;
    }
    const items = previewItems;
    const caption = previewCaption.trim() || undefined;
    closePreview();
    items.forEach((item, idx) => {
      const tmpId = `tmp-${Date.now()}-${idx}`;
      qc.setQueryData(["merged-chat", opportunityId], (old: any) =>
        old
          ? {
              ...old,
              messages: [
                ...(old.messages ?? []),
                {
                  id: tmpId,
                  session_id: chatId,
                  content: idx === 0 ? caption ?? null : null,
                  message_type: item.kind,
                  media_url: item.url,
                  media_meta: { file_name: item.file.name },
                  from_me: true,
                  direction: "outbound",
                  is_internal: false,
                  status: "sending",
                  created_at: new Date().toISOString(),
                  _optimistic: true,
                },
              ],
            }
          : old,
      );
      deliverPreviewItem(item, tmpId, idx === 0 ? caption : undefined);
    });
  }


  async function startRecording() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/webm")
        ? "audio/webm"
        : "audio/mp4";
      const rec = new MediaRecorder(stream, { mimeType: mime });
      chunksRef.current = [];
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      rec.onstop = async () => {
        const blob = new Blob(chunksRef.current, { type: mime });
        streamRef.current?.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        if (recTimerRef.current) window.clearInterval(recTimerRef.current);
        setRecSec(0);
        if (blob.size < 500) return;
        const base64 = await fileToBase64(blob);
        mediaMut.mutate({
          kind: "audio",
          fileName: `voice-${Date.now()}.webm`,
          mimeType: mime,
          base64,
        });
      };
      mediaRecRef.current = rec;
      rec.start();
      setRecording(true);
      recTimerRef.current = window.setInterval(() => setRecSec((s) => s + 1), 1000);
    } catch (e: any) {
      toast.error("تعذّر الوصول للميكروفون. تحقق من الأذونات.");
    }
  }

  function stopRecording(send = true) {
    const rec = mediaRecRef.current;
    if (!rec) return;
    if (!send) {
      chunksRef.current = [];
      rec.onstop = () => {
        streamRef.current?.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        if (recTimerRef.current) window.clearInterval(recTimerRef.current);
        setRecSec(0);
      };
    }
    rec.stop();
    setRecording(false);
  }

  // Keep the caret in the composer: focus on mount, when a reply is picked,
  // and right after sending so typing never requires a mouse click.
  // Radix restores focus to the dropdown trigger on close, so retry a few times.
  useEffect(() => {
    if (recording || previewItems.length > 0) return;
    const ids = [0, 60, 180].map((d) =>
      window.setTimeout(() => {
        const el = textareaRef.current;
        if (el && document.activeElement !== el) {
          el.focus();
          const len = el.value.length;
          el.setSelectionRange(len, len);
        }
      }, d)
    );
    return () => ids.forEach((i) => window.clearTimeout(i));
  }, [replyTo, chatId, recording, previewItems.length]);

  return (
    <>
    {previewItems.length > 0 && (
      <MediaPreviewDialog
        items={previewItems}
        setItems={setPreviewItems}
        caption={previewCaption}
        setCaption={setPreviewCaption}
        onCancel={closePreview}
        onSend={sendPreviewItems}
        sending={uploading}
        progress={progress}
        onAddMore={() => fileInputRef.current?.click()}
      />
    )}
    {replyTo && (

      <div className="px-3 py-2 border-t bg-muted/60 flex items-center gap-2">
        <div className="w-1 self-stretch bg-emerald-500 rounded" />
        <div className="flex-1 min-w-0">
          <div className="text-[11px] font-semibold text-emerald-700">
            رد على {replyTo.from_me ? "أنت" : (contactName ?? "العميل")}
          </div>
          <div className="text-xs truncate text-muted-foreground">
            {quotedPreviewText({
              content: replyTo.content,
              message_type: replyTo.message_type,
              media_meta: replyTo.media_meta,
            })}
          </div>
        </div>
        <Button type="button" variant="ghost" size="icon" className="h-7 w-7" onClick={onCancelReply}>
          <X className="h-4 w-4" />
        </Button>
      </div>
    )}
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSendText();
        requestAnimationFrame(() => textareaRef.current?.focus());
      }}
      className={cn(
        "p-3 pb-[calc(env(safe-area-inset-bottom)+64px)] lg:pb-3 border-t flex gap-2 items-end",
        isInternal ? "bg-amber-50/50" : "bg-card"
      )}
    >
      <input
        ref={fileInputRef}
        type="file"
        className="hidden"
        multiple
        accept="image/*,video/*,audio/*,application/pdf,.doc,.docx,.xls,.xlsx,.zip"
        onChange={(e) => handleFileSelect(e.target.files)}
      />

      <Button
        type="button"
        variant={isInternal ? "default" : "ghost"}
        size="icon"
        className={cn("h-9 w-9 shrink-0", isInternal && "bg-amber-500 hover:bg-amber-600")}
        onClick={() => setIsInternal((v) => !v)}
        title={isInternal ? "رسالة داخلية" : "رسالة للعميل"}
      >
        <Lock className="h-4 w-4" />
      </Button>

      <Popover open={emojiOpen} onOpenChange={setEmojiOpen}>
        <PopoverTrigger asChild>
          <Button data-tour="tk-emoji" type="button" variant="ghost" size="icon" className="h-9 w-9 shrink-0" title="إيموجي">
            <Smile className="h-4 w-4" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-64 p-2" side="top" align="start">
          <div className="grid grid-cols-8 gap-0.5 max-h-56 overflow-y-auto">
            {COMMON_EMOJI.map((e) => (
              <button
                key={e}
                type="button"
                className="text-xl hover:bg-muted rounded p-1"
                onClick={() => {
                  setText(text + e);
                  setEmojiOpen(false);
                }}
              >
                {e}
              </button>
            ))}
          </div>
        </PopoverContent>
      </Popover>

      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="h-9 w-9 shrink-0"
        onClick={() => fileInputRef.current?.click()}
        disabled={mediaMut.isPending || isInternal}
        data-tour="tk-attach"
        title="إرفاق ملف/صورة/فيديو"
      >
        <Paperclip className="h-4 w-4" />
      </Button>

      {recording ? (
        <div className="flex items-center gap-1 shrink-0">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-9 w-9 text-destructive"
            onClick={() => stopRecording(false)}
            title="إلغاء التسجيل"
          >
            <X className="h-4 w-4" />
          </Button>
          <div className="flex items-center gap-1.5 px-2 py-1.5 rounded-md bg-red-50 border border-red-200 text-red-700 text-xs">
            <span className="h-2 w-2 rounded-full bg-red-500 animate-pulse" />
            <span className="font-mono tabular-nums">
              {String(Math.floor(recSec / 60)).padStart(2, "0")}:{String(recSec % 60).padStart(2, "0")}
            </span>
          </div>
          <Button
            type="button"
            size="icon"
            className="h-9 w-9 bg-red-500 hover:bg-red-600"
            onClick={() => stopRecording(true)}
            data-tour="tk-send"
            title="إرسال"
          >
            <Send className="h-4 w-4" />
          </Button>
        </div>
      ) : (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-9 w-9 shrink-0"
          onClick={startRecording}
          disabled={mediaMut.isPending || isInternal}
          data-tour="tk-mic"
          title="تسجيل رسالة صوتية"
        >
          <Mic className="h-4 w-4" />
        </Button>
      )}

      <Textarea
        ref={textareaRef}
        value={text}
        autoFocus
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            onSendText();
            requestAnimationFrame(() => textareaRef.current?.focus());
          }
        }}
        rows={1}
        placeholder={
          recording
            ? "جارٍ التسجيل..."
            : isInternal
            ? "ملاحظة داخلية لن يراها العميل..."
            : "اكتب رسالة..."
        }
        disabled={recording}
        className="min-h-9 max-h-32 resize-none"
      />
      <Button
        type="submit"
        size="icon"
        disabled={!text.trim() || recording}
        className="h-9 w-9 shrink-0"
      >
        <Send className="h-4 w-4" />
      </Button>

    </form>
    </>
  );
}

/* ------------------------ Right: Siblings ------------------------ */

function SiblingsColumn({
  currentId,
  siblings,
  stageName,
  className,
  onPrefetch,
}: {
  currentId: string;
  siblings: any[];
  stageName: string | null;
  className?: string;
  onPrefetch?: (id: string) => void;
}) {
  const position = siblings.findIndex((s) => s.id === currentId) + 1;
  // Keep the open ticket in view, so it is clear where you are in the list.
  const currentRef = useRef<HTMLAnchorElement | null>(null);
  useEffect(() => {
    currentRef.current?.scrollIntoView({ block: "center" });
  }, [currentId, siblings.length]);
  return (
    <aside className={cn("lg:w-[280px] shrink-0 overflow-y-auto bg-slate-50 dark:bg-slate-900/40 border-l", className)}>
      <div className="border-b bg-slate-100 dark:bg-slate-900/70 px-3 py-2.5 sticky top-0 z-10">
        <div className="text-xs text-muted-foreground">فرص نفس المرحلة</div>
        <div className="text-sm font-semibold flex items-center gap-2">
          {stageName ?? "—"} <Badge variant="secondary">{siblings.length}</Badge>
          {position > 0 && <span className="text-xs font-normal text-muted-foreground">أنت عند {position} من {siblings.length}</span>}
        </div>
      </div>
      {siblings.length === 0 ? (
        <div className="p-6 text-center text-xs text-muted-foreground">لا توجد فرص أخرى في هذه المرحلة.</div>
      ) : (
        <div className="p-2 space-y-1.5">
          {siblings.map((s) => (
            <Link
              key={s.id}
              ref={s.id === currentId ? currentRef : undefined}
              to="/pipeline/$oppId"
              params={{ oppId: s.id }}
              onPointerEnter={() => s.id !== currentId && onPrefetch?.(s.id)}
              onTouchStart={() => s.id !== currentId && onPrefetch?.(s.id)}
              className={cn(
                "flex items-center gap-2.5 rounded-md border p-2.5 transition-colors bg-white dark:bg-slate-800/60",
                "hover:border-primary/50 hover:shadow-sm",
                s.id === currentId && "border-primary ring-1 ring-primary bg-primary/5"
              )}
            >
              <Avatar className="h-9 w-9 shrink-0">
                {s.contact_avatar && <AvatarImage src={s.contact_avatar} />}
                <AvatarFallback className="text-xs">{(s.contact_name ?? "?").charAt(0).toUpperCase()}</AvatarFallback>
              </Avatar>
              <div className="min-w-0 flex-1">
                <div className="font-medium text-sm truncate">{s.contact_name}</div>
                <div className="mt-1 flex items-center gap-2 flex-wrap text-[11px] text-muted-foreground">
                  {s.owner_name ? (
                    <Badge variant="secondary" className="text-[10px]">{s.owner_name}</Badge>
                  ) : (
                    <Badge variant="outline" className="text-[10px]">غير مسند</Badge>
                  )}
                  {s.source && <span>· {s.source}</span>}
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}
    </aside>
  );
}

/* ------------------------ Inline files popover ------------------------ */

function FilesPopover({ oppId }: { oppId: string }) {
  const qc = useQueryClient();
  const doList = useServerFn(listFiles);
  const doUploadUrl = useServerFn(createUploadUrl);
  const doRegister = useServerFn(registerFile);
  const doDelete = useServerFn(deleteFile);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  const filesQ = useQuery({
    queryKey: ["opp-files", oppId],
    queryFn: () => doList({ data: { entityType: "opportunity", entityId: oppId } }),
  });

  async function handleUpload(file: File) {
    setUploading(true);
    try {
      const up: any = await doUploadUrl({
        data: { entityType: "opportunity", entityId: oppId, fileName: file.name },
      });
      if (!up?.path || !up?.token) throw new Error("فشل تجهيز رابط الرفع");
      const { error: upErr } = await supabase.storage
        .from("crm-files")
        .uploadToSignedUrl(up.path, up.token, file, {
          contentType: file.type || "application/octet-stream",
          upsert: false,
        });
      if (upErr) throw new Error(upErr.message || "فشل رفع الملف");
      await doRegister({
        data: {
          entityType: "opportunity",
          entityId: oppId,
          storagePath: up.path,
          fileName: file.name,
          mimeType: file.type || undefined,
          sizeBytes: file.size,
        },
      });
      toast.success("تم رفع الملف");
      qc.invalidateQueries({ queryKey: ["opp-files", oppId] });
    } catch (e: any) {
      toast.error(e?.message ?? "فشل الرفع");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }


  const delMut = useMutation({
    mutationFn: (fileId: string) => doDelete({ data: { fileId } }),
    onSuccess: () => {
      toast.success("تم الحذف");
      qc.invalidateQueries({ queryKey: ["opp-files", oppId] });
    },
    onError: (e: any) => toast.error(e?.message ?? "فشلت الأرشفة"),
  });

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" className="gap-1">
          <Paperclip className="h-3.5 w-3.5" /> ملفات
          {filesQ.data && filesQ.data.length > 0 && (
            <Badge variant="secondary" className="text-[10px] mr-1">{filesQ.data.length}</Badge>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-3" dir="rtl">
        <div className="flex items-center justify-between mb-2">
          <div className="text-sm font-semibold">ملفات الفرصة</div>
          <input
            ref={fileInputRef}
            type="file"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleUpload(f);
            }}
          />
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
          >
            {uploading ? "جارٍ الرفع..." : "+ رفع"}
          </Button>
        </div>
        <div className="max-h-72 overflow-y-auto space-y-1.5">
          {filesQ.isLoading ? (
            <div className="text-xs text-muted-foreground text-center py-3">جارٍ التحميل...</div>
          ) : !filesQ.data || filesQ.data.length === 0 ? (
            <div className="text-xs text-muted-foreground text-center py-3">لا توجد ملفات</div>
          ) : (
            filesQ.data.map((f: any) => (
              <div key={f.id} className="flex items-center gap-2 text-xs bg-muted/40 rounded p-2 border">
                <Paperclip className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                <div className="flex-1 min-w-0">
                  <div className="truncate font-medium">{f.file_name}</div>
                  <div className="text-[10px] text-muted-foreground">
                    {f.size_bytes ? `${Math.round(f.size_bytes / 1024)} KB` : ""}
                  </div>
                </div>
                {f.signed_url && (
                  <a
                    href={f.signed_url}
                    target="_blank"
                    rel="noreferrer"
                    className="p-1 hover:bg-background rounded"
                    title="تنزيل"
                  >
                    <Download className="h-3.5 w-3.5" />
                  </a>
                )}
                <button
                  onClick={() => delMut.mutate(f.id)}
                  className="p-1 hover:bg-background rounded text-destructive"
                  title="حذف"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/* ------------------------ Files gallery (thumbnails + preview) ------------------------ */

function fileKindOf(mime?: string | null, name?: string | null): "image" | "video" | "audio" | "pdf" | "other" {
  const m = (mime ?? "").toLowerCase();
  const n = (name ?? "").toLowerCase();
  if (m.startsWith("image/") || /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/.test(n)) return "image";
  if (m.startsWith("video/") || /\.(mp4|webm|mov|mkv)$/.test(n)) return "video";
  if (m.startsWith("audio/") || /\.(mp3|wav|ogg|m4a|aac)$/.test(n)) return "audio";
  if (m === "application/pdf" || /\.pdf$/.test(n)) return "pdf";
  return "other";
}

function FilesGallery({ oppId }: { oppId: string }) {
  const doList = useServerFn(listFiles);
  const filesQ = useQuery({
    queryKey: ["opp-files", oppId],
    queryFn: () => doList({ data: { entityType: "opportunity", entityId: oppId } }),
  });
  const [preview, setPreview] = useState<any | null>(null);

  const files: any[] = filesQ.data ?? [];

  return (
    <div>
      <div className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider mb-1.5 flex items-center justify-between">
        <span>الملفات</span>
        {files.length > 0 && <span className="text-[10px] normal-case tracking-normal">{files.length}</span>}
      </div>
      <div className="bg-muted/30 rounded-md p-2.5">
        {filesQ.isLoading ? (
          <div className="text-xs text-muted-foreground text-center py-2">جارٍ التحميل...</div>
        ) : files.length === 0 ? (
          <div className="text-xs text-muted-foreground text-center py-2">لا توجد ملفات — استخدم زر «ملفات» بالأعلى للرفع</div>
        ) : (
          <div className="grid grid-cols-3 gap-1.5">
            {files.map((f) => {
              const kind = fileKindOf(f.mime_type, f.file_name);
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setPreview(f)}
                  className="group aspect-square rounded-md border bg-background overflow-hidden relative flex items-center justify-center hover:ring-2 hover:ring-primary/40 transition"
                  title={f.file_name}
                >
                  {kind === "image" && f.signed_url ? (
                    <img src={f.signed_url} alt={f.file_name} className="w-full h-full object-cover" />
                  ) : kind === "video" && f.signed_url ? (
                    <>
                      <video src={f.signed_url} className="w-full h-full object-cover" muted />
                      <FileVideo className="h-5 w-5 absolute text-white drop-shadow" />
                    </>
                  ) : (
                    <div className="flex flex-col items-center gap-1 p-1 text-muted-foreground">
                      {kind === "audio" ? (
                        <FileAudio className="h-6 w-6" />
                      ) : kind === "pdf" ? (
                        <FileText className="h-6 w-6" />
                      ) : (
                        <FileIcon className="h-6 w-6" />
                      )}
                      <span className="text-[9px] truncate w-full text-center leading-tight">
                        {f.file_name}
                      </span>
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <Dialog open={!!preview} onOpenChange={(o) => !o && setPreview(null)}>
        <DialogContent className="max-w-3xl" dir="rtl">
          <DialogHeader>
            <DialogTitle className="truncate text-sm">{preview?.file_name}</DialogTitle>
          </DialogHeader>
          {preview && (() => {
            const kind = fileKindOf(preview.mime_type, preview.file_name);
            const url = preview.signed_url;
            if (!url) return <div className="text-sm text-muted-foreground text-center py-8">لا يمكن المعاينة</div>;
            if (kind === "image") return <img src={url} alt={preview.file_name} className="w-full max-h-[70vh] object-contain rounded" />;
            if (kind === "video") return <video src={url} controls className="w-full max-h-[70vh] rounded" />;
            if (kind === "audio") return <audio src={url} controls className="w-full" />;
            if (kind === "pdf") return <iframe src={url} className="w-full h-[70vh] rounded border" title={preview.file_name} />;
            return (
              <div className="text-sm text-center py-8">
                لا تتوفر معاينة لهذا النوع.
                <div className="mt-3">
                  <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary underline">
                    <Download className="h-4 w-4" /> تنزيل
                  </a>
                </div>
              </div>
            );
          })()}
          {preview?.signed_url && (
            <div className="flex justify-end">
              <a
                href={preview.signed_url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
              >
                <Download className="h-3.5 w-3.5" /> تنزيل
              </a>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

/* ------------------------ Delete Opportunity ------------------------ */

function DeleteOpportunityButton({
  oppId,
  contactName,
  onDeleted,
}: {
  oppId: string;
  contactName: string | null;
  onDeleted: () => void;
}) {
  // All three hooks must run on every render: chaining them with «||» skips some once the first is true,
  // which changes the hook count when permissions finish loading and crashes the page (React error 311).
  const canDeleteA = usePermission("crm.opportunities.delete");
  const canDeleteB = usePermission("opportunities.delete");
  const canDeleteC = usePermission("opportunities.manage");
  const canDelete = canDeleteA || canDeleteB || canDeleteC;
  const qc = useQueryClient();
  const doDelete = useServerFn(softDeleteOpportunity);
  const [open, setOpen] = useState(false);
  const mut = useMutation({
    mutationFn: () => doDelete({ data: { opportunityId: oppId } }),
    onSuccess: () => {
      toast.success("تمت أرشفة التذكرة");
      qc.invalidateQueries({ queryKey: ["pipeline-board"] });
      setOpen(false);
      onDeleted();
    },
    onError: (e: any) => toast.error(e?.message ?? "فشل الحذف"),
  });
  if (!canDelete) return null;
  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger asChild>
        <Button variant="ghost" size="icon" className="h-9 w-9 text-destructive hover:bg-destructive/10" aria-label="أرشفة" title="أرشفة">
          <Archive className="h-4 w-4" />
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent dir="rtl">
        <AlertDialogHeader>
          <AlertDialogTitle>أرشفة التذكرة؟</AlertDialogTitle>
          <AlertDialogDescription>
            ستُنقل تذكرة {contactName ? `"${contactName}"` : "هذه"} إلى الأرشيف ويمكن استعادتها لاحقًا.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>إلغاء</AlertDialogCancel>
          <AlertDialogAction
            onClick={(e) => {
              e.preventDefault();
              mut.mutate();
            }}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >
            تأكيد الأرشفة
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/* ------------------------ Sync WhatsApp History ------------------------ */

/** Merges another ticket (e.g. the same customer who wrote from a hidden WhatsApp id) into this one. */
function MergeTicketButton({ oppId, contactName }: { oppId: string; contactName: string | null }) {
  const canA = usePermission("crm.opportunities.delete");
  const canB = usePermission("opportunities.delete");
  const canC = usePermission("opportunities.manage");
  const qc = useQueryClient();
  const doSearch = useServerFn(searchTicketsForMerge);
  const doMerge = useServerFn(mergeTickets);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  const [picked, setPicked] = useState<{ id: string; name: string } | null>(null);
  useEffect(() => {
    const t = window.setTimeout(() => setTerm(q.trim()), 300);
    return () => window.clearTimeout(t);
  }, [q]);
  const found = useQuery({
    queryKey: ["merge-search", oppId, term],
    queryFn: () => doSearch({ data: { q: term, excludeId: oppId } }),
    enabled: open && term.length >= 2,
  });
  const mut = useMutation({
    mutationFn: () => doMerge({ data: { keepId: oppId, dropId: picked!.id } }),
    onSuccess: (r: any) => {
      toast.success(`تم الدمج: نُقلت ${r?.sessions_moved ?? 0} محادثة و${r?.numbers_moved ?? 0} رقم`);
      setOpen(false);
      setPicked(null);
      setQ("");
      qc.invalidateQueries();
    },
    onError: (e: any) => toast.error(e?.message ?? "فشل الدمج"),
  });
  if (!(canA || canB || canC)) return null;
  return (
    <>
      <Button variant="ghost" size="icon" className="h-9 w-9" aria-label="دمج مع تذكرة أخرى" title="دمج مع تذكرة أخرى" onClick={() => setOpen(true)}>
        <Merge className="h-4 w-4" />
      </Button>
      <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (!v) { setPicked(null); setQ(""); } }}>
        <DialogContent dir="rtl" className="max-w-md">
          <DialogHeader>
            <DialogTitle>دمج مع تذكرة أخرى</DialogTitle>
          </DialogHeader>
          {!picked ? (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">ابحث عن التذكرة المكررة (باسم العميل أو رقمه). محادثاتها وأرقامها تنتقل لهذه التذكرة ({contactName ?? "—"}).</p>
              <Input autoFocus placeholder="اسم العميل أو رقمه" value={q} onChange={(e) => setQ(e.target.value)} />
              <div className="max-h-64 space-y-1.5 overflow-y-auto">
                {term.length >= 2 && found.isLoading && <div className="py-4 text-center text-xs text-muted-foreground">جارٍ البحث...</div>}
                {term.length >= 2 && !found.isLoading && (found.data ?? []).length === 0 && <div className="py-4 text-center text-xs text-muted-foreground">ما في نتائج</div>}
                {(found.data ?? []).map((t: any) => (
                  <button key={t.id} type="button" onClick={() => setPicked({ id: t.id, name: t.name })} className="block w-full rounded-md border p-2.5 text-right hover:border-primary/50">
                    <div className="truncate text-sm font-medium">{t.name}</div>
                    <div className="text-[11px] text-muted-foreground">{[t.source, t.opened_at ? formatDate(t.opened_at) : null].filter(Boolean).join(" · ")}</div>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <p className="text-sm leading-6">
                سيتم نقل محادثات وأرقام <b>{picked.name}</b> إلى هذه التذكرة (<b>{contactName ?? "—"}</b>)، ثم تُؤرشف تذكرة «{picked.name}». تقدر ترجّعها من الأرشيف.
              </p>
              <div className="flex gap-2">
                <Button onClick={() => mut.mutate()} disabled={mut.isPending}>{mut.isPending ? "جارٍ الدمج..." : "تأكيد الدمج"}</Button>
                <Button variant="outline" onClick={() => setPicked(null)} disabled={mut.isPending}>رجوع</Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function SyncHistoryButton({ oppId }: { oppId: string }) {
  const qc = useQueryClient();
  const doSync = useServerFn(syncOpportunityHistory);
  const mut = useMutation({
    mutationFn: () => doSync({ data: { opportunityId: oppId, limit: 200 } }),
    onSuccess: (res: any) => {
      const n = res?.synced ?? 0;
      toast.success(n > 0 ? `تمت مزامنة ${n} رسالة` : "لا توجد رسائل جديدة");
      qc.invalidateQueries({ queryKey: ["merged-chat", oppId] });
      qc.invalidateQueries({ queryKey: ["opp-workspace", oppId] });
    },
    onError: (e: any) => toast.error(e?.message ?? "فشل المزامنة"),
  });
  return (
    <Button validate
      variant="ghost"
      size="icon"
      className="h-9 w-9"
      aria-label="مزامنة"
      disabled={mut.isPending}
      onClick={() => mut.mutate()}
      data-tour="tk-sync"
      title="جلب سجل الرسائل من واتساب"
    >
      <RefreshCw className={cn("h-4 w-4", mut.isPending && "animate-spin")} />
    </Button>
  );
}

