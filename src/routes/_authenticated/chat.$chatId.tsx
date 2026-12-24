import { RichMessage } from "@/components/chat/rich-message";
import { asRich } from "@/modules/messaging/rich";
import { dayKey, dayLabel } from "@/lib/chat-day";
import { BookMeetingButton } from "@/components/calendar/book-meeting-button";
import { CallButton } from "@/components/calls/call-button";
import {
  Link,
  createFileRoute,
} from "@tanstack/react-router";

import {
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";

import {
  useServerFn,
} from "@tanstack/react-start";

import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import type {
  ReactNode,
} from "react";

import {
  ChevronDown,
  ArrowRight,
  Building2,
  Check,
  CheckCheck,
  Clock,
  FileText,
  Forward,
  Info,
  Mic,
  Paperclip,
  Plus,
  Reply,
  Send,
  ShieldCheck,
  Wallet,
  Smile,
  User2,
  UserPlus,
  X,
  Zap,
} from "lucide-react";
import { getMyChatMeta, setChatFlags } from "@/modules/messaging/chat-lists.functions";
import { formatMoney } from "@/modules/crm/board-money";

import { toast } from "@/lib/toast";

import {
  getChatWithMessages,
  sendMessageFn,
  listChatTextTemplates,
  sendMediaMessageFn,
  createChatMediaUploadFn,
} from "@/modules/messaging";
import { useMarkRead } from "@/hooks/use-mark-read";
import { friendlySendError } from "@/modules/messaging/send-error";
import { DIRECT_UPLOAD_OVER_BYTES, MAX_ATTACHMENT_BYTES, MAX_ATTACHMENT_LABEL, uploadChatMediaDirect } from "@/components/chat/direct-media-upload";
import { ForwardDialog } from "@/components/chat/forward-dialog";
import { getInstagramWindowFn } from "@/modules/channels/instagram/instagram.functions";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { MediaPreviewDialog, makeItems, type PreviewItem } from "@/components/chat/media-preview-dialog";

import {
  getOpportunityByChat,
  STAGE_LABEL_AR,
} from "@/modules/crm";

import {
  useChatSignals,
} from "@/components/chat/use-chat-signals";

import { ContactInfoPage } from "@/components/chat/contact-info-page";
import { ChatHeaderActions } from "@/components/chat/chat-header-actions";
import { VoicePlayer } from "@/components/chat/voice-player";
import { MissingMedia } from "@/components/chat/missing-media";
import { HoldMicButton, IDLE_HOLD, type HoldState } from "@/components/chat/hold-mic-button";
import { useVoiceRecorder } from "@/components/chat/use-voice-recorder";
import { clock, recordingFileName } from "@/lib/voice-recording";

import {
  Button,
} from "@/components/ui/button";

import {
  Textarea,
} from "@/components/ui/textarea";

import {
  StageBadge,
} from "@/components/crm/stage-badge";

import {
  OpportunityPanel,
} from "@/components/crm/opportunity-panel";

import {
  ProductPickerDialog,
} from "@/components/commerce/product-picker-dialog";

import {
  ChatOrderDialog,
} from "@/components/commerce/chat-order-dialog";

import {
  cn,
} from "@/lib/utils";

export const Route =
  createFileRoute(
    "/_authenticated/chat/$chatId",
  )({
    validateSearch: (s: Record<string, unknown>) => ({ info: s.info ? 1 : undefined }) as { info?: 1 },
    component: ChatView,
  });

type MessageRow = {
  id: string;
  from_me: boolean;
  content: string | null;
  status: string;
  created_at: string;
  message_type?: string;
  media_url?: string | null;
  media_meta?: { file_name?: string | null; send_error?: string | null; rich?: unknown } | null;
};

/** What a media message is called when its file is not available (so a bubble is never just a time). */
const MEDIA_LABELS: Record<string, string> = { audio: "🎙️ رسالة صوتية", video: "🎬 فيديو", image: "📷 صورة", document: "📎 ملف", sticker: "ملصق" };

function ChatView() {
  const { chatId } =
    Route.useParams();

  const qc =
    useQueryClient();

  const fetchChat =
    useServerFn(
      getChatWithMessages,
    );

  const fetchOpp =
    useServerFn(
      getOpportunityByChat,
    );

  const send =
    useServerFn(
      sendMessageFn,
    );

  const sendMedia = useServerFn(sendMediaMessageFn);
  const createMediaUpload = useServerFn(createChatMediaUploadFn);
  const [selectedMessage, setSelectedMessage] = useState<MessageRow | null>(null);
  const [replyMessage, setReplyMessage] = useState<MessageRow | null>(null);
  const [forwardOpen, setForwardOpen] = useState(false);
  const [toolbarPanel, setToolbarPanel] = useState<"templates" | "quick" | "emoji" | null>(null);
  const fetchTemplates = useServerFn(listChatTextTemplates);
  const templatesQ = useQuery({ queryKey: ["chat-text-templates"], queryFn: () => fetchTemplates(), enabled: toolbarPanel === "templates" });
  useEffect(() => { setSelectedMessage(null); setReplyMessage(null); setForwardOpen(false); setToolbarPanel(null); }, [chatId]);
  function pickMessage(action: "reply" | "forward") {
    if (!selectedMessage) { toast.error("اختر رسالة من المحادثة أولًا"); return; }
    if (action === "reply") setReplyMessage(selectedMessage);
    else setForwardOpen(true);
  }
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [previewItems, setPreviewItems] = useState<PreviewItem[]>([]);
  const [previewCaption, setPreviewCaption] = useState("");
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState<Record<string, number>>({});

  function chooseFiles(files: FileList | null) {
    if (!files) return;
    const accepted = Array.from(files).filter((file) => {
      if (file.size <= MAX_ATTACHMENT_BYTES) return true;
      toast.error(`${file.name}: الحد الأقصى ${MAX_ATTACHMENT_LABEL}`);
      return false;
    });
    if (accepted.length) setPreviewItems((current) => [...current, ...makeItems(accepted)]);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  // WhatsApp style: pressing send closes the preview at once and the files show in the chat as «sending»;
  // the upload and the send continue in the background and the server copy replaces the placeholder.
  const mediaRetry = useRef(new Map<string, () => void>());

  function deliverAttachment(item: PreviewItem, pendingId: string, caption: string | undefined, replyId: string | undefined) {
    setPending((cur) => cur.map((m) => (m.id === pendingId ? { ...m, status: "sending" } : m)));
    void (async () => {
      try {
        const direct = item.file.size > DIRECT_UPLOAD_OVER_BYTES;
        const storagePath = direct ? await uploadChatMediaDirect(createMediaUpload as any, chatId, item.file) : undefined;
        const base64 = direct
          ? undefined
          : await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onerror = () => reject(reader.error);
              reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
              reader.readAsDataURL(item.file);
            });
        await sendMedia({ data: {
          chatId,
          kind: item.kind,
          fileName: item.file.name,
          mimeType: item.file.type || "application/octet-stream",
          base64,
          storagePath,
          caption,
          replyToMessageId: replyId,
        } });
        mediaRetry.current.delete(pendingId);
        await qc.invalidateQueries({ queryKey: ["chat", chatId] });
        setPending((cur) => cur.filter((m) => m.id !== pendingId));
        qc.invalidateQueries({ queryKey: ["chats-enriched"] });
      } catch (error) {
        setPending((cur) => cur.map((m) => (m.id === pendingId ? { ...m, status: "failed" } : m)));
        toast.error(error instanceof Error ? error.message : "فشل إرسال المرفق");
      }
    })();
  }

  function sendAttachments() {
    if (previewItems.length === 0) return;
    const items = previewItems;
    const caption = previewCaption.trim() || undefined;
    const replyId = replyMessage?.id && !String(replyMessage.id).startsWith("pending-") ? replyMessage.id : undefined;
    setPreviewItems([]);
    setPreviewCaption("");
    setReplyMessage(null);
    setProgress({});
    items.forEach((item, idx) => {
      const pendingId = `pending-${crypto.randomUUID()}`;
      const itemCaption = idx === 0 ? caption : undefined;
      setPending((cur) => [
        ...cur,
        {
          id: pendingId,
          from_me: true,
          content: itemCaption ?? null,
          status: "sending",
          created_at: new Date().toISOString(),
          message_type: item.kind,
          media_url: item.url,
          media_meta: { file_name: item.file.name },
        },
      ]);
      mediaRetry.current.set(pendingId, () => deliverAttachment(item, pendingId, itemCaption, replyId));
      deliverAttachment(item, pendingId, itemCaption, replyId);
    });
  }

  // Voice notes: record in the browser and send as an audio message.
  const [sendingVoice, setSendingVoice] = useState(false);
  const [hold, setHold] = useState<HoldState>(IDLE_HOLD);
  const voice = useVoiceRecorder(async (blob, mime) => {
    setSendingVoice(true);
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(reader.error);
        reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
        reader.readAsDataURL(blob);
      });
      await sendMedia({
        data: {
          chatId,
          kind: "audio",
          fileName: recordingFileName(mime, Date.now()),
          mimeType: mime,
          base64,
          replyToMessageId: replyMessage?.id,
        },
      });
      setReplyMessage(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "فشل إرسال الرسالة الصوتية");
    } finally {
      setSendingVoice(false);
      qc.invalidateQueries({ queryKey: ["chat", chatId] });
      qc.invalidateQueries({ queryKey: ["chats-enriched"] });
    }
  });
  // A recording that ends by itself (the time limit, leaving the chat) clears the hold state.
  const wasRecording = useRef(false);
  useEffect(() => {
    if (wasRecording.current && !voice.recording) setHold(IDLE_HOLD);
    wasRecording.current = voice.recording;
  }, [voice.recording]);

  // Changing chat drops a recording in progress.
  useEffect(() => {
    voice.stop(false);
  }, [chatId]);

  const scrollRef =
    useRef<HTMLDivElement>(
      null,
    );

  const [
    mobileDetailsOpen,
    setMobileDetailsOpen,
  ] = useState(!!Route.useSearch().info);

  const {
    data,
  } = useQuery({
    queryKey: [
      "chat",
      chatId,
    ],

    queryFn: () =>
      fetchChat({
        data: {
          chatId,
        },
      }),
  });

  useMarkRead(data?.chat?.id ? [data.chat.id as string] : [], Number((data as any)?.chat?.unread_count ?? 0));

  const shellRef = useRef<HTMLDivElement>(null);
  const [awayFromBottom, setAwayFromBottom] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const chatReady = Boolean(data?.chat);

  // On a phone the keyboard shrinks the visible area but not the page. While it is open the chat window takes exactly the visible
  // area (height and offset), the header and the writing bar cannot be dragged (so the page cannot be panned under them), and the
  // messages stay at the bottom. Android Chrome resizes the page itself (see the viewport meta), so there nothing needs to move.
  useEffect(() => {
    const vv = window.visualViewport;
    const el = shellRef.current;
    if (!vv || !el) return;
    let frame = 0;
    const reset = () => {
      el.style.height = "";
      el.style.transform = "";
      delete el.dataset.keyboard;
    };
    const apply = () => {
      frame = 0;
      const typing = document.activeElement === inputRef.current;
      const gap = window.innerHeight - vv.height;
      // A pinch zoom also changes the visible area; it is not the keyboard.
      const keyboardOpen = gap > 120 && (vv.scale <= 1.05 || typing);
      if (window.innerWidth >= 1024 || !keyboardOpen) {
        reset();
        return;
      }
      el.dataset.keyboard = "1";
      el.style.height = `${vv.height}px`;
      el.style.transform = `translate3d(0, ${vv.offsetTop}px, 0)`;
      scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(apply);
    };
    // The keyboard slides in over a few hundred milliseconds and the browser pans the page meanwhile: follow it until it settles.
    const settle = () => {
      schedule();
      for (const ms of [60, 150, 300, 500, 800]) window.setTimeout(schedule, ms);
    };
    const html = document.documentElement;
    const oldOverscroll = html.style.overscrollBehavior;
    if (window.innerWidth < 1024) html.style.overscrollBehavior = "none";
    // Dragging the header or the writing bar must not pan the page (the text box itself still scrolls).
    const bars = Array.from(el.querySelectorAll<HTMLElement>("[data-fixed-bar]"));
    const block = (event: TouchEvent) => {
      if (el.dataset.keyboard !== "1") return;
      if ((event.target as HTMLElement | null)?.closest("textarea, input")) return;
      event.preventDefault();
    };
    for (const bar of bars) bar.addEventListener("touchmove", block, { passive: false });
    apply();
    vv.addEventListener("resize", schedule);
    vv.addEventListener("scroll", schedule);
    window.addEventListener("scroll", schedule);
    document.addEventListener("focusin", settle);
    document.addEventListener("focusout", settle);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      vv.removeEventListener("resize", schedule);
      vv.removeEventListener("scroll", schedule);
      window.removeEventListener("scroll", schedule);
      document.removeEventListener("focusin", settle);
      document.removeEventListener("focusout", settle);
      for (const bar of bars) bar.removeEventListener("touchmove", block);
      html.style.overscrollBehavior = oldOverscroll;
      reset();
    };
  }, [chatReady]);

  // Opening a chat I marked as unread makes it read again.
  const metaFn = useServerFn(getMyChatMeta);
  const flagsFn = useServerFn(setChatFlags);
  const meta = useQuery({ queryKey: ["my-chat-meta"], queryFn: () => metaFn(), staleTime: 30_000, retry: false });
  const markedUnread = !!meta.data?.chats?.[chatId]?.markedUnread;
  useEffect(() => {
    if (!markedUnread) return;
    void flagsFn({ data: { sessionId: chatId, markedUnread: false } }).then(() => qc.invalidateQueries({ queryKey: ["my-chat-meta"] })).catch(() => {});
  }, [markedUnread, chatId]);

  // The keyboard opens by itself only on a computer; on a phone entering a chat must not pop it up.
  useEffect(() => {
    if (chatReady && window.matchMedia("(min-width: 1024px)").matches) inputRef.current?.focus();
  }, [chatId, chatReady]);

  // Dragging the messages down closes the keyboard (the way messaging apps do).
  const dragStartY = useRef<number | null>(null);

  const oppQ =
    useQuery({
      queryKey: [
        "opportunity-workspace",
        chatId,
      ],

      queryFn: () =>
        fetchOpp({
          data: {
            chatId,
          },
        }),
    });

  // Live updates for this conversation; the list refreshes itself from the same signal.
  useChatSignals((signal) => {
    if (signal.session_id === chatId) {
      void qc.invalidateQueries({
        queryKey: ["chat", chatId],
      });
    }
  });

  const [
    text,
    setText,
  ] = useState("");

  // Sent messages show immediately; the server copy replaces them once the send is confirmed.
  const [pending, setPending] =
    useState<(MessageRow & { replyToMessageId?: string })[]>([]);

  useEffect(() => setPending([]), [chatId]);

  const sendMut =
    useMutation({
      mutationFn: (message: { id: string; content: string; replyToMessageId?: string }) =>
        send({
          data: {
            chatId,
            text: message.content,
            replyToMessageId: message.replyToMessageId,
          },
        }),

      onSuccess: async (_result, message) => {
        await qc.invalidateQueries({
          queryKey: ["chat", chatId],
        });
        setPending((current) => current.filter((m) => m.id !== message.id));
        void qc.invalidateQueries({
          queryKey: ["chats-enriched"],
        });
      },

      onError: (error, message) => {
        setPending((current) =>
          current.map((m) => (m.id === message.id ? { ...m, status: "failed" } : m)),
        );
        toast.error(
          error instanceof Error
            ? error.message
            : "فشل الإرسال",
        );
      },
    });

  function sendText() {
    const content = text.trim();
    if (!content) return;
    const message = {
      id: `pending-${crypto.randomUUID()}`,
      from_me: true,
      content,
      status: "sending",
      created_at: new Date().toISOString(),
      message_type: "text",
      media_url: null,
      replyToMessageId: replyMessage?.id,
    };
    setText("");
    setReplyMessage(null);
    setPending((current) => [...current, message]);
    sendMut.mutate(message);
  }

  function retrySend(id: string) {
    const again = mediaRetry.current.get(id);
    if (again) return again();
    const message = pending.find((m) => m.id === id);
    if (!message || !message.content) return;
    setPending((current) => current.map((m) => (m.id === id ? { ...m, status: "sending" } : m)));
    sendMut.mutate({ id, content: message.content, replyToMessageId: message.replyToMessageId });
  }

  const messages: MessageRow[] = useMemo(
    () => [...(data?.messages ?? []), ...pending],
    [data?.messages, pending],
  );

  // Photos sent back to back without text (e.g. a product's pictures) show as one album, as WhatsApp does.
  const albums = useMemo(() => {
    const byFirst = new Map<string, MessageRow[]>();
    const hidden = new Set<string>();
    const isBarePhoto = (m?: MessageRow) => m?.message_type === "image" && !!m.media_url && !m.content;
    let run: MessageRow[] = [];
    const close = () => {
      if (run.length > 1) {
        byFirst.set(run[0].id, run);
        run.slice(1).forEach((m) => hidden.add(m.id));
      }
      run = [];
    };
    for (const message of messages) {
      const last = run.at(-1);
      const joins =
        last &&
        isBarePhoto(message) &&
        message.from_me === last.from_me &&
        dayKey(message.created_at) === dayKey(last.created_at) &&
        new Date(message.created_at).getTime() - new Date(last.created_at).getTime() < 5 * 60_000;
      if (!joins) close();
      if (isBarePhoto(message)) run.push(message);
    }
    close();
    return { byFirst, hidden };
  }, [messages]);

  useEffect(() => {
    scrollRef.current?.scrollTo({
      top:
        scrollRef.current
          .scrollHeight,
    });
  }, [
    messages.length,
  ]);

  // Instagram only allows a reply within 24 hours of the customer's last message; say so before
  // anyone types, instead of failing after they send.
  const fetchIgWindow = useServerFn(getInstagramWindowFn);
  const igWindow = useQuery({
    queryKey: ["ig-window", chatId, data?.messages?.length ?? 0],
    queryFn: () => fetchIgWindow({ data: { chatId } }),
    enabled: !!data,
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
  const igBlocked = !!igWindow.data?.isInstagram && (!igWindow.data.open || igWindow.data.connected === false);

  if (!data) {
    // Show what the chat list already knows right away; messages fill in when they arrive.
    const listed = (qc.getQueriesData({ queryKey: ["chats-enriched"] }) as [unknown, any[] | undefined][])
      .flatMap(([, rows]) => rows ?? [])
      .find((row) => row?.id === chatId);
    return (
      <div className="fixed inset-0 z-40 lg:static flex flex-col h-full bg-background" aria-busy="true">
        <div className="h-14 border-b bg-card px-4 flex items-center gap-3 shrink-0">
          <div className="h-9 w-9 rounded-full bg-muted shrink-0" />
          <div className="min-w-0">
            <div className="font-semibold text-sm truncate">{listed?.title ?? "جارٍ التحميل..."}</div>
            {listed?.phone && <div className="text-xs text-muted-foreground" dir="ltr">{listed.phone}</div>}
          </div>
        </div>
        <div className="flex-1 p-4 space-y-3">
          {["w-2/5", "w-1/2 ms-auto", "w-1/3", "w-2/5 ms-auto"].map((width) => (
            <div key={width} className={cn("h-10 rounded-2xl bg-muted animate-pulse", width)} />
          ))}
        </div>
      </div>
    );
  }

  const contact =
    data.chat.contact as
    | {
      name?:
      | string
      | null;
      phone?: string;
    }
    | null;

  const opp =
    oppQ.data;

  const title =
    opp?.contact?.name ??
    contact?.name ??
    contact?.phone ??
    String(
      data.chat.remote_jid,
    ).split("@")[0];

  const phone =
    opp?.contact?.phone ??
    contact?.phone ??
    String(
      data.chat.remote_jid,
    ).split("@")[0];

  const lastReplyAgo =
    data.chat
      .last_message_at
      ? relTime(
        data.chat
          .last_message_at,
      )
      : null;

  return (
    <>
    {previewItems.length > 0 && <MediaPreviewDialog
      items={previewItems}
      setItems={setPreviewItems}
      caption={previewCaption}
      setCaption={setPreviewCaption}
      onCancel={() => { if (!uploading) { setPreviewItems([]); setPreviewCaption(""); setProgress({}); } }}
      onSend={sendAttachments}
      sending={uploading}
      progress={progress}
      onAddMore={() => fileInputRef.current?.click()}
    />}
    <div
      ref={shellRef}
      className={cn(
        "group flex min-h-0 bg-background",
        "fixed inset-0 z-40",
        "lg:static lg:z-auto lg:h-screen",
      )}
    >
      {/* Chat */}
      <div className="flex-1 min-w-0 flex flex-col bg-muted/10">
        {/* Header */}
        <header data-fixed-bar className="border-b bg-card shrink-0">
          <div className="px-2 sm:px-4 py-2.5 flex items-center gap-2 sm:gap-3">
            {/* Mobile back */}
            <Link
              to="/chat"
              className="lg:hidden h-9 w-9 rounded-full hover:bg-muted flex items-center justify-center shrink-0"
              aria-label="العودة للمحادثات"
            >
              <ArrowRight className="h-5 w-5" />
            </Link>

            {/* Tapping the contact opens the info panel, like WhatsApp Business (below the desktop layout, where the panel is always visible). */}
            <button
              type="button"
              className="flex flex-1 min-w-0 items-center gap-2 sm:gap-3 text-start xl:pointer-events-none"
              onClick={() => opp && setMobileDetailsOpen(true)}
              aria-label="معلومات المحادثة"
            >
            <div className="relative h-10 w-10 sm:h-11 sm:w-11 overflow-hidden rounded-full bg-primary/10 text-primary flex items-center justify-center font-semibold shrink-0">
              {String(
                title,
              )
                .charAt(0)
                .toUpperCase()}
              {data.chat.contact?.avatar_url && (
                <img src={data.chat.contact.avatar_url} alt="" referrerPolicy="no-referrer" className="absolute inset-0 h-full w-full object-cover" onError={(e) => { e.currentTarget.style.display = "none"; }} />
              )}
            </div>

            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                <span className="font-semibold text-sm sm:text-base truncate">
                  {title}
                </span>

                {opp?.opportunity?.stage_name ? (
                  <span className="hidden sm:inline-flex shrink-0 items-center gap-1.5 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium">
                    <span className="h-2 w-2 rounded-full" style={{ background: opp.opportunity.stage_color ?? "currentColor" }} />
                    {opp.opportunity.stage_name}
                  </span>
                ) : opp?.opportunity?.stage ? (
                  <div className="hidden sm:block shrink-0">
                    <StageBadge stage={opp.opportunity.stage} />
                  </div>
                ) : null}
              </div>

              <div
                className="text-[11px] sm:text-xs text-muted-foreground font-mono truncate text-right"
                dir="ltr"
              >
                +{phone}
              </div>
            </div>
            </button>

            {/* Desktop actions */}
            <ChatHeaderActions
              chatId={chatId}
              opportunity={opp?.opportunity ?? null}
              phone={phone}
            />

            {opp?.contact?.id && (
              <div data-tour="chat-call" className="inline-flex shrink-0">
                <CallButton iconOnly className="h-9 w-9 border-0 bg-transparent text-primary shadow-none" opportunityId={opp.opportunity?.id ?? null} contactId={opp.contact.id} />
              </div>
            )}

            {/* Mobile info */}
            {opp && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="xl:hidden h-9 w-9 shrink-0"
                onClick={() =>
                  setMobileDetailsOpen(
                    true,
                  )
                }
                data-tour="chat-info"
                title="بيانات العميل"
              >
                <Info className="h-5 w-5" />
              </Button>
            )}
          </div>

          {/* Chips */}
          <div className="hidden sm:flex px-4 pb-2 items-center gap-1.5 overflow-x-auto text-[11px]">
            {opp
              ?.opportunity
              ?.source && (
                <Chip>
                  {
                    opp
                      .opportunity
                      .source
                  }
                </Chip>
              )}

            {opp
              ?.department
              ?.name && (
                <Chip>
                  <Building2 className="h-3 w-3" />

                  {
                    opp
                      .department
                      .name
                  }
                </Chip>
              )}

            {opp?.owner
              ?.name ? (
              <Chip tone="primary">
                <User2 className="h-3 w-3" />

                {
                  opp.owner
                    .name
                }
              </Chip>
            ) : (
              <Chip tone="warning">
                غير موزّعة
              </Chip>
            )}

            {opp
              ?.supervisor
              ?.name && (
                <Chip>
                  <ShieldCheck className="h-3 w-3" />

                  {
                    opp
                      .supervisor
                      .name
                  }
                </Chip>
              )}
          </div>

          {/* KPI */}
          <div className="px-3 sm:px-4 py-2 border-t bg-muted/30 flex items-center gap-4 overflow-x-auto whitespace-nowrap text-[10px] sm:text-[11px] text-muted-foreground">
            <KPI
              icon={
                <Clock className="h-3 w-3" />
              }
              label="مرحلة"
              value={
                opp?.opportunity?.stage_name
                  ?? (opp?.opportunity?.stage ? STAGE_LABEL_AR[opp.opportunity.stage] : "—")
              }
            />

            <KPI
              icon={
                <UserPlus className="h-3 w-3" />
              }
              label="المسؤول"
              value={
                opp?.owner?.name
                  ?? (data.chat.instance?.display_name ? `عبر رقم ${data.chat.instance.display_name}` : "غير موزّعة")
              }
            />

            <KPI
              icon={
                <Reply className="h-3 w-3" />
              }
              label="آخر رد"
              value={
                lastReplyAgo ??
                "—"
              }
            />

            <KPI
              icon={
                <Wallet className="h-3 w-3" />
              }
              label="القيمة"
              value={
                Number(opp?.opportunity?.value) > 0
                  ? formatMoney(Number(opp?.opportunity?.value), opp?.opportunity?.currency || "USD")
                  : "—"
              }
            />
          </div>
        </header>

        {/* Messages */}
        <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={scrollRef}
          data-tour="chat-messages"
          onScroll={(e) => {
            const el = e.currentTarget;
            const away = el.scrollHeight - el.scrollTop - el.clientHeight > 320;
            setAwayFromBottom((was) => (was === away ? was : away));
          }}
          className="min-h-0 flex-1 overflow-y-auto px-2 sm:px-6 py-3 space-y-1 overscroll-contain bg-chat-wallpaper bg-chat-pattern flex flex-col"
          onTouchStart={(e) => { dragStartY.current = e.touches[0]?.clientY ?? null; }}
          onTouchMove={(e) => {
            const start = dragStartY.current;
            const y = e.touches[0]?.clientY;
            if (start == null || y == null || y - start < 40) return;
            const active = document.activeElement;
            if (active instanceof HTMLElement && (active.tagName === "TEXTAREA" || active.tagName === "INPUT")) active.blur();
            dragStartY.current = null;
          }}
        >
          {/* With few messages they sit at the bottom, just above the input, not at the top. */}
          <div className="flex-1" aria-hidden="true" />
          {messages
            .length === 0 ? (
            <div className="text-center text-muted-foreground text-sm py-12">
              لا توجد رسائل بعد
            </div>
          ) : (
            messages.map(
              (
                message: MessageRow,
                index: number,
              ) => albums.hidden.has(message.id) ? null : (
                <Fragment key={message.id}>
                {dayKey(message.created_at) !== dayKey(messages[index - 1]?.created_at) && (
                  <div className="flex justify-center py-2">
                    <span className="rounded-full bg-chat-in/90 px-3.5 py-1 text-[11px] font-medium text-chat-meta shadow-sm backdrop-blur">
                      {dayLabel(message.created_at)}
                    </span>
                  </div>
                )}
                <div
                  role="button"
                  tabIndex={0}
                  aria-label={`اختيار رسالة: ${message.content || "مرفق"}`}
                  aria-pressed={selectedMessage?.id === message.id}
                  onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setSelectedMessage(message); } }}
                  onClick={() => setSelectedMessage(message)}
                  className={cn(
                    "flex cursor-pointer rounded-lg px-1",
                    selectedMessage?.id === message.id && "ring-2 ring-primary",
                    message.from_me
                      ? "justify-start"
                      : "justify-end",
                  )}
                >
                  <div
                    className={cn(
                      "max-w-[85%] sm:max-w-[70%] lg:max-w-[62%]",
                      "rounded-2xl px-3 pt-1.5 pb-1 text-[14.5px] leading-relaxed shadow-[0_1px_1px_rgb(0_0_0/0.08)] overflow-hidden",
                      message.from_me
                        ? "bg-chat-out text-chat-out-foreground rounded-tr-md"
                        : "bg-chat-in text-foreground rounded-tl-md",
                    )}
                  >
                    {albums.byFirst.has(message.id) ? (
                      <PhotoAlbum photos={albums.byFirst.get(message.id)!} />
                    ) : message.message_type === "video" && message.media_url ? (
                      <video
                        src={message.media_url}
                        controls
                        preload="metadata"
                        playsInline
                        onClick={(event) => event.stopPropagation()}
                        className="rounded-lg mb-1 max-h-[320px] w-full bg-black"
                      />
                    ) : message.message_type === "audio" && message.media_url ? (
                      <div onClick={(event) => event.stopPropagation()}>
                        <VoicePlayer src={message.media_url} fromMe={false} />
                      </div>
                    ) : message.message_type === "document" && message.media_url ? (
                      <a
                        href={message.media_url}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(event) => event.stopPropagation()}
                        className="flex items-center gap-2 rounded-lg bg-muted/60 px-2 py-1.5 mb-1 text-xs"
                      >
                        <Paperclip className="h-4 w-4 shrink-0" />
                        <span className="truncate">{message.media_meta?.file_name || "ملف"}</span>
                      </a>
                    ) : message.message_type === "sticker" && message.media_url ? (
                      <img src={message.media_url} alt="ملصق" className="h-32 w-32 object-contain" />
                    ) : message.message_type &&
                      message.message_type !== "text" &&
                      !message.media_url &&
                      !message.content ? (
                      <MissingMedia label={MEDIA_LABELS[message.message_type] ?? "رسالة"} messageId={message.id} meta={message.media_meta} chatId={chatId} />
                    ) : message.message_type ===
                      "image" &&
                      message.media_url && (
                        <img
                          src={
                            message.media_url
                          }
                          alt="صورة"
                          className="rounded-lg mb-2 max-h-[320px] w-full object-cover"
                        />
                      )}

                    {!message.content && !message.media_url && (!message.message_type || message.message_type === "text") && (
                      <div className="text-xs text-muted-foreground py-1">رسالة غير معروضة (نوعها غير مدعوم، افتحها من واتساب)</div>
                    )}

                    {(() => {
                      const rich = asRich((message.media_meta as any)?.rich);
                      return rich ? <RichMessage rich={rich} /> : null;
                    })()}

                    {message.content && !(message.media_meta as any)?.rich && (
                      <div className="whitespace-pre-wrap break-words">
                        {
                          message.content
                        }
                      </div>
                    )}

                    <div className="text-[10px] mt-0.5 flex items-center justify-end gap-1 text-chat-meta">
                      <span>
                        {new Date(
                          message.created_at,
                        ).toLocaleTimeString(
                          "ar",
                          {
                            hour:
                              "2-digit",
                            minute:
                              "2-digit",
                          },
                        )}
                      </span>

                      {message.from_me &&
                        (message.status ===
                          "sending" ? (
                          <Clock className="h-3 w-3" aria-label="جارٍ الإرسال" />
                        ) : message.status ===
                          "read" ? (
                          <CheckCheck className="h-3.5 w-3.5 text-[#53bdeb]" />
                        ) : message.status ===
                          "delivered" ? (
                          <CheckCheck className="h-3.5 w-3.5" />
                        ) : (
                          <Check className="h-3.5 w-3.5" />
                        ))}

                      {message.status ===
                        "failed" && (
                          message.id.startsWith("pending-") ? (
                            <button
                              type="button"
                              className="underline font-semibold"
                              onClick={(event) => {
                                event.stopPropagation();
                                retrySend(message.id);
                              }}
                            >
                              • فشل — إعادة المحاولة
                            </button>
                          ) : (
                            <span>
                              • فشل — {friendlySendError(message.media_meta?.send_error)}
                            </span>
                          )
                        )}
                    </div>
                  </div>
                </div>
                </Fragment>
              ),
            )
          )}
        </div>

        {awayFromBottom && (
          <button
            type="button"
            aria-label="النزول لآخر رسالة"
            onClick={() => scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" })}
            className="absolute bottom-3 left-3 flex h-10 w-10 items-center justify-center rounded-full border bg-card text-muted-foreground shadow-lg transition-transform active:scale-95"
          >
            <ChevronDown className="h-5 w-5" />
          </button>
        )}
        </div>

        {/* Composer */}
        <div data-tour="chat-composer" data-fixed-bar className="border-t bg-card shrink-0 pb-[calc(env(safe-area-inset-bottom)+16px)] group-data-[keyboard=1]:pb-2 lg:pb-2">
          <div className={cn("px-2 sm:px-3 pt-2 items-center gap-1 overflow-x-auto whitespace-nowrap text-muted-foreground animate-in fade-in-0 slide-in-from-bottom-1 duration-150", toolsOpen ? "flex" : "hidden lg:flex")}>
            <ToolBtn tour="chat-reply" label="رد" onClick={() => pickMessage("reply")}>
              <Reply className="h-4 w-4" />
            </ToolBtn>

            <ToolBtn tour="chat-forward" label="تحويل" onClick={() => pickMessage("forward")}>
              <Forward className="h-4 w-4" />
            </ToolBtn>

            <ToolBtn tour="chat-templates" label="قوالب" onClick={() => setToolbarPanel("templates")}>
              <FileText className="h-4 w-4" />
            </ToolBtn>

            <ToolBtn tour="chat-quick" label="ردود سريعة" onClick={() => setToolbarPanel("quick")}>
              <Zap className="h-4 w-4" />
            </ToolBtn>

            <ToolBtn tour="chat-emoji" label="Emoji" onClick={() => setToolbarPanel("emoji")}>
              <Smile className="h-4 w-4" />
            </ToolBtn>

            <input
              ref={fileInputRef}
              id="chat-attachment-input"
              type="file"
              className="sr-only"
              multiple
              accept="image/*,video/*,audio/*,application/pdf,.doc,.docx,.xls,.xlsx,.zip"
              onChange={(event) => chooseFiles(event.target.files)}
            />
            <label
              data-tour="chat-attach"
              htmlFor="chat-attachment-input"
              title="ملف"
              aria-label="إرفاق ملف أو صورة"
              className="inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-md hover:bg-accent hover:text-accent-foreground"
            >
              <Paperclip className="h-4 w-4" />
            </label>

            <div data-tour="chat-product" className="inline-flex"><ProductPickerDialog
              chatId={chatId}
            /></div>

            {opp?.contact?.id && (
              <div data-tour="chat-book" className="inline-flex"><BookMeetingButton className="flex items-center gap-1" contactId={opp.contact.id} contactName={opp.contact.name} opportunityId={opp.opportunity?.id ?? null} ownerId={opp.owner?.id ?? null} onInsertText={(value) => setText((current) => (current ? `${current} ${value}` : value))} /></div>
            )}

            {opp?.contact
              ?.id &&
              opp
                ?.opportunity
                ?.id && (
                <div data-tour="chat-order" className="inline-flex"><ChatOrderDialog
                  chatId={
                    chatId
                  }
                  contactId={
                    opp
                      .contact
                      .id
                  }
                  opportunityId={
                    opp
                      .opportunity
                      .id
                  }
                  contactName={
                    opp
                      .contact
                      .name
                  }
                /></div>
              )}
          </div>

          {replyMessage && <div className="mx-3 mt-2 flex items-center gap-2 rounded-lg border-r-4 border-primary bg-muted p-2 text-sm"><Reply className="h-4 w-4" /><span className="flex-1 truncate">الرد على: {replyMessage.content || "مرفق"}</span><Button type="button" variant="ghost" size="icon" aria-label="إلغاء الرد" onClick={() => setReplyMessage(null)}><X className="h-4 w-4" /></Button></div>}
          {selectedMessage && <p className="px-3 pt-2 text-xs text-muted-foreground">تم اختيار رسالة للرد أو التحويل <button type="button" className="underline" onClick={() => setSelectedMessage(null)}>إلغاء الاختيار</button></p>}
          <ForwardDialog open={forwardOpen} onOpenChange={setForwardOpen} messageId={selectedMessage?.id ?? null} onDone={() => qc.invalidateQueries({ queryKey: ["chats-enriched"] })} />
          <Dialog open={toolbarPanel !== null} onOpenChange={(open) => { if (!open) setToolbarPanel(null); }}>
            <DialogContent dir="rtl" className="max-w-md"><DialogHeader><DialogTitle>{toolbarPanel === "templates" ? "القوالب النصية" : toolbarPanel === "quick" ? "ردود سريعة" : "الرموز التعبيرية"}</DialogTitle></DialogHeader>
              <div className="max-h-80 overflow-y-auto space-y-2">
                {toolbarPanel === "templates" && (templatesQ.isPending ? <p>جارٍ التحميل...</p> : templatesQ.isError ? <div><p>تعذر تحميل القوالب</p><Button onClick={() => templatesQ.refetch()}>إعادة المحاولة</Button></div> : templatesQ.data?.length ? templatesQ.data.map(t => <Button key={t.id} variant="outline" className="w-full justify-start" onClick={() => { setText(t.body); setToolbarPanel(null); }}>{t.name}</Button>) : <p>لا توجد قوالب نصية في مؤسستك. يمكن إضافتها من صفحة قوالب الحملات.</p>)}
                {toolbarPanel === "templates" && <p className="text-xs text-muted-foreground">يُدرج نص القالب للمراجعة؛ عدّل أي متغيرات قبل الإرسال.</p>}
                {toolbarPanel === "quick" && ["السلام عليكم، كيف يمكننا مساعدتك؟", "شكرًا لتواصلك معنا، سنرد عليك قريبًا.", "هل يمكنك تزويدنا بتفاصيل الطلب؟", "تم استلام طلبك، شكرًا لك."].map(value => <Button key={value} variant="outline" className="w-full h-auto whitespace-normal text-right justify-start" onClick={() => { setText(value); setToolbarPanel(null); }}>{value}</Button>)}
                {toolbarPanel === "emoji" && <div className="grid grid-cols-6 gap-2">{["😊", "👍", "❤️", "🙏", "✅", "🌹", "🎉", "👋", "🤝", "📦", "✨", "🙂", "😂", "😍", "👌", "💚", "📍", "🕐"].map(value => <Button key={value} variant="ghost" aria-label={value} onClick={() => { setText(current => current + value); setToolbarPanel(null); }}>{value}</Button>)}</div>}
              </div>
            </DialogContent>
          </Dialog>
          {igBlocked && (
            <div role="status" className="mx-2 sm:mx-3 mt-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
              {igWindow.data?.connected === false
                ? "انتهى ربط حساب إنستغرام هذا. أعد ربطه من «الجلسات ← إنستغرام» لتتمكن من الرد."
                : "انتهت مدة الرد على هذا العميل (24 ساعة من آخر رسالة منه). تسمح إنستغرام بالرد فقط بعد أن يراسلك من جديد."}
            </div>
          )}
          <form
            onSubmit={(event) => {
              event.preventDefault();

              sendText();
            }}
            className="p-2 sm:p-3 flex gap-2 items-end"
          >
            <Button type="button" size="icon" variant="ghost" aria-label="أدوات الرسالة" aria-expanded={toolsOpen} onClick={() => setToolsOpen((v) => !v)} className="h-10 w-10 shrink-0 rounded-full text-muted-foreground lg:hidden">
              <Plus className={cn("h-5 w-5 transition-transform duration-200", toolsOpen && "rotate-45")} />
            </Button>
            {voice.recording ? (
              <div className="flex flex-1 items-center gap-3 rounded-2xl border bg-muted/40 px-3 h-10" role="status" aria-live="polite">
                <span className="h-2.5 w-2.5 rounded-full bg-red-500 animate-pulse" />
                <span className="text-sm font-semibold tabular-nums">{clock(voice.seconds)}</span>
                {hold.holding && !hold.locked ? (
                  <span className={cn("text-xs", hold.dx >= 90 ? "text-destructive font-semibold" : "text-muted-foreground")}>
                    {hold.dx >= 90 ? "أفلت للإلغاء" : "اسحب يميناً للإلغاء • لأعلى للقفل"}
                  </span>
                ) : (
                  <>
                    <span className="text-xs text-muted-foreground">جارٍ التسجيل...</span>
                    <button type="button" onClick={() => { voice.stop(false); setHold(IDLE_HOLD); }} className="ms-auto text-xs text-destructive underline">إلغاء</button>
                  </>
                )}
              </div>
            ) : (
              <Textarea
                disabled={igBlocked}
                value={text}
                onChange={(
                  event,
                ) =>
                  setText(
                    event.target
                      .value,
                  )
                }
                onKeyDown={(
                  event,
                ) => {
                  if (
                    event.key ===
                    "Enter" &&
                    !event.shiftKey
                  ) {
                    event.preventDefault();
  
                    sendText();
                  }
                }}
                rows={1}
                ref={inputRef}
                data-tour="chat-input"
                placeholder={igBlocked ? "لا يمكن الرد الآن" : "اكتب رسالة..."}
                className="min-h-10 max-h-32 resize-none rounded-3xl border-0 bg-muted px-4 py-2.5 shadow-none focus-visible:ring-1"
              />
            )}

            {voice.recording && hold.locked ? (
              <Button type="button" size="icon" onClick={() => { voice.stop(true); setHold(IDLE_HOLD); }} aria-label="إرسال الرسالة الصوتية" className="h-10 w-10 rounded-full shrink-0">
                <Send className="h-4 w-4" />
              </Button>
            ) : text.trim() || igBlocked ? (
              <Button data-tour="chat-send" type="submit" size="icon" disabled={!text.trim() || igBlocked} className="h-10 w-10 rounded-full shrink-0">
                <Send className="h-4 w-4" />
              </Button>
            ) : (
              <HoldMicButton voice={voice} state={hold} onState={setHold} disabled={sendingVoice} />
            )}
          </form>
        </div>
      </div>

      {/* Desktop customer panel */}
      <aside data-tour="chat-customer-panel" className="hidden xl:flex w-[360px] shrink-0 border-r bg-background flex-col">
        {opp ? (
          <OpportunityPanel
            chatId={chatId}
            data={opp}
          />
        ) : (
          <div className="p-6 text-center text-sm text-muted-foreground">
            لم يتم إنشاء فرصة
            لهذه المحادثة بعد.
          </div>
        )}
      </aside>

      {/* Mobile / tablet contact info page */}
      {mobileDetailsOpen && opp && (
        <ContactInfoPage
          chatId={chatId}
          data={opp}
          title={String(title)}
          phone={String(phone)}
          avatarUrl={data.chat.contact?.avatar_url}
          onClose={() => setMobileDetailsOpen(false)}
        />
      )}
    </div>
    </>
  );
}

