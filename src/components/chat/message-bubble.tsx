import { memo, useRef, useState, type KeyboardEvent, type MouseEvent, type TouchEvent } from "react";
import { AlertCircle, Bot, Check, CheckCheck, Clock, Paperclip, Reply } from "lucide-react";
import { AdCard } from "@/components/chat/ad-card";
import { MissingMedia } from "@/components/chat/missing-media";
import { RichMessage } from "@/components/chat/rich-message";
import { VoicePlayer } from "@/components/chat/voice-player";
import { VoiceText } from "@/components/chat/voice-text";
import { cn } from "@/lib/utils";
import { asAd } from "@/modules/messaging/ad-source";
import { replyPreview, splitLinks, type ChatMessageRow } from "@/modules/messaging/chat-view-model";
import { lateLabel } from "@/modules/messaging/late-message";
import { asRich } from "@/modules/messaging/rich";
import { friendlySendError } from "@/modules/messaging/send-error";

/** What a media message is called when its file is not available (so a bubble is never just a time). */
const MEDIA_LABELS: Record<string, string> = { audio: "🎙️ رسالة صوتية", video: "🎬 فيديو", image: "📷 صورة", document: "📎 ملف", sticker: "ملصق" };

const clock = new Intl.DateTimeFormat("ar", { hour: "2-digit", minute: "2-digit" });

const REPLY_AT = 56;
const HOLD_MS = 450;

export type BubbleActions = {
  select: (message: ChatMessageRow) => void;
  reply: (message: ChatMessageRow) => void;
  openPhoto: (message: ChatMessageRow) => void;
  jumpTo: (messageId: string) => void;
  retry: (messageId: string) => void;
};

/**
 * One message. Tap or click selects it (reply / forward), as before. Also: slide it sideways to reply, hold it to select, and on a
 * computer a reply button shows beside it. `actions` must stay the same object, so typing does not draw every message again.
 */
