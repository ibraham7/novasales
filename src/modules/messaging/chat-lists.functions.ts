import { createServerFn } from "@tanstack/react-start";
import { z } from "@/lib/validation";

const MISSING = new Set(["42P01", "PGRST205"]);
const COLORS = ["#25d366", "#34b7f1", "#ffb300", "#ef5350", "#ab47bc", "#8d6e63", "#26a69a", "#ec407a", "#78909c", "#7e57c2"] as const;
export const LIST_COLORS = COLORS;

/** The signed-in user and the organization; every list and setting here belongs to that user alone. */
async function me() {
  const { getWorkspace, supabaseAdmin } = await import("@/platform/workspace/workspace.server");
  const { requireAnyPermission } = await import("@/platform/rbac/rbac.server");
  await requireAnyPermission(["messaging.send", "crm.opportunities.view", "opportunities.view", "opportunities.view_department", "opportunities.view_own"]);
  const { organizationId, userId } = await getWorkspace();
  return { db: supabaseAdmin as any, organizationId, userId };
}

async function ownSession(db: any, organizationId: string, sessionId: string) {
  const { data, error } = await db.from("msg_sessions").select("id").eq("id", sessionId).eq("organization_id", organizationId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("المحادثة غير موجودة");
}

/** My lists, and for each of my chats: pinned, muted, marked unread, and which lists it is in. */
export const getMyChatMeta = createServerFn({ method: "GET" }).handler(async () => {
  const { db, organizationId, userId } = await me();
  const [labels, state] = await Promise.all([
    db.from("chat_labels").select("id,name,color").eq("organization_id", organizationId).eq("owner_user_id", userId).order("created_at", { ascending: true }),
    db.from("chat_user_state").select("session_id,pinned_at,muted,marked_unread").eq("organization_id", organizationId).eq("user_id", userId),
  ]);
  for (const r of [labels, state]) if (r.error) {
    if (MISSING.has(r.error.code)) return { installed: false, labels: [] as any[], chats: {} as Record<string, any> };
    throw new Error(r.error.message);
  }
  const ids = (labels.data ?? []).map((l: any) => l.id as string);
  const { data: links, error: linkError } = ids.length ? await db.from("chat_label_links").select("label_id,session_id").in("label_id", ids) : { data: [], error: null };
  if (linkError) throw new Error(linkError.message);
  const chats: Record<string, { pinned: boolean; muted: boolean; markedUnread: boolean; labelIds: string[] }> = {};
  const slot = (id: string) => (chats[id] ??= { pinned: false, muted: false, markedUnread: false, labelIds: [] });
  for (const s of state.data ?? []) Object.assign(slot(s.session_id), { pinned: !!s.pinned_at, muted: s.muted === true, markedUnread: s.marked_unread === true });
  for (const l of links ?? []) slot(l.session_id).labelIds.push(l.label_id);
  return { installed: true, labels: (labels.data ?? []) as { id: string; name: string; color: string }[], chats };
});

export const createChatLabel = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ name: z.string().trim().min(1, "اكتب اسم القائمة").max(40), color: z.enum(COLORS).default(COLORS[0]) }).parse(d))
  .handler(async ({ data }) => {
    const { db, organizationId, userId } = await me();
    const { data: row, error } = await db.from("chat_labels").insert({ organization_id: organizationId, owner_user_id: userId, name: data.name, color: data.color }).select("id,name,color").single();
    if (error) throw new Error(error.code === "23505" ? "عندك قائمة بهذا الاسم" : MISSING.has(error.code) ? "شغّل ملف SQL الخاص بقوائم المحادثات في Supabase أولاً" : error.message);
    return row as { id: string; name: string; color: string };
  });

export const deleteChatLabel = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const { db, organizationId, userId } = await me();
    const { error } = await db.from("chat_labels").delete().eq("id", data.id).eq("organization_id", organizationId).eq("owner_user_id", userId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Puts a chat in one of my lists, or takes it out. */
export const setChatLabel = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ sessionId: z.string().uuid(), labelId: z.string().uuid(), on: z.boolean() }).parse(d))
  .handler(async ({ data }) => {
    const { db, organizationId, userId } = await me();
    await ownSession(db, organizationId, data.sessionId);
    const { data: label } = await db.from("chat_labels").select("id").eq("id", data.labelId).eq("organization_id", organizationId).eq("owner_user_id", userId).maybeSingle();
    if (!label) throw new Error("القائمة غير موجودة");
    const q = data.on
      ? db.from("chat_label_links").upsert({ label_id: data.labelId, session_id: data.sessionId, organization_id: organizationId }, { onConflict: "label_id,session_id", ignoreDuplicates: true })
      : db.from("chat_label_links").delete().eq("label_id", data.labelId).eq("session_id", data.sessionId);
    const { error } = await q;
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** My own settings for a chat: pin, mute, mark as unread. */
export const setChatFlags = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ sessionId: z.string().uuid(), pinned: z.boolean().optional(), muted: z.boolean().optional(), markedUnread: z.boolean().optional() }).parse(d))
  .handler(async ({ data }) => {
    const { db, organizationId, userId } = await me();
    await ownSession(db, organizationId, data.sessionId);
    const patch: Record<string, unknown> = { organization_id: organizationId, user_id: userId, session_id: data.sessionId, updated_at: new Date().toISOString() };
    if (data.pinned !== undefined) patch.pinned_at = data.pinned ? new Date().toISOString() : null;
    if (data.muted !== undefined) patch.muted = data.muted;
    if (data.markedUnread !== undefined) patch.marked_unread = data.markedUnread;
    const { error } = await db.from("chat_user_state").upsert(patch, { onConflict: "user_id,session_id" });
    if (error) throw new Error(MISSING.has(error.code) ? "شغّل ملف SQL الخاص بقوائم المحادثات في Supabase أولاً" : error.message);
    return { ok: true };
  });

/** «Clear chat»: the messages so far disappear for ME only. Nothing is deleted; the team and the records keep them. */
export const clearChatForMe = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ sessionId: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const { db, organizationId, userId } = await me();
    await ownSession(db, organizationId, data.sessionId);
    const now = new Date().toISOString();
    const { error } = await db.from("chat_user_state").upsert({ organization_id: organizationId, user_id: userId, session_id: data.sessionId, cleared_at: now, updated_at: now }, { onConflict: "user_id,session_id" });
    if (error) throw new Error(MISSING.has(error.code) ? "شغّل ملف SQL الخاص بقوائم المحادثات في Supabase أولاً" : error.message);
    return { ok: true };
  });
