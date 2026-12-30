import { createServerFn } from "@tanstack/react-start";
import { z } from "@/lib/validation";
import { KEY_DAYS, MCP_ALL, MCP_READ, MCP_WRITE } from "./scopes";

async function access() {
  const { requireAnyPermission } = await import("@/platform/rbac/rbac.server");
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { isSuperAdmin } = await import("./caller.server");
  const { organizationId, userId } = await requireAnyPermission(["api_keys.manage"]);
  return { organizationId, userId, db: supabaseAdmin as any, superAdmin: await isSuperAdmin(userId) };
}

export type ClaudeKey = { id: string; name: string; allOrgs: boolean; canWrite: boolean; owner: string | null; mine: boolean; lastUsedAt: string | null; expiresAt: string | null; revokedAt: string | null };

/** The keys of this organization made for Claude, never the key itself. */
export const listClaudeKeys = createServerFn({ method: "GET" }).handler(async () => {
  const { organizationId, userId, db, superAdmin } = await access();
  const { data, error } = await db
    .from("integ_api_keys")
    .select("id,name,scopes,created_by,created_at,last_used_at,expires_at,revoked_at")
    .eq("organization_id", organizationId)
    .contains("scopes", [MCP_READ])
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  const owners = [...new Set((data ?? []).map((k: any) => k.created_by).filter(Boolean))];
  const { data: people } = owners.length ? await db.from("profiles").select("id,full_name").in("id", owners) : { data: [] };
  const { data: ai } = await db.from("ai_reply_settings").select("api_key_sealed,enabled").eq("organization_id", organizationId).maybeSingle();
  const names = new Map<string, string | null>((people ?? []).map((p: any) => [p.id, p.full_name]));
  return {
    canReachAll: superAdmin,
    /** Voice notes are written out with this organization's Gemini key; the key itself never leaves the server. */
    voice: { hasKey: !!ai?.api_key_sealed, assistantOn: !!ai?.enabled },
    keys: ((data ?? []) as any[]).map((k): ClaudeKey => ({
      id: k.id, name: k.name, allOrgs: k.scopes.includes(MCP_ALL), canWrite: k.scopes.includes(MCP_WRITE), owner: names.get(k.created_by) ?? null, mine: k.created_by === userId,
      lastUsedAt: k.last_used_at, expiresAt: k.expires_at, revokedAt: k.revoked_at,
    })),
  };
});

/** The Gemini key that writes voice notes out for Claude. Null removes it. */
export const saveVoiceKey = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ key: z.string().trim().min(20, "المفتاح قصير؛ انسخه كاملاً").max(300).nullable() }).parse(d))
  .handler(async ({ data }) => {
    const { organizationId, userId, db } = await access();
    const [{ storeGeminiKey }, { DEFAULT_MODEL }] = await Promise.all([import("@/modules/ai-reply/key.server"), import("@/modules/ai-reply/rules")]);
    const { error } = await storeGeminiKey({ db, organizationId, userId, key: data.key, model: DEFAULT_MODEL });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** A key that acts as the person making it: it sees what they see, as long as they see it. Shown once. */
export const createClaudeKey = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z.object({ name: z.string().trim().min(1).max(120), days: z.number().refine((n) => (KEY_DAYS as readonly number[]).includes(n)), allOrgs: z.boolean(), canWrite: z.boolean() }).parse(d),
  )
  .handler(async ({ data }) => {
    const { organizationId, userId, db, superAdmin } = await access();
    if (data.allOrgs && !superAdmin) throw new Error("مفتاح كل المؤسسات متاح للسوبر أدمن فقط");
    const { generateApiKey } = await import("@/modules/integrations/api-keys.server");
    const { fullKey, prefix, hash } = generateApiKey();
    const scopes = [MCP_READ, ...(data.canWrite ? [MCP_WRITE] : []), ...(data.allOrgs ? [MCP_ALL] : [])];
    const expires_at = new Date(Date.now() + data.days * 86_400_000).toISOString();
    const { data: row, error } = await db
      .from("integ_api_keys")
      .insert({ organization_id: organizationId, name: data.name, key_prefix: prefix, key_hash: hash, scopes, expires_at, created_by: userId })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    await db.from("platform_audit_log").insert({ action: "api_key.created", actor_user_id: userId, organization_id: organizationId, target_type: "api_key", target_id: row.id, metadata: { name: data.name, scopes, expires_at } });
    return { key: fullKey };
  });