export const MessageBubble = memo(function MessageBubble({ message, photos, continues, selected, enter, chatId, contactName, actions }: {
  message: ChatMessageRow;
  /** Photos sent back to back, shown as one album. */
  photos?: ChatMessageRow[];
  /** It continues the bubble above it. */
  continues: boolean;
  selected: boolean;
  /** It arrived just now: let it come in with a small motion. */
  enter: boolean;
  chatId: string;
  contactName: string;
  actions: BubbleActions;
}) {
  const [entering] = useState(enter);
  const row = useRef<HTMLDivElement>(null);
  const touch = useRef<{ x: number; y: number; sideways: boolean | null; dx: number } | null>(null);
  const hold = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const skipClick = useRef(false);
  const canReply = !message.id.startsWith("pending-");
  const mine = message.from_me;
  const byAi = mine && (message.media_meta as any)?.ai === true;

  const slide = (dx: number) => {
    row.current?.style.setProperty("--slide", `${dx}px`);
    // The arrow shows on the side the bubble moves away from.
    if (dx) row.current?.setAttribute("data-from", dx > 0 ? "left" : "right");
    row.current?.style.setProperty("--pull", String(Math.min(1, Math.abs(dx) / REPLY_AT)));
  };
  const onTouchStart = (e: TouchEvent) => {
    const t = e.touches[0];
    if (!t || e.touches.length > 1) return;
    skipClick.current = false;
    touch.current = { x: t.clientX, y: t.clientY, sideways: null, dx: 0 };
    clearTimeout(hold.current);
    hold.current = setTimeout(() => {
      if (!touch.current) return;
      touch.current = null;
      skipClick.current = true;
      navigator.vibrate?.(12);
      actions.select(message);
    }, HOLD_MS);
  };
  const onTouchMove = (e: TouchEvent) => {
    const s = touch.current;
    const t = e.touches[0];
    if (!s || !t) return;
    const dx = t.clientX - s.x;
    const dy = t.clientY - s.y;
    if (s.sideways === null) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      clearTimeout(hold.current);
      s.sideways = canReply && Math.abs(dx) > Math.abs(dy) * 1.5;
      if (s.sideways) row.current?.setAttribute("data-sliding", "");
    }
    if (!s.sideways) return;
    const before = Math.abs(s.dx);
    s.dx = Math.sign(dx) * Math.min(REPLY_AT + 16, Math.abs(dx) * 0.6);
    if (before < REPLY_AT && Math.abs(s.dx) >= REPLY_AT) navigator.vibrate?.(8);
    slide(s.dx);
  };
  const onTouchEnd = () => {
    clearTimeout(hold.current);
    const s = touch.current;
    touch.current = null;
    if (!s?.sideways) return;
    skipClick.current = true;
    row.current?.removeAttribute("data-sliding");
    slide(0);
    if (Math.abs(s.dx) >= REPLY_AT) actions.reply(message);
  };
  // A touch that slid or held is not also a tap.
  const onClickCapture = (e: MouseEvent) => {
    if (!skipClick.current) return;
    skipClick.current = false;
    e.preventDefault();
    e.stopPropagation();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    // Only the message itself: Enter on a button inside it (play, retry, a link) belongs to that button.
    if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault();
    actions.select(message);
  };

  const type = message.message_type ?? "text";
  const url = message.media_url;
  const rich = asRich((message.media_meta as any)?.rich);
  const ad = mine ? null : asAd((message.media_meta as any)?.ad);
  const late = mine ? null : lateLabel(message);

  return (
    <div
      ref={row}
      id={`message-${message.id}`}
      role="button"
      tabIndex={0}
      aria-label={`اختيار رسالة: ${message.content || "مرفق"}`}
      aria-pressed={selected}
      onKeyDown={onKeyDown}
      onClick={() => actions.select(message)}
      onClickCapture={onClickCapture}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      onTouchCancel={onTouchEnd}
      className={cn(
        "chat-row group/row relative flex cursor-pointer items-center gap-1 rounded-lg px-1 transition-colors",
        mine ? "justify-start" : "flex-row-reverse justify-start",
        continues ? "mt-0.5" : "mt-2",
        selected && "bg-primary/15",
        entering && (mine ? "chat-in-mine" : "chat-in-theirs"),
      )}
    >
      <Reply aria-hidden className="chat-row-hint pointer-events-none absolute top-1/2 h-5 w-5 text-primary" />
      <div
        className={cn(
          "chat-row-body min-w-0 max-w-[85%] sm:max-w-[70%] lg:max-w-[62%]",
          "rounded-2xl px-3 pt-1.5 pb-1 text-[14.5px] leading-relaxed shadow-[0_1px_1px_rgb(0_0_0/0.08)] overflow-hidden",
          byAi ? "bg-violet-100 text-violet-950 dark:bg-violet-950 dark:text-violet-50" : mine ? "bg-chat-out text-chat-out-foreground" : "bg-chat-in text-foreground",
          !continues && (mine ? "rounded-tr-md" : "rounded-tl-md"),
        )}
      >
        {message.reply_to_snapshot && (
          <button
            type="button"
            onClick={(e) => { if (!message.reply_to_message_id) return; e.stopPropagation(); actions.jumpTo(message.reply_to_message_id); }}
            className="mb-1 block w-full min-w-32 rounded-md border-r-4 border-primary bg-foreground/5 px-2 py-1 text-start text-xs leading-snug"
          >
            <span className="block font-semibold text-primary">{message.reply_to_snapshot.from_me ? "أنت" : contactName}</span>
            <span className="line-clamp-2 break-words opacity-80">{replyPreview(message.reply_to_snapshot)}</span>
          </button>
        )}

        {ad && <AdCard ad={ad} />}

        {photos ? (
          <PhotoAlbum photos={photos} onOpen={actions.openPhoto} />
        ) : type === "video" && url ? (
          <video src={url} controls preload="metadata" playsInline onClick={(e) => e.stopPropagation()} className="rounded-lg mb-1 max-h-[320px] w-full bg-black" />
        ) : type === "audio" && url ? (
          <div onClick={(e) => e.stopPropagation()}>
            <VoicePlayer src={url} fromMe={false} />
            <VoiceText text={(message.media_meta as any)?.transcript} />
          </div>
        ) : type === "document" && url ? (
          <a href={url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="flex items-center gap-2 rounded-lg bg-muted/60 px-2 py-1.5 mb-1 text-xs">
            <Paperclip className="h-4 w-4 shrink-0" />
            <span className="truncate">{message.media_meta?.file_name || "ملف"}</span>
          </a>
        ) : type === "sticker" && url ? (
          <img src={url} alt="ملصق" loading="lazy" className="h-32 w-32 object-contain" />
        ) : type !== "text" && !url && !message.content ? (
          <MissingMedia label={MEDIA_LABELS[type] ?? "رسالة"} messageId={message.id} meta={message.media_meta} chatId={chatId} />
        ) : type === "image" && url ? (
          <button type="button" aria-label="فتح الصورة" onClick={(e) => { e.stopPropagation(); actions.openPhoto(message); }} className="mb-1 block w-full overflow-hidden rounded-lg">
            <img src={url} alt="صورة" loading="lazy" className="min-h-24 max-h-[320px] w-full bg-muted object-cover" />
          </button>
        ) : null}

        {!message.content && !url && type === "text" && (
          <div className="text-xs text-muted-foreground py-1">رسالة غير معروضة (نوعها غير مدعوم، افتحها من واتساب)</div>
        )}

        {rich && <RichMessage rich={rich} />}

        {message.content && !(message.media_meta as any)?.rich && (
          <div dir="auto" className="whitespace-pre-wrap break-words">
            {splitLinks(message.content).map((part, i) => part.href ? (
              <a key={i} href={part.href} target="_blank" rel="noopener noreferrer" dir="ltr" onClick={(e) => e.stopPropagation()} className="underline underline-offset-2 [overflow-wrap:anywhere]">{part.text}</a>
            ) : part.text)}
          </div>
        )}

        <div className="text-[10px] mt-0.5 flex items-center justify-end gap-1 text-chat-meta">
          {byAi && <span className="flex items-center gap-0.5 font-medium text-violet-700 dark:text-violet-300"><Bot className="h-3 w-3" />البوت</span>}
          {late && <span>{late} ·</span>}
          <span>{clock.format(new Date(message.created_at))}</span>
          {mine && <Ticks status={message.status} />}
          {message.status === "failed" && (message.id.startsWith("pending-") ? (
            <button type="button" className="underline font-semibold text-destructive" onClick={(e) => { e.stopPropagation(); actions.retry(message.id); }}>
              فشل — إعادة المحاولة
            </button>
          ) : (
            <span className="text-destructive">فشل — {friendlySendError(message.media_meta?.send_error)}</span>
          ))}
        </div>
      </div>
      {canReply && (
        <button
          type="button"
          aria-label="الرد على هذه الرسالة"
          title="رد"
          onClick={(e) => { e.stopPropagation(); actions.reply(message); }}
          className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-full bg-card/80 text-muted-foreground opacity-0 shadow-sm transition-opacity hover:text-foreground focus-visible:opacity-100 group-hover/row:opacity-100 lg:flex"
        >
          <Reply className="h-4 w-4" />
        </button>
      )}
    </div>
  );
});

