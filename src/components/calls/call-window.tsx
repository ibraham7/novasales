import { useEffect, useState, useSyncExternalStore } from "react";
import { Mic, MicOff, Phone, PhoneOff, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CALL_STATUS_LABELS, formatDuration } from "@/modules/calls/call-model";
import { callStore, closeCallWindow, hangUp, toggleMute } from "@/modules/calls/call-session";

/** The small window of the call in progress. It stays while the employee moves between pages. */
export function CallWindow() {
  const call = useSyncExternalStore(callStore.subscribe, callStore.get, () => null);
  const [now, setNow] = useState(0);
  const phase = call?.phase;
  useEffect(() => {
    if (phase !== "in_call") return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [phase]);
  useEffect(() => {
    if (phase !== "ended") return;
    const t = setTimeout(closeCallWindow, 8000);
    return () => clearTimeout(t);
  }, [phase]);
  if (!call) return null;
  const state =
    phase === "connecting" ? "جارِ التجهيز..."
    : phase === "ringing" ? "يرن..."
    : phase === "in_call" ? formatDuration(Math.max(0, Math.floor((now - (call.answeredAt ?? now)) / 1000)))
    : `${call.result ? CALL_STATUS_LABELS[call.result] : "انتهت"}${call.seconds != null ? ` • ${formatDuration(call.seconds)}` : ""}`;
  return (
    <div role="dialog" aria-label="مكالمة" dir="rtl" className="fixed bottom-32 start-3 z-[70] w-72 max-w-[calc(100vw-1.5rem)] rounded-2xl border bg-background p-4 shadow-xl sm:bottom-6 sm:start-6">
      <div className="flex items-center gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary"><Phone className="h-5 w-5" /></span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{call.name}</p>
          <p aria-live="polite" className="text-xs tabular-nums text-muted-foreground">{state}</p>
        </div>
        {phase === "ended" && <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="إغلاق" onClick={closeCallWindow}><X className="h-4 w-4" /></Button>}
      </div>
      {phase === "ended" && call.message && <p className="mt-2 text-xs text-destructive">{call.message}</p>}
      {phase !== "ended" && (
        <div className="mt-3 flex gap-2">
          <Button size="sm" variant={call.muted ? "secondary" : "outline"} className="flex-1 gap-1" disabled={phase !== "in_call"} aria-pressed={call.muted} onClick={toggleMute}>
            {call.muted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            {call.muted ? "الصوت مكتوم" : "كتم"}
          </Button>
          <Button size="sm" variant="destructive" className="flex-1 gap-1" onClick={hangUp}><PhoneOff className="h-4 w-4" />إنهاء</Button>
        </div>
      )}
    </div>
  );
}
