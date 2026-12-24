import { useEffect, useRef } from "react";
import { fitBars } from "@/lib/voice-recording";
import { BAR_MS, type VoiceCapture, type VoicePreview } from "./voice-capture";

const BAR = 3, STEP = 5;

/**
 * The waveform of the note. While recording, new bars enter on the left and the older ones glide to the right; paused, the whole
 * note is shown and a press jumps to that moment. Drawn on a canvas, so nothing is re-rendered 60 times a second.
 */
export function VoiceWave({ capture, preview, live }: { capture: VoiceCapture; preview: VoicePreview | null; live: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current, g = canvas?.getContext("2d");
    if (!canvas || !g) return;
    let frame = 0;
    const draw = () => {
      const w = canvas.clientWidth, h = canvas.clientHeight, dpr = window.devicePixelRatio || 1;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      g.fillStyle = getComputedStyle(canvas).color;
      const bar = (x: number, v: number, alpha: number) => {
        const tall = Math.max(BAR, v * h);
        g.globalAlpha = alpha;
        g.beginPath();
        g.roundRect(x, (h - tall) / 2, BAR, tall, BAR / 2);
        g.fill();
      };
      if (live) {
        const glide = Math.min(1, Math.max(0, capture.elapsed() / BAR_MS - capture.bars.length));
        for (let i = 0; i * STEP < w + STEP; i++) {
          const x = (i + glide - 1) * STEP, v = capture.bars[capture.bars.length - 1 - i];
          // Older bars fade out at the far end; before anything is said there are only dots.
          bar(x, v ?? 0, (v === undefined ? 0.25 : 0.9) * Math.min(1, (w - x) / 28));
        }
      } else {
        const bars = fitBars(capture.bars, Math.floor(w / STEP));
        const step = bars.length ? w / bars.length : STEP;
        const played = preview ? preview.position() / Math.max(0.01, preview.duration) : 0;
        bars.forEach((v, i) => bar(w - (i + 1) * step + (step - BAR) / 2, v, (i + 0.5) / bars.length <= played ? 1 : 0.35));
      }
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [capture, preview, live]);
  return (
    <canvas
      ref={ref}
      aria-hidden
      className={`h-7 min-w-0 flex-1 text-primary ${!live && preview ? "cursor-pointer touch-none" : ""}`}
      onPointerDown={(e) => { if (live || !preview) return; const r = e.currentTarget.getBoundingClientRect(); preview.seek(1 - (e.clientX - r.left) / r.width); }}
    />
  );
}