function Chip({
  children,
  tone = "muted",
}: {
  children: ReactNode;
  tone?:
  | "muted"
  | "primary"
  | "warning";
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-medium shrink-0",
        tone ===
        "primary" &&
        "bg-primary/10 text-primary",
        tone ===
        "warning" &&
        "bg-[var(--color-stage-negotiation)]/15 text-[var(--color-stage-negotiation)]",
        tone ===
        "muted" &&
        "bg-muted text-muted-foreground",
      )}
    >
      {children}
    </span>
  );
}

function KPI({
  icon,
  label,
  value,
}: {
  icon: ReactNode;
  label: string;
  value: string;
}) {
  return (
    <div className="flex items-center gap-1.5 shrink-0">
      {icon}

      <span>
        {label}:
      </span>

      <span className="font-medium text-foreground">
        {value}
      </span>
    </div>
  );
}

function ToolBtn({
  children,
  label,
  onClick,
  tour,
}: {
  children: ReactNode;
  label: string;
  onClick: () => void;
  tour?: string;
}) {
  return (
    <button
      type="button"
      data-tour={tour}
      onClick={onClick}
      title={label}
      aria-label={label}
      className="h-8 w-8 shrink-0 flex items-center justify-center rounded-md hover:bg-accent hover:text-accent-foreground transition-colors"
    >
      {children}
    </button>
  );
}

