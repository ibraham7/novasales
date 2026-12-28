import { createServerFn } from "@tanstack/react-start";
import { z } from "@/lib/validation";
import { AI_MODELS, DEFAULT_HANDOVER_MESSAGE, DEFAULT_MODEL, HISTORY_LINES, MAX_FILES, MAX_FILES_BYTES, enableProblem, type AiSettings, type Row } from "./rules";

const MISSING = new Set(["42P01", "PGRST205"]);
const BUCKET = "crm-files";
const folder = (organizationId: string) => `ai-reply/${organizationId}`;
const hour = z.string().regex(/^\d{2}:\d{2}$/, "أدخل ساعة صحيحة");
const model = z.enum(AI_MODELS.map((m) => m.id) as [string, ...string[]]);

const Draft = z.object({
  model,
  persona: z.string().trim().max(12000, "التعليمات طويلة جداً؛ الحد 12000 حرف"),
  tone: z.number().int().min(0).max(100),
  maxChars: z.number().int().min(80).max(1000),
});

/** Only managers, and only in organizations the feature is open for. The organization is always the caller's. */
async function manager() {
  const { requireAnyPermission } = await import("@/platform/rbac/rbac.server");
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { aiReplyAllowed } = await import("./worker.server");
  const { organizationId, userId } = await requireAnyPermission(["org.manage"]);
  if (!aiReplyAllowed(organizationId)) throw new Error("الرد الذكي غير مفعّل لمؤسستك حالياً");
  return { organizationId, userId, db: supabaseAdmin as any };
}

const fail = (error: { code?: string; message: string }) =>
  new Error(error.code && MISSING.has(error.code) ? "شغّل ملف SQL الخاص بالرد الذكي على قاعدة البيانات أولاً" : error.message);

async function loadSettings(db: any, organizationId: string): Promise<(AiSettings & { last_error: string | null; last_error_at: string | null }) | null> {
  const { data, error } = await db.from("ai_reply_settings").select("*").eq("organization_id", organizationId).maybeSingle();
  if (error) throw fail(error);
  return data;
}

/** Is the feature open for this organization? (shows or hides the settings tab) */
export const aiReplyAvailable = createServerFn({ method: "GET" }).handler(async () => {
  const { getWorkspace } = await import("@/platform/workspace/workspace.server");
  const { aiReplyAllowed } = await import("./worker.server");
  return { available: aiReplyAllowed((await getWorkspace()).organizationId) };
});

export const getAiReplySettings = createServerFn({ method: "GET" }).handler(async () => {
  const { db, organizationId } = await manager();
  const since = new Date(Date.now() - 24 * 3600_000).toISOString();
  const [s, files, accounts, channels, day] = await Promise.all([
    loadSettings(db, organizationId),
    db.from("ai_reply_files").select("id,name,size").eq("organization_id", organizationId).order("created_at", { ascending: true }),
    db.from("msg_channel_accounts").select("id,display_name,status,channel_id").eq("organization_id", organizationId).order("created_at", { ascending: true }),
    db.from("msg_channels").select("id,provider"),
    db.from("ai_reply_log").select("outcome").eq("organization_id", organizationId).in("outcome", ["sent", "handover", "failed"]).gte("created_at", since).limit(1000),
  ]);
  for (const r of [files, accounts, channels, day]) if (r.error) throw fail(r.error);
  const instagram = new Set((channels.data ?? []).filter((c: any) => c.provider === "instagram").map((c: any) => c.id));
  const today = { sent: 0, handover: 0, failed: 0 };
  for (const row of day.data ?? []) today[row.outcome as keyof typeof today]++;
  return {
    // The key itself never leaves the server.
    hasKey: !!s?.api_key_sealed,
    enabled: s?.enabled ?? false,
    model: s?.model ?? (DEFAULT_MODEL as string),
    accountIds: s?.account_ids ?? [],
    testNumbers: s?.test_numbers ?? [],
    persona: s?.persona ?? "",
    tone: s?.tone ?? 40,
    maxChars: s?.max_chars ?? 400,
    handoverMessage: s ? s.handover_message : DEFAULT_HANDOVER_MESSAGE,
    hoursFrom: s?.hours_from?.slice(0, 5) ?? null,
    hoursTo: s?.hours_to?.slice(0, 5) ?? null,
    timezone: s?.timezone ?? "Europe/Istanbul",
    dailyLimit: s?.daily_limit ?? 200,
    lastError: s?.last_error ?? null,
    lastErrorAt: s?.last_error_at ?? null,
    files: (files.data ?? []) as { id: string; name: string; size: number }[],
    accounts: ((accounts.data ?? []) as any[]).filter((a) => !instagram.has(a.channel_id)).map((a) => ({ id: a.id as string, name: (a.display_name ?? "رقم بدون اسم") as string, connected: a.status === "connected" })),
    today,
  };
});

