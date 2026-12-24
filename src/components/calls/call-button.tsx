import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Phone, Wrench } from "lucide-react";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { dropCall, startCall } from "@/modules/calls/calls.functions";
import { callInProgress, connectCall, newCallAudio } from "@/modules/calls/call-session";

/**
 * «اتصال» next to a ticket or a chat: the call goes out from the company's WhatsApp number through the system. The line takes
 * one call at a time, so a second person sees «الخط مشغول». Where the calling service is on, the call window opens and carries the
 * voice; elsewhere the attempt is recorded in the call log and a note says the feature is being built.
 */
export function CallButton(props: { opportunityId?: string | null; contactId?: string | null; iconOnly?: boolean; className?: string }) {
  const qc = useQueryClient();
  const startFn = useServerFn(startCall);
  const dropFn = useServerFn(dropCall);
  const call = useMutation({
    mutationFn: (_audio: AudioContext) => startFn({ data: { opportunityId: props.opportunityId ?? null, contactId: props.contactId ?? null } }),
    onSuccess: (r, audio) => {
      const refresh = () => qc.invalidateQueries({ queryKey: ["calls"] });
      refresh();
      if (!r.busy && r.line) {
        const callId = r.call.id as string;
        return void connectCall({ ...r.line, audio, onChange: refresh, onUnplaced: (reason) => void dropFn({ data: { callId, reason } }).then(refresh, () => {}) });
      }
      void audio.close();
      if (r.busy) toast.error("الخط مشغول بمكالمة أخرى، جرّب بعد قليل");
      else setNotice("shown");
    },
    onError: (e: unknown, audio) => {
      void audio.close();
      toast.error(e instanceof Error ? e.message : "تعذر بدء المكالمة");
    },
  });
  // While the calling service is being built, a click shows a small note that fades away by itself after 7 seconds.
  const [notice, setNotice] = useState<"off" | "shown" | "fading">("off");
  useEffect(() => {
    if (notice !== "shown") return;
    const fade = setTimeout(() => setNotice("fading"), 6300);
    const hide = setTimeout(() => setNotice("off"), 7000);
    return () => { clearTimeout(fade); clearTimeout(hide); };
  }, [notice]);
  const press = () => {
    if (callInProgress()) return void toast.error("أنت في مكالمة الآن");
    setNotice("off");
    call.mutate(newCallAudio());
  };
  if (!props.opportunityId && !props.contactId) return null;
  const note =
    notice !== "off" && typeof document !== "undefined"
      ? createPortal(
          <div
            role="status"
            dir="rtl"
            className={`pointer-events-none fixed inset-x-0 top-20 z-[70] flex justify-center px-4 transition-opacity duration-700 ${notice === "fading" ? "opacity-0" : "opacity-100 animate-in fade-in zoom-in-95"}`}
          >
            <div className="flex items-center gap-3 rounded-2xl border bg-background/95 px-5 py-3 shadow-xl backdrop-blur">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary"><Wrench className="h-4 w-4" /></span>
              <div>
                <p className="text-sm font-semibold">ميزة الاتصال قيد التطوير</p>
                <p className="text-xs text-muted-foreground">ستكون متاحة قريباً</p>
              </div>
            </div>
          </div>,
          document.body,
        )
      : null;
  const button = props.iconOnly ? (
    <Button size="icon" variant="outline" className={props.className ?? "h-9 w-9"} aria-label="اتصال" title="اتصال عبر واتساب" disabled={call.isPending} onClick={press}>
      <Phone className="h-4 w-4" />
    </Button>
  ) : (
    <Button size="sm" variant="outline" className={props.className ?? "gap-1"} disabled={call.isPending} onClick={press}>
      <Phone className="h-4 w-4" />
      {call.isPending ? "جارِ الاتصال..." : "اتصال"}
    </Button>
  );
  return (
    <>
      {button}
      {note}
    </>
  );
}