function relTime(
  iso: string,
) {
  const diff =
    Date.now() -
    new Date(
      iso,
    ).getTime();

  const min =
    Math.floor(
      diff / 60000,
    );

  if (min < 1) {
    return "الآن";
  }

  if (min < 60) {
    return `منذ ${min}د`;
  }

  const hours =
    Math.floor(
      min / 60,
    );

  if (hours < 24) {
    return `منذ ${hours}س`;
  }

  const days =
    Math.floor(
      hours / 24,
    );

  return `منذ ${days}ي`;
}

// Up to four tiles like WhatsApp; the last tile says how many more there are. Each opens the full photo.
function PhotoAlbum({ photos }: { photos: MessageRow[] }) {
  const shown = photos.slice(0, 4);
  const more = photos.length - shown.length;
  return (
    <div className={cn("grid w-64 max-w-full gap-0.5 mb-1 rounded-lg overflow-hidden", shown.length === 3 ? "grid-cols-3" : "grid-cols-2")}>
      {shown.map((photo, i) => (
        <a
          key={photo.id}
          href={photo.media_url!}
          target="_blank"
          rel="noreferrer"
          onClick={(event) => event.stopPropagation()}
          className="relative block aspect-square bg-muted"
        >
          <img src={photo.media_url!} alt="صورة" loading="lazy" className="h-full w-full object-cover" />
          {more > 0 && i === shown.length - 1 && (
            <span className="absolute inset-0 flex items-center justify-center bg-black/50 text-2xl font-semibold text-white">
              +{more}
            </span>
          )}
        </a>
      ))}
    </div>
  );
}