export const saveAiReplySettings = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    Draft.extend({
      enabled: z.boolean(),
      accountIds: z.array(z.string().uuid()).max(50),
      testNumbers: z.array(z.string().trim().regex(/^\+?[\d\s-]{7,20}$/, "رقم التجربة غير صحيح؛ اكتبه مثل +905321234567")).max(20),
      handoverMessage: z.string().trim().max(500),
      hoursFrom: hour.nullable(),
      hoursTo: hour.nullable(),
      timezone: z.string().max(60).refine((v) => { try { new Intl.DateTimeFormat("en", { timeZone: v }); return true; } catch { return false; } }, "المنطقة الزمنية غير صحيحة"),
      dailyLimit: z.number().int().min(1).max(5000),
    })
      .refine((v) => (v.hoursFrom === null) === (v.hoursTo === null), "حدد ساعة البداية والنهاية معاً")
      .parse(d),
  )
  .handler(async ({ data }) => {
    const { db, organizationId, userId } = await manager();
    const current = await loadSettings(db, organizationId);
    const row = {
      enabled: data.enabled, model: data.model, account_ids: [...new Set(data.accountIds)], test_numbers: data.testNumbers, persona: data.persona, tone: data.tone, max_chars: data.maxChars,
      handover_message: data.handoverMessage, hours_from: data.hoursFrom, hours_to: data.hoursTo, timezone: data.timezone, daily_limit: data.dailyLimit,
    };
    if (row.account_ids.length) {
      const { data: own, error } = await db.from("msg_channel_accounts").select("id").eq("organization_id", organizationId).in("id", row.account_ids);
      if (error) throw new Error(error.message);
      if ((own ?? []).length !== row.account_ids.length) throw new Error("أحد الأرقام المختارة ليس من أرقام مؤسستك");
    }
    const problem = data.enabled ? enableProblem({ ...row, api_key_sealed: current?.api_key_sealed ?? null }) : null;
    if (problem) throw new Error(problem);
    const { error } = await db.from("ai_reply_settings").upsert({ organization_id: organizationId, ...row, updated_by: userId, updated_at: new Date().toISOString() }, { onConflict: "organization_id" });
    if (error) throw fail(error);
    (await import("./worker.server")).forgetAiSwitch(organizationId);
    return { ok: true };
  });

/** Checks the key with Google first, then keeps it encrypted. Removing the key also switches the assistant off. */
export const saveAiReplyKey = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ key: z.string().trim().min(20, "المفتاح قصير؛ انسخه كاملاً").max(300).nullable(), model }).parse(d))
  .handler(async ({ data }) => {
    const { db, organizationId, userId } = await manager();
    let patch: Record<string, unknown> = { api_key_sealed: null, enabled: false };
    if (data.key) {
      if (/\s/.test(data.key)) throw new Error("المفتاح فيه فراغات؛ انسخه من جديد");
      await (await import("./gemini")).checkKey(data.key, data.model);
      patch = { api_key_sealed: await (await import("@/modules/integrations/secret-box.server")).sealSecret(data.key), last_error: null, last_error_at: null };
    }
    const { error } = await db.from("ai_reply_settings").upsert({ organization_id: organizationId, ...patch, updated_by: userId, updated_at: new Date().toISOString() }, { onConflict: "organization_id" });
    if (error) throw fail(error);
    await db.from("platform_audit_log").insert({ action: data.key ? "ai_reply.key_saved" : "ai_reply.key_removed", actor_user_id: userId, organization_id: organizationId, target_type: "ai_reply", target_id: organizationId, metadata: {} });
    (await import("./worker.server")).forgetAiSwitch(organizationId);
    return { ok: true };
  });

