import type { CallStatus } from "./call-model";

/**
 * The employee's side of the one call in progress: microphone and loudspeaker, and the connection to the calling service.
 * It lives outside React, so moving between pages does not drop the call.
 */
export interface CallView {
  phase: "connecting" | "ringing" | "in_call" | "ended";
  name: string;
  muted: boolean;
  answeredAt: number | null;
  result: CallStatus | null;
  seconds: number | null;
  message: string | null;
}

let view: CallView | null = null;
const listeners = new Set<() => void>();
const set = (next: CallView | null) => { view = next; listeners.forEach((f) => f()); };
const patch = (p: Partial<CallView>) => view && set({ ...view, ...p });

export const callStore = {
  get: () => view,
  subscribe: (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; },
};

let cleanup: (() => void) | null = null;
let socket: WebSocket | null = null;
let stream: MediaStream | null = null;

export const callInProgress = () => !!view && view.phase !== "ended";

const keepPage = (e: BeforeUnloadEvent) => e.preventDefault();

function end(result: CallStatus, more: Partial<CallView> = {}) {
  if (!callInProgress()) return;
  cleanup?.();
  patch({ phase: "ended", result, ...more });
}

export function hangUp() {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "hangup" }));
  end(view?.answeredAt ? "answered" : "cancelled", { seconds: view?.answeredAt ? Math.round((Date.now() - view.answeredAt) / 1000) : null });
}
export function toggleMute() {
  if (!view || !stream) return;
  const muted = !view.muted;
  stream.getAudioTracks().forEach((t) => { t.enabled = !muted; });
  patch({ muted });
}
export const closeCallWindow = () => { if (!callInProgress()) set(null); };

/** Made inside the click itself: some browsers allow sound only then. */
export const newCallAudio = () => new AudioContext({ latencyHint: "interactive" });

/**
 * Connects the employee to the line. `onUnplaced` runs when the call never reached the service (no microphone, no connection),
 * so its record does not keep the line taken.
 */
export async function connectCall(input: { ticket: string; url: string; name: string; audio: AudioContext; onUnplaced: (reason: string) => void; onChange: () => void }) {
  const { audio } = input;
  let mic: MediaStream | null = null;
  let ws: WebSocket | null = null;
  let done = false;
  let heard = false;
  cleanup = () => {
    if (done) return;
    done = true;
    window.removeEventListener("beforeunload", keepPage);
    mic?.getTracks().forEach((t) => t.stop());
    void audio.close().catch(() => {});
    // Give the «hangup» a moment to leave.
    setTimeout(() => ws?.close(), 300);
    socket = null; stream = null; cleanup = null;
    input.onChange();
  };
  set({ phase: "connecting", name: input.name, muted: false, answeredAt: null, result: null, seconds: null, message: null });
  window.addEventListener("beforeunload", keepPage);
  const fail = (message: string) => {
    if (done) return;
    if (!heard) input.onUnplaced(message);
    end("failed", { message });
  };

  try {
    if (!navigator.mediaDevices?.getUserMedia) return fail("المتصفح لا يدعم استخدام الميكروفون");
    try {
      mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch {
      return fail("اسمح للموقع باستخدام الميكروفون ثم حاول من جديد");
    }
    // Hung up while the browser was asking for the microphone.
    if (done) { mic.getTracks().forEach((t) => t.stop()); input.onUnplaced("أُلغيت قبل الاتصال"); return; }
    stream = mic;
    await audio.audioWorklet.addModule("/call-audio-worklet.js?v=2");
    await audio.resume();
    if (done) { input.onUnplaced("أُلغيت قبل الاتصال"); return; }
    const micNode = new AudioWorkletNode(audio, "call-mic", { numberOfOutputs: 0 });
    const speaker = new AudioWorkletNode(audio, "call-speaker", { numberOfInputs: 0, outputChannelCount: [2] });
    audio.createMediaStreamSource(mic).connect(micNode);
    speaker.connect(audio.destination);

    const line = new WebSocket(new URL(input.url, location.href.replace(/^http/, "ws")));
    ws = line; socket = line;
    line.binaryType = "arraybuffer";
    line.onopen = () => line.send(JSON.stringify({ ticket: input.ticket }));
    micNode.port.onmessage = (e) => { if (view?.phase === "in_call" && line.readyState === WebSocket.OPEN && line.bufferedAmount < 32_000) line.send(e.data); };
    line.onmessage = (e) => {
      if (done) return;
      heard = true;
      if (typeof e.data !== "string") return speaker.port.postMessage(e.data, [e.data]);
      const m = JSON.parse(e.data) as { type: string; code?: string; message?: string; status?: CallStatus; seconds?: number | null; reason?: string | null; final?: boolean };
      if (m.type === "refused") {
        // The service records the other refusals itself; a ticket it did not accept has no record to report on.
        if (m.code === "ticket" || m.code === "origin") heard = false;
        return m.code === "busy" ? end("busy", { message: m.message ?? null }) : fail(m.message || "تعذر بدء المكالمة");
      }
      if (m.final && m.status) return end(m.status, { seconds: m.seconds ?? null, message: m.reason ?? null });
      if (m.status === "ringing") patch({ phase: "ringing" });
      if (m.status === "in_call") patch({ phase: "in_call", answeredAt: Date.now() });
    };
    line.onclose = () => fail(heard ? "انقطع الاتصال بالخدمة" : "خدمة الاتصال غير متاحة الآن");
  } catch {
    fail("تعذر تشغيل الصوت في المتصفح");
  }
}
