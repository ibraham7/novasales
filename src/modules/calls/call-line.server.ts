import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * The link to the calling service (tools/call-line): the app signs a short permission for one call, the employee's page hands it
 * to the service, and the service reports the result back signed with the same secret. Off until its settings exist in .env.
 */
const TICKET_MS = 60_000;

export interface CallLineConfig { secret: string; url: string; numbers: string }

/** The service's settings for this organization, or null while calling is off for it. */
export function callLineFor(organizationId: string, env: Record<string, string | undefined> = process.env): CallLineConfig | null {
  const secret = env.CALL_LINE_SECRET ?? "";
  const orgs = (env.CALL_LINE_ORGS ?? "").split(",").map((s) => s.trim());
  if (secret.length < 32 || !orgs.includes(organizationId)) return null;
  return { secret, url: env.CALL_LINE_URL || "/call-line", numbers: env.CALL_LINE_NUMBERS ?? "" };
}

/** Who may be called: an empty list means nobody, «*» everybody. The service checks its own copy of the list again. */
export function mayCall(phone: string, numbers: string): boolean {
  const allowed = numbers.split(",").map((s) => s.trim()).filter(Boolean);
  return allowed.includes("*") || allowed.some((n) => n.replace(/\D/g, "") === phone);
}

const sign = (text: string, secret: string) => createHmac("sha256", secret).update(text).digest("base64url");

export function callTicket(call: { callId: string; phone: string }, secret: string, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ ...call, exp: now + TICKET_MS })).toString("base64url");
  return `${body}.${sign(body, secret)}`;
}

export function validReport(body: string, signature: string | null, secret: string | undefined): boolean {
  if (!secret || secret.length < 32 || !signature) return false;
  const want = Buffer.from(sign(body, secret)), got = Buffer.from(signature);
  return want.length === got.length && timingSafeEqual(want, got);
}
