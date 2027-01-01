import { AsyncLocalStorage } from "node:async_hooks";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { getRequest } from "@tanstack/react-start/server";

export const DEFAULT_ORG_ID = "00000000-0000-0000-0000-000000000001";
export const WHATSAPP_CHANNEL_ID = "a103f9f7-e070-4e8d-8463-55c34c1659d1";

const tokenCache = new Map<string, { userId: string; orgId: string; exp: number }>();

/** Forget which organization each signed-in session works in, so a switch (or a membership
 * change) applies on the very next request instead of after the cache expires. */
export function forgetWorkspaceSessions() {
  tokenCache.clear();
}

async function resolveFromToken(token: string): Promise<{ userId: string; organizationId: string }> {
  const cached = tokenCache.get(token);
  if (cached && cached.exp > Date.now()) {
    return { userId: cached.userId, organizationId: cached.orgId };
  }
  const { data, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !data.user) throw new Error("Unauthorized: invalid session");
  const userId = data.user.id;

  // Every lookup below must succeed. When the database does not answer (an outage), a failed read
  // looks like «no organization»: the person would be moved into the default organization, see an
  // almost empty app, and that wrong answer would be kept for ten minutes. So a failed read stops here
  // with an error (the app retries), and nothing is changed or remembered.
  const failed = (error: { message: string } | null) => {
    if (error) throw new Error(`تعذر الوصول إلى قاعدة البيانات، أعد المحاولة (${error.message})`);
  };
  const { data: prof, error: profError } = await supabaseAdmin
    .from("profiles")
    .select("active_organization_id")
    .eq("id", userId)
    .maybeSingle();
  failed(profError);
  let orgId = (prof as any)?.active_organization_id as string | null;

  let activeMembership = null as { organization_id: string } | null;
  if (orgId) {
    const { data: mem, error: memError } = await supabaseAdmin
      .from("org_memberships")
      .select("organization_id")
      .eq("user_id", userId)
      .eq("organization_id", orgId)
      .eq("is_active", true)
      .maybeSingle();
    failed(memError);
    activeMembership = mem as { organization_id: string } | null;
  }

  if (!activeMembership) {
    const { data: mem, error: anyMemError } = await supabaseAdmin
      .from("org_memberships")
      .select("organization_id")
      .eq("user_id", userId)
      .eq("is_active", true)
      .limit(1)
      .maybeSingle();
    failed(anyMemError);
    orgId = (mem as any)?.organization_id ?? null;
    if (!orgId) {
      // Auto-provision membership in the default org (direct-workspace mode).
      orgId = DEFAULT_ORG_ID;
      const { error: joinError } = await supabaseAdmin
        .from("org_memberships")
        .upsert(
          { user_id: userId, organization_id: orgId, is_active: true },
          { onConflict: "user_id,organization_id" },
        );
      failed(joinError);
    }
    const { error: activeError } = await supabaseAdmin.from("profiles").upsert({ id: userId, active_organization_id: orgId }, { onConflict: "id" });
    failed(activeError);
  }

  tokenCache.set(token, { userId, orgId: orgId!, exp: Date.now() + 600_000 });
  return { userId, organizationId: orgId! };
}

/** A person working through something other than a signed-in browser (a key they made for Claude), already verified by the caller. */
export type Actor = { userId: string; organizationId: string; superAdmin: boolean };
const actors = new AsyncLocalStorage<Actor>();
export const currentActor = () => actors.getStore();
/** Runs `work` as this person in this organization: every permission check inside sees them, exactly as if they had clicked it. */
export const runAs = <T>(actor: Actor, work: () => Promise<T>): Promise<T> => actors.run(actor, work);

export async function getWorkspace() {
  const actor = currentActor();
  if (actor) return { userId: actor.userId, organizationId: actor.organizationId, whatsappChannelId: WHATSAPP_CHANNEL_ID };
  const request = getRequest();
  const authHeader = request?.headers.get("authorization") ?? "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
  if (!token) throw new Error("Unauthorized: sign in required");
  const { userId, organizationId } = await resolveFromToken(token);
  return { userId, organizationId, whatsappChannelId: WHATSAPP_CHANNEL_ID };
}

// System-level (webhooks, jobs) — no user context.
export function getSystemWorkspace(organizationId: string = DEFAULT_ORG_ID) {
  return { userId: null as string | null, organizationId, whatsappChannelId: WHATSAPP_CHANNEL_ID };
}

export { supabaseAdmin };