async function storedFiles(db: any, organizationId: string) {
  const { data, error } = await db.from("ai_reply_files").select("path,size").eq("organization_id", organizationId);
  if (error) throw fail(error);
  return data as { path: string; size: number }[];
}

function roomFor(files: { size: number }[], size: number) {
  if (files.length >= MAX_FILES) throw new Error(`الحد ${MAX_FILES} ملفات؛ احذف ملفاً أولاً`);
  if (files.reduce((n, f) => n + f.size, 0) + size > MAX_FILES_BYTES) throw new Error(`مجموع الملفات يجب ألا يتجاوز ${MAX_FILES_BYTES / 1048576}MB`);
}

/** A signed link, so the browser sends the PDF straight to storage. */
export const createAiReplyUpload = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ name: z.string().trim().min(1).max(200).regex(/\.pdf$/i, "الملفات المسموحة PDF فقط"), size: z.number().int().positive() }).parse(d))
  .handler(async ({ data }) => {
    const { db, organizationId } = await manager();
    roomFor(await storedFiles(db, organizationId), data.size);
    const { ensureLimit } = await import("@/modules/billing/entitlements.server");
    await ensureLimit("storage_mb", data.size / 1048576, organizationId);
    const path = `${folder(organizationId)}/${crypto.randomUUID()}.pdf`;
    const { data: link, error } = await db.storage.from(BUCKET).createSignedUploadUrl(path);
    if (error || !link?.token) throw new Error("فشل تجهيز رابط الرفع");
    return { path, token: link.token as string };
  });

/** Registers the uploaded file after looking at what really arrived. */
export const addAiReplyFile = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ name: z.string().trim().min(1).max(200), path: z.string().max(300) }).parse(d))
  .handler(async ({ data }) => {
    const { db, organizationId, userId } = await manager();
    const own = data.path.startsWith(`${folder(organizationId)}/`) && /^[0-9a-f-]{36}\.pdf$/.test(data.path.slice(folder(organizationId).length + 1));
    if (!own) throw new Error("مسار الملف غير صالح");
    const files = await storedFiles(db, organizationId);
    if (files.some((f) => f.path === data.path)) return { ok: true };
    const { data: file, error: readError } = await db.storage.from(BUCKET).download(data.path);
    if (readError || !file) throw new Error("لم يصل الملف إلى التخزين؛ أعد المحاولة");
    try {
      if (new TextDecoder("latin1").decode(await file.slice(0, 1024).arrayBuffer()).indexOf("%PDF-") < 0) throw new Error("الملف ليس PDF صالحاً");
      roomFor(files, file.size);
      const { error } = await db.from("ai_reply_files").insert({ organization_id: organizationId, name: data.name, path: data.path, size: file.size, created_by: userId });
      if (error) throw fail(error);
    } catch (e) {
      await db.storage.from(BUCKET).remove([data.path]);
      throw e;
    }
    return { ok: true };
  });

export const deleteAiReplyFile = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const { db, organizationId } = await manager();
    const { data: gone, error } = await db.from("ai_reply_files").delete().eq("organization_id", organizationId).eq("id", data.id).select("path");
    if (error) throw fail(error);
    if (gone?.length) await db.storage.from(BUCKET).remove(gone.map((f: any) => f.path));
    return { ok: true };
  });

