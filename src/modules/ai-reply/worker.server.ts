/**
 * The assistant on the server: puts a customer's message in the queue, waits a few seconds for the rest of what they are
 * writing, then runs the engine. The queue is a table, so a restart loses nothing: the minute loop picks up what is left.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { openSecret } from "@/modules/integrations/secret-box.server";
import { processJob, type EngineDeps, type Job, type Session } from "./engine";
import { askGemini, type MediaPart } from "./gemini";
import { JOIN_SECONDS, MAX_FILES_BYTES, MAX_MEDIA_BYTES, orgAllowed, type Row } from "./rules";

const db = supabaseAdmin as any;
const BUCKET = "crm-files";
/** A job claimed longer ago than this belongs to a run that died. */
const CLAIM_MS = 3 * 60_000;

export const aiReplyAllowed = (organizationId: string) => orgAllowed(process.env.AI_REPLY_ORGS, organizationId);

// Every incoming message asks whether the assistant is on: the answer is kept for a few seconds.
const switches = new Map<string, { accounts: string[]; until: number }>();
export const forgetAiSwitch = (organizationId: string) => void switches.delete(organizationId);

async function accountsOn(organizationId: string): Promise<string[]> {
  const known = switches.get(organizationId);
  if (known && known.until > Date.now()) return known.accounts;
  const { data, error } = await db.from("ai_reply_settings").select("enabled,account_ids").eq("organization_id", organizationId).maybeSingle();
  if (error) console.warn("[ai-reply] settings not read", error.message);
  const accounts = data?.enabled ? (data.account_ids as string[]) : [];
  switches.set(organizationId, { accounts, until: Date.now() + 20_000 });
  return accounts;
}

export async function queueAiReply(input: { organizationId: string; sessionId: string; accountId: string }) {
  if (!aiReplyAllowed(input.organizationId) || !(await accountsOn(input.organizationId)).includes(input.accountId)) return;
  const due = new Date(Date.now() + JOIN_SECONDS * 1000);
  const { error } = await db.from("ai_reply_jobs").upsert({ session_id: input.sessionId, organization_id: input.organizationId, due_at: due.toISOString(), attempts: 0 }, { onConflict: "session_id" });
  if (error) throw new Error(error.message);
  wake(input.sessionId, due);
}

const timers = new Map<string, ReturnType<typeof setTimeout>>();
function wake(sessionId: string, due: Date) {
  clearTimeout(timers.get(sessionId));
  const timer = setTimeout(() => {
    timers.delete(sessionId);
    void runOne(sessionId).catch((e) => console.error("[ai-reply] run failed", e instanceof Error ? e.message : e));
  }, Math.max(0, due.getTime() - Date.now()) + 200);
  timer.unref?.();
  timers.set(sessionId, timer);
}

/** Claims the chat's job if it is due and nobody has it. */
async function claim(sessionId: string): Promise<Job | null> {
  const now = new Date();
  const base = () => db.from("ai_reply_jobs").update({ claimed_at: now.toISOString() }).eq("session_id", sessionId).lte("due_at", now.toISOString());
  for (const free of [(q: any) => q.is("claimed_at", null), (q: any) => q.lt("claimed_at", new Date(now.getTime() - CLAIM_MS).toISOString())]) {
    const { data, error } = await free(base()).select("session_id,organization_id,due_at,attempts");
    if (error) throw new Error(error.message);
    if (data?.[0]) return data[0];
  }
  return null;
}

async function runOne(sessionId: string): Promise<boolean> {
  const job = await claim(sessionId);
  if (!job) return false;
  const result = await processJob(db, realDeps, job);
  console.log(`[ai-reply] ${sessionId} ${result.outcome}${result.detail ? ` (${result.detail})` : ""}`);
  // Another message arrived meanwhile, or it is to be tried again.
  const { data: left } = await db.from("ai_reply_jobs").select("due_at").eq("session_id", sessionId).maybeSingle();
  if (left) wake(sessionId, new Date(left.due_at));
  return true;
}

/** Part of the minute loop: jobs whose timer was lost in a restart. */
export async function tickAiReplies(): Promise<{ processed: number }> {
  if (!process.env.AI_REPLY_ORGS) return { processed: 0 };
  const { data, error } = await db.from("ai_reply_jobs").select("session_id").lte("due_at", new Date(Date.now() - 20_000).toISOString()).order("due_at", { ascending: true }).limit(20);
  if (error) throw new Error(error.message);
  let processed = 0;
  for (const row of data ?? []) if (await runOne(row.session_id)) processed++;
  return { processed };
}

async function download(path: string, maxBytes: number): Promise<{ data: string; bytes: number } | null> {
  const { data, error } = await db.storage.from(BUCKET).download(path);
  if (error || !data || data.size > maxBytes) return null;
  return { data: Buffer.from(await data.arrayBuffer()).toString("base64"), bytes: data.size };
}

// A file's path never changes its content, so the last few stay in memory instead of being fetched for every reply.
const fileCache = new Map<string, string>();
export async function knowledgeFiles(organizationId: string): Promise<MediaPart[]> {
  const { data, error } = await db.from("ai_reply_files").select("path").eq("organization_id", organizationId).order("created_at", { ascending: true });
  if (error) throw new Error(error.message);
  const parts: MediaPart[] = [];
  for (const { path } of data ?? []) {
    let content = fileCache.get(path);
    if (!content) {
      const file = await download(path, MAX_FILES_BYTES);
      if (!file) throw new Error("تعذر فتح أحد ملفات البوت");
      content = file.data;
      if (fileCache.size >= 8) fileCache.delete(fileCache.keys().next().value!);
      fileCache.set(path, content);
    }
    parts.push({ type: "document", data: content, mime_type: "application/pdf" });
  }
  return parts;
}

