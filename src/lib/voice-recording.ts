/** Pure helpers of the voice-note recorder (the recorder itself is the hook in components/chat/use-voice-recorder.ts). */

/** Recordings longer than this stop and are sent by themselves (a voice note, not a meeting). */
export const MAX_RECORD_SECONDS = 10 * 60;
/** Anything smaller than this many bytes is an accidental tap, not a message. */
export const MIN_RECORDING_BYTES = 500;

/** The first recording format the browser supports (Chrome and Firefox: webm/opus; Safari: mp4). */
export function pickRecordingMime(isSupported: (mime: string) => boolean): string {
  return ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find(isSupported) ?? "audio/webm";
}

/** m:ss for the recording timer. */
export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/** The file name a recording is sent under. */
export const recordingFileName = (mime: string, at: number) => `voice-${at}${mime.includes("mp4") ? ".m4a" : ".webm"}`;

/** How loud a moment is, 0 (quiet room) to 1 (loud speech), on the scale the ear uses. */
export function loudness(samples: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i]! * samples[i]!;
  const db = 10 * Math.log10(sum / Math.max(1, samples.length) + 1e-10);
  return Math.max(0, Math.min(1, (db + 52) / 40));
}

/** Fits any number of bars into `count`, keeping the loudest of each part so short words stay visible. */
export function fitBars(bars: readonly number[], count: number): number[] {
  if (!bars.length || count <= 0) return [];
  if (bars.length <= count) return [...bars];
  return Array.from({ length: count }, (_, i) => Math.max(...bars.slice(Math.floor((i * bars.length) / count), Math.max(Math.floor((i * bars.length) / count) + 1, Math.floor(((i + 1) * bars.length) / count)))));
}

/** The finger's path while holding the microphone: right throws away, up locks. The direction it moved more decides. */
export const CANCEL_PX = 120;
export const LOCK_PX = 84;
export function dragResult(dx: number, dy: number): { x: number; y: number; action: "cancel" | "lock" | null } {
  const right = Math.max(0, dx), up = Math.max(0, -dy);
  if (right >= up) return { x: Math.min(right, CANCEL_PX), y: 0, action: right >= CANCEL_PX ? "cancel" : null };
  return { x: 0, y: Math.min(up, LOCK_PX), action: up >= LOCK_PX ? "lock" : null };
}

/**
 * What letting go means. A mouse click records hands free, like WhatsApp on a computer; a short touch only shows how it works;
 * `ready` = the microphone was already on.
 */
export function releaseAction(input: { heldMs: number; mouse: boolean; ready: boolean }): "send" | "lock" | "hint" {
  if (input.mouse && input.heldMs < 400) return "lock";
  if (!input.ready || input.heldMs < 600) return "hint";
  return "send";
}
