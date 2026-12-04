import { useRef } from "react";
import { Mic } from "lucide-react";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

export type HoldState = { holding: boolean; locked: boolean; dx: number; dy: number };
export const IDLE_HOLD: HoldState = { holding: false, locked: false, dx: 0, dy: 0 };
const CANCEL_DX = 90; // drag right this far to throw the recording away
const LOCK_DY = -80; // drag up this far to lock the recording (hands free)
const MIN_MS = 700;

/**
 * WhatsApp style microphone: press and hold to record, release to send, drag right to cancel, drag up to lock.
 * `voice` is the recorder hook; the parent shows the recording bar from `state`.
 */
export function HoldMicButton({
  voice,
  state,
  onState,
  disabled,
}: {
  voice: { start: () => Promise<void>; stop: (send: boolean) => void };
  state: HoldState;
  onState: (s: HoldState) => void;
  disabled?: boolean;
}) {
  const origin = useRef<{ x: number; y: number; at: number } | null>(null);
  const down = useRef(false);
  const latest = useRef<HoldState>(IDLE_HOLD);
  const push = (s: HoldState) => {
    latest.current = s;
    onState(s);
  };

  const onDown = async (e: React.PointerEvent<HTMLButtonElement>) => {
    if (disabled) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    down.current = true;
    origin.current = { x: e.clientX, y: e.clientY, at: Date.now() };
    push({ holding: true, locked: false, dx: 0, dy: 0 });
    await voice.start();
    // Let go before the microphone was ready: nothing to keep.
    if (!down.current && !latest.current.locked) voice.stop(false);
  };

  const onMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!down.current || !origin.current || latest.current.locked) return;
    const dx = e.clientX - origin.current.x;
    const dy = e.clientY - origin.current.y;
    if (dy <= LOCK_DY && dx < CANCEL_DX) {
      push({ holding: true, locked: true, dx: 0, dy: 0 });
      return;
    }
    push({ holding: true, locked: false, dx: Math.max(0, dx), dy: Math.min(0, dy) });
  };

  const onUp = () => {
    if (!down.current) return;
    down.current = false;
    const s = latest.current;
    const held = Date.now() - (origin.current?.at ?? Date.now());
    if (s.locked) {
      push({ ...s, holding: false }); // stays recording; the bar's send / cancel buttons take over
      return;
    }
    const cancelled = s.dx >= CANCEL_DX;
    push(IDLE_HOLD);
    if (cancelled) {
      voice.stop(false);
    } else if (held < MIN_MS) {
      voice.stop(false);
      toast.message("اضغط مطوّلاً على الميكروفون للتسجيل");
    } else {
      voice.stop(true);
    }
  };

  const cancelling = state.dx >= CANCEL_DX;
  return (
    <button
      type="button"
      data-tour="chat-mic"
      aria-label="اضغط مطوّلاً لتسجيل رسالة صوتية"
      title="اضغط مطوّلاً للتسجيل"
      disabled={disabled}
      onPointerDown={(e) => void onDown(e)}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onContextMenu={(e) => e.preventDefault()}
      style={{ touchAction: "none", transform: state.holding ? `translate(${state.dx}px, ${state.dy}px) scale(1.25)` : undefined }}
      className={cn(
        "h-10 w-10 rounded-full shrink-0 flex items-center justify-center border select-none transition-colors",
        state.holding ? (cancelling ? "bg-destructive text-white border-destructive" : "bg-red-500 text-white border-red-500") : "bg-background hover:bg-accent",
      )}
    >
      <Mic className="h-4 w-4" />
    </button>
  );
}