async function mediaPart(row: Row): Promise<MediaPart | null> {
  if (!row.media_url?.startsWith(`${BUCKET}/`)) return null;
  const type = row.message_type === "audio" ? ("audio" as const) : ("image" as const);
  const mime = String(row.media_meta?.mime_type ?? "").split(";")[0]!.trim() || (type === "audio" ? "audio/ogg" : "image/jpeg");
  if (!mime.startsWith(`${type}/`)) return null;
  const file = await download(row.media_url.slice(BUCKET.length + 1), MAX_MEDIA_BYTES);
  return file ? { type, data: file.data, mime_type: mime } : null;
}

/** Written out by the same queue as for Claude's connection and kept with the message, so each voice message is paid for once. */
async function hear(organizationId: string, rows: Row[]) {
  if (!rows.length) return;
  const { writeOutVoices } = await import("@/modules/mcp/media.server");
  const voices = rows.map((r) => ({ id: r.id, organization_id: organizationId, message_type: "audio", media_url: r.media_url, media_meta: r.media_meta }));
  await writeOutVoices(voices, 25_000, true);
  voices.forEach((v, i) => { rows[i]!.media_meta = v.media_meta; });
}

/** The customer's numbers: the chat's own id, and those saved on their card (a chat may only show WhatsApp's hidden id). */
async function phonesOf(session: Session): Promise<string[]> {
  const found = new Set<string>();
  if (!/@lid$/i.test(session.peer_identifier)) found.add(session.peer_identifier.split("@")[0]!.replace(/\D/g, ""));
  const { data: links } = await db.from("crm_opportunity_sessions").select("opp_opportunities(contact_id)").eq("organization_id", session.organization_id).eq("session_ref", session.id);
  const contacts = (links ?? []).flatMap((l: any) => l.opp_opportunities ?? []).map((o: any) => o.contact_id).filter(Boolean);
  if (contacts.length) {
    const { data: points } = await db.from("crm_contact_points").select("identifier").eq("organization_id", session.organization_id).eq("channel_type", "whatsapp").in("contact_id", contacts);
    for (const p of points ?? []) found.add(String(p.identifier).split("@")[0]!.replace(/\D/g, ""));
  }
  return [...found].filter(Boolean).map((d) => `+${d}`);
}

async function send(session: Session, text: string, answers: string[]): Promise<{ ok: boolean; error?: string }> {
  const [ops, risk, { sendTarget }, { resolveAccountProvider }] = await Promise.all([
    import("@/modules/channels/whatsapp/channel-ops.server"),
    import("@/modules/risk/risk.server"),
    import("@/modules/channels/whatsapp/recipient"),
    import("@/modules/channels/whatsapp/registry.server"),
  ]);
  const { organization_id: orgId, channel_account_id: accountId } = session;
  let externalId: string | null = null;
  try {
    const { provider } = await resolveAccountProvider(accountId);
    if (!provider.isConfigured()) return { ok: false, error: "مزود واتساب غير مهيأ للإرسال" };
    const guard = await risk.riskGuard({ orgId, accountId, source: "automation", peer: session.peer_identifier });
    if (!guard.allowed) return { ok: false, error: guard.message ?? "منعت طبقة حماية الرقم هذه الرسالة" };
    externalId = ops.sentExternalId(await ops.opSendText(accountId, sendTarget(session.peer_identifier), text));
  } catch (e) {
    const error = e instanceof Error ? e.message : "فشل الإرسال";
    await risk.recordHealthEvent({ orgId, accountId, eventType: "send_failed", detail: { error } }).catch(() => {});
    return { ok: false, error };
  }
  // The message is out: a problem while recording it must not make it look unsent.
  const saved = await Promise.allSettled([
    db.from("msg_messages").insert({ organization_id: orgId, session_id: session.id, external_id: externalId, direction: "outbound", message_type: "text", content: text, status: "sent", media_meta: { ai: true, answers } }),
    db.from("msg_sessions").update({ last_message_preview: text.slice(0, 500), last_message_at: new Date().toISOString() }).eq("id", session.id),
    risk.recordOutbound({ orgId, accountId }),
  ]);
  for (const r of saved) {
    const problem = r.status === "rejected" ? r.reason : (r.value as any)?.error;
    if (problem) console.error("[ai-reply] sent but not recorded", problem?.message ?? problem);
  }
  return { ok: true };
}

const realDeps: EngineDeps = {
  now: () => new Date(),
  allowed: aiReplyAllowed,
  openKey: openSecret,
  ask: askGemini,
  files: knowledgeFiles,
  media: mediaPart,
  hear,
  phones: phonesOf,
  blocked: async (organizationId, phones) => (await (await import("@/modules/marketing/outbound-core")).blockedPhones(db, organizationId, phones)).size > 0,
  send,
  notifyHandover: (session) => void import("@/modules/notifications/events.server").then((m) => m.notifyAiHandover({ organizationId: session.organization_id, sessionId: session.id })),
};
