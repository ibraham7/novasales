import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Check, Plus, Trash2 } from "lucide-react";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { createChatLabel, deleteChatLabel, setChatLabel, LIST_COLORS } from "@/modules/messaging/chat-lists.functions";

export type ChatLabel = { id: string; name: string; color: string };

/** «Add to list»: my own lists; tick the ones this chat belongs to, make a new one, or remove one. */
export function ChatListsDialog({ open, onOpenChange, sessionId, title, labels, selected }: { open: boolean; onOpenChange: (v: boolean) => void; sessionId: string | null; title: string; labels: ChatLabel[]; selected: string[] }) {
  const qc = useQueryClient();
  const toggleFn = useServerFn(setChatLabel);
  const createFn = useServerFn(createChatLabel);
  const deleteFn = useServerFn(deleteChatLabel);
  const [name, setName] = useState("");
  const [color, setColor] = useState<string>(LIST_COLORS[0]);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["chats-enriched"] });
    return qc.invalidateQueries({ queryKey: ["my-chat-meta"] });
  };
  const toggle = useMutation({
    mutationFn: (v: { sessionId: string; labelId: string; on: boolean }) => toggleFn({ data: v }),
    onSuccess: (_r, v) => { refresh(); if (v.on) toast.success("تمت الإضافة إلى القائمة"); },
    onError: (e: Error) => toast.error(e.message),
  });
  const create = useMutation({
    mutationFn: async (v: { sessionId: string | null; name: string; color: string }) => {
      const label = await createFn({ data: { name: v.name, color: v.color as any } });
      if (v.sessionId) await toggleFn({ data: { sessionId: v.sessionId, labelId: label.id, on: true } });
      return label;
    },
    onSuccess: (_r, v) => { setName(""); refresh(); toast.success(v.sessionId ? "أُنشئت القائمة وأُضيفت المحادثة إليها" : "أُنشئت القائمة"); },
    onError: (e: Error) => toast.error(e.message),
  });
  const remove = useMutation({
    mutationFn: (id: string) => deleteFn({ data: { id } }),
    onSuccess: () => { refresh(); toast.success("حُذفت القائمة (المحادثات نفسها لم تُمسّ)"); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent dir="rtl" className="max-h-[85vh] max-w-md overflow-y-auto">
        <DialogHeader><DialogTitle>{sessionId ? "اختر قائمة" : "قوائمي"}</DialogTitle></DialogHeader>
        <p className="truncate text-xs text-muted-foreground">{sessionId ? title : "أنشئ قوائم لتصنيف محادثاتك (مثل: وجه إعلامي، عميل جديد). تظهر كشرائح فوق المحادثات، وهي لك وحدك."}</p>
        <div className="space-y-2 rounded-lg border p-3">
          <p className="text-xs font-medium">قائمة جديدة</p>
          <div className="flex gap-2">
            <Input value={name} maxLength={40} placeholder="مثال: وجه إعلامي" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && name.trim()) create.mutate({ sessionId, name, color }); }} />
            <Button size="icon" disabled={!name.trim() || create.isPending} onClick={() => create.mutate({ sessionId, name, color })} aria-label="إنشاء القائمة"><Plus className="h-4 w-4" /></Button>
          </div>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="لون القائمة">
            {LIST_COLORS.map((c) => (
              <button key={c} type="button" role="radio" aria-checked={color === c} onClick={() => setColor(c)} className={cn("flex h-6 w-6 items-center justify-center rounded-full ring-offset-2", color === c && "ring-2 ring-primary")} style={{ background: c }}>
                {color === c && <Check className="h-3.5 w-3.5 text-white" />}
              </button>
            ))}
          </div>
        </div>
        {labels.length === 0 && <p className="py-2 text-center text-sm text-muted-foreground">ما عندك قوائم بعد. أنشئ واحدة من فوق.</p>}
        <ul className="divide-y rounded-lg border">
          {labels.map((l) => {
            const on = selected.includes(l.id);
            return (
              <li key={l.id} className="flex items-center gap-3 p-2.5">
                <button type="button" disabled={toggle.isPending || !sessionId} onClick={() => { if (sessionId) toggle.mutate({ sessionId, labelId: l.id, on: !on }); }} className="flex flex-1 items-center gap-3 text-right text-sm disabled:cursor-default">
                  <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: l.color }} />
                  <span className="flex-1 truncate">{l.name}</span>
                  {sessionId && <span className={cn("flex h-5 w-5 items-center justify-center rounded-full border", on ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/40")}>{on && <Check className="h-3.5 w-3.5" />}</span>}
                </button>
                <button type="button" aria-label={`حذف القائمة ${l.name}`} className="text-muted-foreground hover:text-destructive" onClick={() => { if (window.confirm(`حذف القائمة «${l.name}»؟ المحادثات نفسها لا تُحذف.`)) remove.mutate(l.id); }}><Trash2 className="h-4 w-4" /></button>
              </li>
            );
          })}
        </ul>
        <Button onClick={() => onOpenChange(false)}>تم</Button>
      </DialogContent>
    </Dialog>
  );
}
