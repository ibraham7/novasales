// Who is behind a key made for Claude, and what they may reach right now. Everything is looked up on every request: a person who left
// the organization, lost the permission or is no longer a super admin loses the key's reach at once.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { getWorkspaceAccess } from "@/platform/rbac/rbac.server";
import { runAs, type Actor } from "@/platform/workspace/workspace.server";
import { hashApiKey } from "@/modules/integrations/api-keys.server";
import { MCP_ALL, MCP_READ, MCP_WRITE } from "./scopes";

export type OrgRef = { id: string; name: string };
export type Caller = { keyId: string; userId: string; superAdmin: boolean; canWrite: boolean; orgs: OrgRef[]; homeOrgId: string; /** The organizations this request reached, for the log. */ used: Set<string> };

const db = supabaseAdmin as any;
async function rows(query: any): Promise<any[]> {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data ?? [];
}

export const isSuperAdmin = async (userId: string) => (await rows(db.from("user_roles").select("role").eq("user_id", userId).eq("role", "admin").limit(1))).length > 0;

export async function callerOf(authorization: string | null): Promise<Caller | null> {
  const token = /^Bearer\s+(wsk_[0-9a-f]{48})$/i.exec(authorization?.trim() ?? "")?.[1];
  if (!token) return null;
  const [key] = await rows(db.from("integ_api_keys").select("id,organization_id,scopes,revoked_at,expires_at,created_by").eq("key_hash", hashApiKey(token)).limit(1));
  const scopes: string[] = key?.scopes ?? [];
  if (!key || !key.created_by || key.revoked_at || !scopes.includes(MCP_READ)) return null;
  // These keys always end one day; one without an end was not made by our page.
  if (!key.expires_at || Date.parse(key.expires_at) <= Date.now()) return null;

  const userId: string = key.created_by;
  const superAdmin = await isSuperAdmin(userId);
  let orgs: OrgRef[];
  if (scopes.includes(MCP_ALL)) {
    if (!superAdmin) return null;
    orgs = await rows(db.from("organizations").select("id,name").order("name").limit(500));
  } else {
    orgs = await rows(db.from("organizations").select("id,name").eq("id", key.organization_id));
    if (!superAdmin) {
      const member = await rows(db.from("org_memberships").select("id").eq("user_id", userId).eq("organization_id", key.organization_id).eq("is_active", true).limit(1));
      if (!member.length) return null;
      const access = await runAs({ userId, organizationId: key.organization_id, superAdmin }, getWorkspaceAccess);
      if (!access.isSuperAdmin && !access.permissions.includes("api_keys.manage")) return null;
    }
  }
  if (!orgs.length) return null;
  db.from("integ_api_keys").update({ last_used_at: new Date().toISOString() }).eq("id", key.id).then(() => undefined, () => undefined);
  return { keyId: key.id, userId, superAdmin, canWrite: scopes.includes(MCP_WRITE), orgs, homeOrgId: key.organization_id, used: new Set() };
}

export const actorIn = (caller: Caller, organizationId: string): Actor => ({ userId: caller.userId, organizationId, superAdmin: caller.superAdmin });

/** One line in the API log for each use: which tool, in which organization, by which key. What was read is not written. */
export async function logUse(caller: Caller, tool: string, ok: boolean, ms: number, userAgent: string | null) {
  const { error } = await db.from("integ_api_request_logs").insert({
    // Over several organizations it is written where the key was made.
    organization_id: caller.used.size === 1 ? [...caller.used][0] : caller.homeOrgId,
    api_key_id: caller.keyId,
    method: "POST",
    path: `/api/mcp/${tool}`,
    status_code: ok ? 200 : 400,
    duration_ms: Math.round(ms),
    user_agent: userAgent?.slice(0, 200) ?? null,
  });
  if (error) console.error("[MCP] use not logged", error.message);
}
