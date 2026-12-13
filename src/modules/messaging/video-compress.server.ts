/**
 * WhatsApp takes a video up to 16MB as a video; a larger one has to be sent as a file. To keep it a
 * real video, a larger video is re-encoded here (H.264 + AAC, mp4) to fit under the limit first.
 * Needs the `ffmpeg` / `ffprobe` programs on the server; without them the caller falls back to a file.
 */
import { execFile } from "node:child_process";
import { createWriteStream, promises as fs } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

export const WHATSAPP_VIDEO_MAX_BYTES = 16 * 1024 * 1024;
/** Aim lower than the limit: single-pass encoding only lands near its target. */
export const VIDEO_TARGET_BYTES = 13 * 1024 * 1024;
const AUDIO_KBPS = 96;
const MIN_VIDEO_KBPS = 250;

/** Video bitrate (kbit/s) that should give a file of about `targetBytes` for `seconds` of video. */
export function videoBitrateFor(seconds: number, targetBytes = VIDEO_TARGET_BYTES): number {
  if (!(seconds > 0)) return MIN_VIDEO_KBPS;
  const total = (targetBytes * 8) / seconds / 1000;
  return Math.max(MIN_VIDEO_KBPS, Math.floor(total - AUDIO_KBPS));
}

export async function ffmpegAvailable(): Promise<boolean> {
  try {
    await run("ffmpeg", ["-version"], { timeout: 10_000 });
    return true;
  } catch {
    return false;
  }
}

async function durationSeconds(file: string): Promise<number> {
  const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", file], { timeout: 30_000 });
  return Number.parseFloat(String(stdout).trim());
}

/** Downloads `url`, re-encodes it to fit, returns the mp4 bytes. Throws when ffmpeg is missing or the result is still too big. */
export async function compressVideoFromUrl(url: string): Promise<Buffer> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "nova-video-"));
  const input = path.join(dir, "in");
  const output = path.join(dir, "out.mp4");
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`تعذّر تنزيل الفيديو (${res.status})`);
    if (!res.body) throw new Error("تعذّر تنزيل الفيديو");
    // To disk as a stream: a video of a few hundred MB must not sit in memory.
    await pipeline(Readable.fromWeb(res.body as any), createWriteStream(input));
    const kbps = videoBitrateFor(await durationSeconds(input));
    // A smaller picture encodes much faster (this runs on a one-core server) and looks better at a low bitrate.
    const height = kbps < 600 ? 480 : 720;
    const scale = `scale=-2:'min(${height},ih)'`;
    // `nice` keeps the app itself responsive while the video is encoded.
    await run(
      "nice",
      ["-n", "15", "ffmpeg", "-y", "-i", input, "-vf", scale, "-c:v", "libx264", "-preset", "ultrafast", "-threads", "1", "-b:v", `${kbps}k`, "-maxrate", `${Math.floor(kbps * 1.3)}k`, "-bufsize", `${kbps * 2}k`, "-c:a", "aac", "-b:a", `${AUDIO_KBPS}k`, "-movflags", "+faststart", output],
      { timeout: 10 * 60_000, maxBuffer: 10 * 1024 * 1024 },
    );
    const out = await fs.readFile(output);
    if (out.length > WHATSAPP_VIDEO_MAX_BYTES) throw new Error("الفيديو ما صغر كفاية");
    return out;
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
