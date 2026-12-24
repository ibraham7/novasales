import { useEffect, useRef } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ChevronLeft, ChevronRight, ExternalLink, Forward, Reply, X } from "lucide-react";
import type { ChatMessageRow } from "@/modules/messaging/chat-view-model";

const BUTTON = "flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/25 disabled:opacity-30";

/** The chat's photos on the whole screen: swipe or use the arrows to go through them, reply to one or forward it. */
export function PhotoViewer({ photos, current, onChange, onClose, onReply, onForward }: {
  photos: ChatMessageRow[];
  current: ChatMessageRow | null;
  onChange: (photo: ChatMessageRow) => void;
  onClose: () => void;
  onReply: (photo: ChatMessageRow) => void;
  onForward: (photo: ChatMessageRow) => void;
}) {
  const at = current ? photos.findIndex((p) => p.id === current.id) : -1;
  const photo = photos[at];
  const older = photos[at - 1];
  const newer = photos[at + 1];
  const start = useRef<number | null>(null);

  // A photo that left the chat (or never was in it) closes the viewer.
  useEffect(() => { if (current && !photo) onClose(); }, [current, photo]);

  return (
    <DialogPrimitive.Root open={!!photo} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/90 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          dir="rtl"
          className="fixed inset-0 z-50 flex flex-col outline-none data-[state=open]:animate-in data-[state=open]:zoom-in-95 data-[state=open]:fade-in-0 duration-200"
          onKeyDown={(e) => {
            if (e.key === "ArrowRight" && older) onChange(older);
            if (e.key === "ArrowLeft" && newer) onChange(newer);
          }}
          onTouchStart={(e) => { start.current = e.touches.length === 1 ? e.touches[0].clientX : null; }}
          onTouchEnd={(e) => {
            const dx = start.current === null ? 0 : (e.changedTouches[0]?.clientX ?? 0) - start.current;
            start.current = null;
            if (dx > 60 && newer) onChange(newer);
            if (dx < -60 && older) onChange(older);
          }}
        >
          <DialogPrimitive.Title className="sr-only">الصورة</DialogPrimitive.Title>
          {photo && (
            <>
              <div className="flex items-center gap-2 p-3 pt-[calc(env(safe-area-inset-top)+12px)]">
                <DialogPrimitive.Close aria-label="إغلاق" className={BUTTON}><X className="h-5 w-5" /></DialogPrimitive.Close>
                <span className="flex-1 text-center text-sm text-white/80">{at + 1} / {photos.length}</span>
                {!photo.id.startsWith("pending-") && <button type="button" aria-label="رد" title="رد" className={BUTTON} onClick={() => onReply(photo)}><Reply className="h-5 w-5" /></button>}
                {!photo.id.startsWith("pending-") && <button type="button" aria-label="تحويل" title="تحويل" className={BUTTON} onClick={() => onForward(photo)}><Forward className="h-5 w-5" /></button>}
                <a href={photo.media_url!} target="_blank" rel="noreferrer" aria-label="فتح في صفحة جديدة" title="فتح في صفحة جديدة" className={BUTTON}><ExternalLink className="h-5 w-5" /></a>
              </div>
              <div className="relative flex min-h-0 flex-1 items-center justify-center px-2" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
                <img key={photo.id} src={photo.media_url!} alt="صورة" className="max-h-full max-w-full object-contain animate-in fade-in-0 duration-150" />
                <button type="button" aria-label="الصورة الأقدم" disabled={!older} onClick={() => older && onChange(older)} className={`${BUTTON} absolute right-3 max-sm:hidden`}><ChevronRight className="h-6 w-6" /></button>
                <button type="button" aria-label="الصورة الأحدث" disabled={!newer} onClick={() => newer && onChange(newer)} className={`${BUTTON} absolute left-3 max-sm:hidden`}><ChevronLeft className="h-6 w-6" /></button>
              </div>
              <div dir="auto" className="min-h-12 max-h-32 overflow-y-auto whitespace-pre-wrap p-4 text-center text-sm text-white">{photo.content}</div>
            </>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
