import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronRight, ChevronUp, Lock, LockOpen, Mic, Pause, Play, Send, Trash2 } from "lucide-react";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { CANCEL_PX, LOCK_PX, MIN_RECORDING_BYTES, clock, dragResult, releaseAction } from "@/lib/voice-recording";
import { VoiceCapture, VoicePreview } from "./voice-capture";
import { VoiceWave } from "./voice-wave";

type Phase = "idle" | "hold" | "locked" | "paused" | "trash";
const buzz = (ms: number) => { try { navigator.vibrate?.(ms); } catch { /* not allowed here */ } };
const icon = "flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition active:scale-90";

/**
 * The WhatsApp microphone. Hold to talk and let go to send; slide right to throw away; slide up to lock and talk hands free.
 * With a mouse one click records hands free. A locked note can be paused, listened to, continued, deleted or sent.
 *
 * Put it as the last item of a `relative overflow-x-clip` form: while recording, its bar covers the form's row, and the big pulsing
 * microphone at the edge must not widen the page. `barClass` = the form's padding.
 * Give it a `key` of the chat, so changing chat drops a recording and frees the microphone.
 */
export function VoiceRecorder({ onRecorded, disabled, tour, barClass }: { onRecorded: (file: File) => void; disabled?: boolean; tour?: string; barClass?: string }) {
  const [phase, setPhaseState] = useState<Phase>("idle");
  const [capture, setCapture] = useState<VoiceCapture | null>(null);
  const [preview, setPreview] = useState<VoicePreview | null>(null);
  const [playing, setPlaying] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  const now = useRef<{ phase: Phase; capture: VoiceCapture | null; preview: VoicePreview | null }>({ phase: "idle", capture: null, preview: null });
  const press = useRef<{ x: number; y: number; at: number; down: boolean } | null>(null);
  const attempt = useRef(0);
  const root = useRef<HTMLDivElement>(null);
  const time = useRef<HTMLSpanElement>(null);
  const sendButton = useRef<HTMLButtonElement>(null);
  const done = useRef(onRecorded);
  done.current = onRecorded;

  const setPhase = useCallback((p: Phase) => { now.current.phase = p; setPhaseState(p); }, []);
  const css = (name: string, value: string | number) => root.current?.style.setProperty(name, String(value));
  const drag = (x: number, y: number) => { css("--vr-x", `${x}px`); css("--vr-y", `${-y}px`); css("--vr-cancel", x / CANCEL_PX); css("--vr-lock", y / LOCK_PX); };
  const dropPreview = useCallback(() => { now.current.preview?.close(); now.current.preview = null; setPreview(null); setPlaying(false); }, []);
  const keep = (c: VoiceCapture | null) => { now.current.capture = c; setCapture(c); };

  const cancel = useCallback((animate = true) => {
    attempt.current++;
    dropPreview();
    now.current.capture?.cancel();
    keep(null);
    if (!animate) return setPhase("idle");
    buzz(30);
    setPhase("trash");
  }, [dropPreview, setPhase]);

  const send = useCallback(async () => {
    const c = now.current.capture;
    if (!c) return;
    attempt.current++;
    now.current.capture = null; // a second press while the file closes does nothing
    dropPreview();
    const file = await c.finish();
    setCapture(null);
    setPhase("idle");
    if (file.size >= MIN_RECORDING_BYTES) done.current(file);
  }, [dropPreview, setPhase]);

  const pause = useCallback(async () => {
    const c = now.current.capture;
    if (!c) return;
    setPhase("paused");
    const blob = await c.pause();
    if (now.current.capture !== c || now.current.phase !== "paused") return;
    // If this browser cannot read an unfinished recording, only listening is missing; continuing and sending still work.
    const p = await VoicePreview.open(blob, () => setPlaying(false)).catch(() => null);
    if (now.current.capture !== c || now.current.phase !== "paused") return p?.close();
    now.current.preview = p;
    setPreview(p);
  }, [setPhase]);

  const lock = () => { buzz(20); drag(0, 0); setPhase("locked"); };

  const begin = async (handsFree: boolean) => {
    if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices?.getUserMedia) return void toast.error("المتصفح لا يدعم تسجيل الصوت، أو الصفحة ليست على رابط آمن (https)");
    const mine = ++attempt.current;
    setHint(null);
    drag(0, 0);
    setPhase(handsFree ? "locked" : "hold");
    try {
      const c = await VoiceCapture.open({ onLimit: () => void send(), onInterrupted: () => void pause() });
      if (mine !== attempt.current) return c.cancel();
      buzz(15);
      keep(c);
    } catch {
      if (mine !== attempt.current) return;
      setPhase("idle");
      toast.error("تعذّر الوصول للميكروفون. اسمح للموقع باستعماله من إعدادات المتصفح.");
    }
  };

  const onDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (disabled || e.button !== 0 || now.current.phase !== "idle") return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    press.current = { x: e.clientX, y: e.clientY, at: performance.now(), down: true };
    void begin(false);
  };
  const onMove = (e: React.PointerEvent) => {
    const p = press.current;
    if (!p?.down || now.current.phase !== "hold") return;
    const d = dragResult(e.clientX - p.x, e.clientY - p.y);
    if (d.action === "cancel") { p.down = false; cancel(); }
    else if (d.action === "lock") { p.down = false; lock(); }
    else drag(d.x, d.y);
  };
  const onUp = (e: React.PointerEvent) => {
    const p = press.current;
    if (!p?.down) return;
    p.down = false;
    if (now.current.phase !== "hold") return;
    const action = releaseAction({ heldMs: performance.now() - p.at, mouse: e.pointerType === "mouse", ready: !!now.current.capture });
    if (action === "send") return void send();
    if (action === "lock") return lock();
    cancel(false);
    setHint("اضغط مطوّلاً للتسجيل، وأفلت للإرسال");
  };
  // The system took the finger away (a notification, a call): nothing is sent by accident and nothing is lost.
  const onSystemCancel = () => { if (press.current?.down) { press.current.down = false; if (now.current.phase === "hold") lock(); } };

  const continueRecording = () => { dropPreview(); now.current.capture?.resume(); buzz(15); setPhase("locked"); };
  const togglePlay = () => { const p = now.current.preview; if (!p) return; if (p.playing) p.pause(); else p.play(); setPlaying(p.playing); };

  // The clock and the pulse follow the voice directly, without re-rendering.
  const active = phase !== "idle" && phase !== "trash";
  useEffect(() => {
    if (!active) return;
    let frame = 0, soft = 0;
    const tick = () => {
      const { capture: c, preview: p } = now.current;
      soft += ((c?.level() ?? 0) - soft) * 0.25;
      css("--vr-level", soft.toFixed(3));
      const seconds = p && (p.playing || p.position() > 0) ? p.position() : (c?.elapsed() ?? 0) / 1000;
      if (time.current) time.current.textContent = clock(Math.floor(seconds));
      frame = requestAnimationFrame(tick);
    };
    tick();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancel(); } };
    window.addEventListener("keydown", onKey, true);
    return () => { cancelAnimationFrame(frame); window.removeEventListener("keydown", onKey, true); };
  }, [active, cancel]);
  // Hands free, Enter sends (the button can take the focus only once the microphone is on). It also closes a phone's keyboard.
  const ready = (phase === "locked" || phase === "paused") && !!capture;
  useEffect(() => { if (ready) sendButton.current?.focus({ preventScroll: true, focusVisible: false } as FocusOptions); }, [ready]);
  useEffect(() => {
    if (phase !== "trash") return;
    const t = setTimeout(() => setPhase("idle"), 850);
    return () => clearTimeout(t);
  }, [phase, setPhase]);
  useEffect(() => {
    if (!hint) return;
    const t = setTimeout(() => setHint(null), 2500);
    return () => clearTimeout(t);
  }, [hint]);
  // Leaving the page or the chat drops the recording and frees the microphone.
  useEffect(() => {
    const all = now.current;
    return () => { attempt.current++; all.preview?.close(); all.capture?.cancel(); all.capture = null; };
  }, []);

  const holding = phase === "hold";
  const clockText = <span ref={time} className="min-w-9 text-sm font-semibold tabular-nums">0:00</span>;
  return (
    <div ref={root} className="contents">
      {phase !== "idle" && (
        <div className={cn("absolute inset-x-0 top-0 z-10 flex h-full items-start bg-card", barClass)}>
          <div className="flex h-10 w-full min-w-0 items-center gap-2 animate-in fade-in duration-150">
            {phase === "hold" && (
              <div role="status" className="flex min-w-0 flex-1 items-center gap-2 ps-2 pe-14">
                <Mic className="h-5 w-5 shrink-0 text-red-500 vr-blink" />
                {clockText}
                <span className="vr-slide flex min-w-0 flex-1 items-center justify-center gap-1 text-sm text-muted-foreground">
                  <ChevronRight className="vr-nudge h-4 w-4 shrink-0" />
                  <span className="vr-shimmer truncate">اسحب للإلغاء</span>
                </span>
              </div>
            )}
            {phase === "trash" && (
              <div role="status" aria-label="حُذف التسجيل" className="relative h-10 w-10 text-muted-foreground">
                <Mic className="vr-toss absolute start-2.5 top-2.5 h-5 w-5 text-red-500" />
                <svg viewBox="0 0 24 24" className="vr-bin absolute start-2 top-2 h-6 w-6 overflow-visible" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path className="vr-lid" d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                  <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M10 11v6M14 11v6" />
                </svg>
              </div>
            )}
            {(phase === "locked" || phase === "paused") && (
              <>
                <button type="button" onClick={() => cancel()} aria-label="حذف التسجيل" title="حذف" className={cn(icon, "text-muted-foreground hover:bg-destructive/10 hover:text-destructive")}><Trash2 className="h-5 w-5" /></button>
                <div className="flex min-w-0 flex-1 items-center gap-2 rounded-full bg-muted px-3 animate-in zoom-in-95 duration-200">
                  {phase === "paused" ? (
                    <button type="button" onClick={togglePlay} disabled={!preview} aria-label={playing ? "إيقاف السماع" : "سماع التسجيل"} className="flex h-9 w-7 shrink-0 items-center justify-center text-foreground transition active:scale-90 disabled:opacity-30">
                      {playing ? <Pause className="h-5 w-5 fill-current" /> : <Play className="h-5 w-5 fill-current" />}
                    </button>
                  ) : (
                    <span className="flex h-9 w-3 shrink-0 items-center"><span className="vr-blink h-2.5 w-2.5 rounded-full bg-red-500" /></span>
                  )}
                  {clockText}
                  {capture ? <VoiceWave capture={capture} preview={preview} live={phase === "locked"} /> : <span className="flex-1 text-xs text-muted-foreground">جارِ تشغيل الميكروفون...</span>}
                </div>
                {phase === "locked" ? (
                  <button type="button" onClick={() => void pause()} disabled={!capture} aria-label="إيقاف مؤقت" title="إيقاف مؤقت" className={cn(icon, "text-red-500 hover:bg-red-500/10 disabled:opacity-40")}><Pause className="h-5 w-5 fill-current" /></button>
                ) : (
                  <button type="button" onClick={continueRecording} disabled={!capture?.canResume} aria-label="متابعة التسجيل" title="متابعة التسجيل" className={cn(icon, "text-red-500 hover:bg-red-500/10 disabled:opacity-40")}><Mic className="h-5 w-5" /></button>
                )}
                <button ref={sendButton} type="button" onClick={() => void send()} disabled={!capture} aria-label="إرسال الرسالة الصوتية" title="إرسال" className={cn(icon, "bg-primary text-primary-foreground shadow-sm animate-in zoom-in-50 duration-200 disabled:opacity-50")}><Send className="h-4 w-4" /></button>
              </>
            )}
          </div>
        </div>
      )}

      <div className={cn("relative h-10 w-10 shrink-0", holding && "z-20", !holding && phase !== "idle" && "invisible")}>
        {holding && (
          <div aria-hidden className="vr-lockpill absolute bottom-full left-1/2 mb-12 flex w-11 flex-col items-center gap-2 rounded-full border bg-popover py-3 text-muted-foreground shadow-lg">
            <span className="relative h-5 w-5"><LockOpen className="vr-open absolute inset-0 h-5 w-5" /><Lock className="vr-shut absolute inset-0 h-5 w-5 text-primary" /></span>
            <ChevronUp className="vr-lift h-4 w-4" />
          </div>
        )}
        {hint && <div role="status" className="absolute bottom-full left-0 z-30 mb-2 whitespace-nowrap rounded-lg bg-foreground px-3 py-1.5 text-xs text-background shadow-lg animate-in fade-in slide-in-from-bottom-2">{hint}</div>}
        <button
          type="button"
          data-tour={tour}
          aria-label="تسجيل رسالة صوتية"
          title="اضغط مطوّلاً للتسجيل، أو نقرة واحدة بالماوس"
          disabled={disabled}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onSystemCancel}
          onMouseDown={(e) => e.preventDefault()}
          // Only the keyboard: a press with a finger or a mouse is handled above.
          onClick={(e) => { if (e.detail === 0 && now.current.phase === "idle") void begin(true); }}
          onContextMenu={(e) => e.preventDefault()}
          className={cn("vr-mic relative h-10 w-10 touch-none select-none rounded-full [-webkit-touch-callout:none] disabled:opacity-50", holding && "vr-held")}
        >
          {holding && <><span className="vr-halo vr-halo-2" /><span className="vr-halo" /></>}
          <span className={cn("vr-face absolute inset-0 flex items-center justify-center rounded-full border transition-[transform,background-color,color] duration-200", holding ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-accent")}><Mic className="h-4 w-4" /></span>
        </button>
      </div>
    </div>
  );
}