function Ticks({ status }: { status: string }) {
  if (status === "sending") return <Clock className="h-3 w-3" aria-label="جارٍ الإرسال" />;
  if (status === "failed") return <AlertCircle className="h-3.5 w-3.5 text-destructive" aria-label="فشل الإرسال" />;
  // The key makes the ticks pop once when the message is delivered or read.
  if (status === "read") return <CheckCheck key="read" className="chat-tick h-3.5 w-3.5 text-[#53bdeb]" aria-label="مقروءة" />;
  if (status === "delivered") return <CheckCheck key="delivered" className="chat-tick h-3.5 w-3.5" aria-label="وصلت" />;
  return <Check key="sent" className="h-3.5 w-3.5" aria-label="أُرسلت" />;
}

// Up to four tiles like WhatsApp; the last tile says how many more there are. Each opens the full photo.
function PhotoAlbum({ photos, onOpen }: { photos: ChatMessageRow[]; onOpen: (photo: ChatMessageRow) => void }) {
  const shown = photos.slice(0, 4);
  const more = photos.length - shown.length;
  return (
    <div className={cn("grid w-64 max-w-full gap-0.5 mb-1 rounded-lg overflow-hidden", shown.length === 3 ? "grid-cols-3" : "grid-cols-2")}>
      {shown.map((photo, i) => (
        <button key={photo.id} type="button" aria-label="فتح الصورة" onClick={(e) => { e.stopPropagation(); onOpen(photo); }} className="relative block aspect-square bg-muted">
          <img src={photo.media_url!} alt="صورة" loading="lazy" className="h-full w-full object-cover" />
          {more > 0 && i === shown.length - 1 && (
            <span className="absolute inset-0 flex items-center justify-center bg-black/50 text-2xl font-semibold text-white">+{more}</span>
          )}
        </button>
      ))}
    </div>
  );
}
