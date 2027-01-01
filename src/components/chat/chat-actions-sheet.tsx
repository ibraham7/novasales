import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { Archive, BellOff, Bell, Eraser, Info, ListPlus, MailOpen, Mail, Pin, PinOff } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export type ChatFlags = { pinned: boolean; muted: boolean; markedUnread: boolean };

function Item({ icon, label, onClick, tone }: { icon: ReactNode; label: string; onClick?: () => void; tone?: "danger" }) {
  return (
    <button type="button" onClick={onClick} className={`flex w-full items-center gap-3 border-b p-3 text-right text-sm last:border-b-0 hover:bg-accent ${tone === "danger" ? "text-destructive" : ""}`}>
      <span className="[&_svg]:h-4 [&_svg]:w-4">{icon}</span>
      {label}
    </button>
  );
}

/**
 * The options of one chat. «more» (opened from the swipe) has: mute, info, add to list, clear. «all» (the ⋯ button on a computer,
 * where there is no swiping) also has pin, mark as unread and move to the trash.
 */
export function ChatActionsSheet({ open, onOpenChange, title, chatId, opportunityId, flags, mode, canTrash, onFlag, onAddToList, onClear, onTrash }: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: string;
  chatId: string | null;
  opportunityId: string | null;
  flags: ChatFlags;
  mode: "more" | "all";
  canTrash: boolean;
  onFlag: (patch: Partial<ChatFlags>) => void;
  onAddToList: () => void;
  onClear: () => void;
  onTrash: () => void;
}) {
  const close = (fn: () => void) => () => { onOpenChange(false); fn(); };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent dir="rtl" className="max-w-sm gap-0 p-0">
        <DialogHeader className="border-b p-4"><DialogTitle className="truncate text-base">{title}</DialogTitle></DialogHeader>
        <div className="overflow-hidden rounded-b-lg">
          {mode === "all" && chatId && <Item icon={flags.pinned ? <PinOff /> : <Pin />} label={flags.pinned ? "إلغاء التثبيت" : "تثبيت المحادثة"} onClick={close(() => onFlag({ pinned: !flags.pinned }))} />}
          {mode === "all" && chatId && <Item icon={flags.markedUnread ? <MailOpen /> : <Mail />} label={flags.markedUnread ? "تعليم كمقروءة" : "تعليم كغير مقروءة"} onClick={close(() => onFlag({ markedUnread: !flags.markedUnread }))} />}
          {chatId && <Item icon={flags.muted ? <Bell /> : <BellOff />} label={flags.muted ? "إلغاء الكتم" : "كتم المحادثة"} onClick={close(() => onFlag({ muted: !flags.muted }))} />}
          {opportunityId && chatId ? (
            <Link to="/chat/$chatId" params={{ chatId: chatId ?? "" }} search={{ info: 1 }} onClick={() => onOpenChange(false)} className="flex w-full items-center gap-3 border-b p-3 text-right text-sm hover:bg-accent">
              <Info className="h-4 w-4" /> معلومات العميل والتذكرة
            </Link>
          ) : (
            <Item icon={<Info />} label={chatId ? "معلومات (لا توجد تذكرة لهذه المحادثة)" : "لا توجد محادثة لهذه التذكرة بعد"} />
          )}
          {chatId && <Item icon={<ListPlus />} label="إضافة إلى قائمة" onClick={close(onAddToList)} />}
          {chatId && <Item icon={<Eraser />} label="مسح المحادثة" tone="danger" onClick={close(onClear)} />}
          {mode === "all" && canTrash && opportunityId && <Item icon={<Archive />} label="أرشفة المحادثة" tone="danger" onClick={close(onTrash)} />}
        </div>
      </DialogContent>
    </Dialog>
  );
}