/** «جرّب البوت»: the same instructions, files and model as a real reply, but nothing is sent to anyone and nothing is recorded. */
export const tryAiReply = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    Draft.extend({ messages: z.array(z.object({ mine: z.boolean(), text: z.string().trim().min(1).max(1500) })).min(1).max(HISTORY_LINES) }).parse(d),
  )
  .handler(async ({ data }) => {
    const { db, organizationId } = await manager();
    const saved = await loadSettings(db, organizationId);
    if (!saved?.api_key_sealed) throw new Error("أضف مفتاح Gemini أولاً");
    if (!data.persona) throw new Error("اكتب تعليمات البوت أولاً");
    const [{ askGemini }, { openSecret }, { knowledgeFiles }, rules] = await Promise.all([import("./gemini"), import("@/modules/integrations/secret-box.server"), import("./worker.server"), import("./rules")]);
    const files = await knowledgeFiles(organizationId);
    const rows: Row[] = data.messages.map((m, i) => ({ id: String(i), direction: m.mine ? "outbound" : "inbound", content: m.text, created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString() }));
    const system = rules.systemPrompt({ persona: data.persona, tone: data.tone, max_chars: data.maxChars, timezone: saved.timezone }, new Date(), files.length > 0);
    const result = await askGemini({ key: await openSecret(saved.api_key_sealed), model: data.model, system, prompt: rules.userPrompt(rules.transcript(rows)), media: files });
    const answer = rules.parseAnswer(result.text, data.maxChars);
    if (!answer) throw new Error("رد البوت لم يكن واضحاً؛ جرّب مرة ثانية");
    if (answer.action === "handover" && answer.why) console.warn("[ai-reply] try box: total not confirmed", result.text.slice(0, 600));
    return answer.action === "reply" ? { handover: false, text: answer.message } : { handover: true, text: saved.handover_message };
  });

/** Who may see or switch the assistant in a chat: whoever may write in it. */
async function chatAccess(sessionId: string) {
  const { requireAnyPermission } = await import("@/platform/rbac/rbac.server");
  const { canAccessOpportunityRow, getOpportunityVisibility } = await import("@/platform/rbac/data-scope.server");
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const db = supabaseAdmin as any;
  const access = await requireAnyPermission(["messaging.send"]);
  const org = access.organizationId;
  const [{ data: session }, { data: link }] = await Promise.all([
    db.from("msg_sessions").select("id,organization_id,channel_account_id,peer_identifier").eq("organization_id", org).eq("id", sessionId).maybeSingle(),
    db.from("crm_opportunity_sessions").select("opportunity_id, opp_opportunities(owner_agent_id, department_id, organization_id)").eq("organization_id", org).eq("session_ref", sessionId).maybeSingle(),
  ]);
  if (!session) throw new Error("المحادثة غير موجودة");
  const opp = Array.isArray(link?.opp_opportunities) ? link.opp_opportunities[0] : link?.opp_opportunities;
  const allowed = link?.opportunity_id ? opp && opp.organization_id === org && canAccessOpportunityRow(access, opp) : getOpportunityVisibility(access) === "all";
  if (!allowed) throw new Error("لا تملك صلاحية على هذه المحادثة");
  return { db, org, userId: access.userId, session };
}

/** Null where the assistant does not work: switched off, not open for the organization, or another number. */
async function chatState(db: any, org: string, session: any) {
  if (!(await import("./worker.server")).aiReplyAllowed(org)) return null;
  const { data, error } = await db.from("ai_reply_settings").select("enabled,account_ids").eq("organization_id", org).maybeSingle();
  if (error || !data?.enabled || !data.account_ids.includes(session.channel_account_id)) return null;
  return (await import("./engine")).chatStatus(db, session);
}

export const getChatAi = createServerFn({ method: "GET" })
  .inputValidator((d: unknown) => z.object({ sessionId: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const { db, org, session } = await chatAccess(data.sessionId);
    return { state: await chatState(db, org, session) };
  });

export const setChatAi = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ sessionId: z.string().uuid(), on: z.boolean() }).parse(d))
  .handler(async ({ data }) => {
    const { db, org, userId, session } = await chatAccess(data.sessionId);
    if ((await chatState(db, org, session)) === null) throw new Error("الرد الذكي غير مفعّل على هذا الرقم");
    await (await import("./engine")).setChatState(db, org, session.id, data.on ? "on" : "paused", new Date(), { userId });
    return { state: data.on ? ("on" as const) : ("paused" as const) };
  });
