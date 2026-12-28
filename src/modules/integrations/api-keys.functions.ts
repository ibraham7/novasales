import { createServerFn } from "@tanstack/react-start";
import { z } from "@/lib/validation";
import { API_SCOPES } from "./api-scopes";
import { isMcpKey } from "@/modules/mcp/scopes";

const ScopeSchema = z.array(z.enum(API_SCOPES)).min(1).max(30);

// A key reads the whole organization's customers, so only whoever may manage keys can see, make or stop one. Not opening the page to the
// others is not enough: any signed-in member can call these functions directly.
async function keysAccess() {
  const { requireAnyPermission } = await import("@/platform/rbac/rbac.server");
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { organizationId, userId } = await requireAnyPermission(["api_keys.manage"]);
  return { organizationId, userId, db: supabaseAdmin as any };
}
const record = (db: any, a: { organizationId: string; userId: string }, action: string, keyId: string, metadata: Record<string, unknown> = {}) =>
  db.from("platform_audit_log").insert({ action, actor_user_id: a.userId, organization_id: a.organizationId, target_type: "api_key", target_id: keyId, metadata });

export const listApiKeys = createServerFn({ method: "GET" }).handler(async () => {
  const { organizationId, db } = await keysAccess();
  const { data, error } = await db
    .from("integ_api_keys")
    .select("id, name, key_prefix, scopes, created_at, last_used_at, expires_at, revoked_at")
    .eq("organization_id", organizationId)
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  // Keys made for Claude have their own tab.
  return (data ?? []).filter((k: any) => !isMcpKey(k.scopes));
});

export const createApiKey = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z.object({
      name: z.string().trim().min(1).max(120),
      scopes: ScopeSchema.default(["leads:read", "opportunities:read", "contacts:read"]),
      expiresInDays: z.number().int().positive().max(3650).nullable().default(null),
    }).parse(d),
  )
  .handler(async ({ data }) => {
    const { organizationId, userId, db } = await keysAccess();
    const { generateApiKey } = await import("./api-keys.server");
    const { fullKey, prefix, hash } = generateApiKey();
    const expiresAt = data.expiresInDays
      ? new Date(Date.now() + data.expiresInDays * 86400_000).toISOString()
      : null;
    const { data: row, error } = await db
      .from("integ_api_keys")
      .insert({
        organization_id: organizationId,
        name: data.name,
        key_prefix: prefix,
        key_hash: hash,
        scopes: data.scopes,
        expires_at: expiresAt,
        created_by: userId,
      })
      .select("id, name, key_prefix, scopes, expires_at")
      .single();
    if (error) throw new Error(error.message);
    await record(db, { organizationId, userId }, "api_key.created", row.id, { name: data.name, scopes: data.scopes });
    // fullKey is returned ONCE — the caller must copy it now.
    return { ...row, key: fullKey };
  });

export const revokeApiKey = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const { organizationId, userId, db } = await keysAccess();
    const { error } = await db
      .from("integ_api_keys")
      .update({ revoked_at: new Date().toISOString() })
      .eq("id", data.id)
      .eq("organization_id", organizationId);
    if (error) throw new Error(error.message);
    await record(db, { organizationId, userId }, "api_key.revoked", data.id);
    return { ok: true };
  });

export const deleteApiKey = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const { organizationId, userId, db } = await keysAccess();
    const { error } = await db
      .from("integ_api_keys")
      .delete()
      .eq("id", data.id)
      .eq("organization_id", organizationId);
    if (error) throw new Error(error.message);
    await record(db, { organizationId, userId }, "api_key.deleted", data.id);
    return { ok: true };
  });
