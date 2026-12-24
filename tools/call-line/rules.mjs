// The parts of the calling service that need no browser: signatures, who may be called, and reading the call's state.
import { createHmac, timingSafeEqual } from "node:crypto";

export const sign = (text, secret) => createHmac("sha256", secret).update(text).digest("base64url");

export function verify(text, signature, secret) {
  if (!secret || typeof signature !== "string") return false;
  const want = Buffer.from(sign(text, secret)), got = Buffer.from(signature);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** The app's permission for one call: `payload.signature`. Null when forged, expired or malformed. */
export function readTicket(ticket, secret, now = Date.now()) {
  const [body, signature, extra] = String(ticket ?? "").split(".");
  if (!body || !signature || extra !== undefined || !verify(body, signature, secret)) return null;
  try {
    const t = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (typeof t.callId !== "string" || !/^\d{7,15}$/.test(t.phone) || !(t.exp > now)) return null;
    return { callId: t.callId, phone: t.phone };
  } catch {
    return null;
  }
}

/** Empty list = nobody. «*» = everybody. */
export function mayCall(phone, list) {
  const allowed = String(list ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return allowed.includes("*") || allowed.some((n) => n.replace(/\D/g, "") === phone);
}

/** How a finished call is recorded. */
export function outcome({ answered, by, busyText }) {
  if (answered) return "answered";
  if (by === "agent") return "cancelled";
  if (by === "error") return "failed";
  return busyText ? "busy" : "no_answer";
}

/**
 * The employee's voice arrives in uneven bursts; the sound card needs an even stream. Bytes are handed out by the clock:
 * it starts once a little sound is waiting (so a late piece leaves no hole), silence fills real gaps, and after a network stall
 * old sound is dropped so the delay never builds up.
 */
export class Pacer {
  constructor(bytesPerMs = 32, maxMs = 400, keepMs = 100) {
    Object.assign(this, { rate: bytesPerMs, max: maxMs * bytesPerMs, keep: keepMs * bytesPerMs, queue: Buffer.alloc(0), last: null, playing: false });
  }
  push(chunk) {
    this.queue = Buffer.concat([this.queue, chunk.subarray(0, chunk.length - (chunk.length % 2))]);
    if (this.queue.length > this.max) this.queue = this.queue.subarray(this.queue.length - this.keep);
  }
  take(now) {
    if (this.last === null) this.last = now;
    const ms = Math.floor(now - this.last);
    this.last += ms;
    const want = Math.min(ms, 100) * this.rate;
    const out = Buffer.alloc(want);
    if (this.queue.length >= this.keep) this.playing = true;
    if (!this.playing) return out;
    const n = Math.min(want, this.queue.length);
    if (n < want) this.playing = false;
    this.queue.copy(out, 0, 0, n);
    this.queue = this.queue.subarray(n);
    return out;
  }
}
