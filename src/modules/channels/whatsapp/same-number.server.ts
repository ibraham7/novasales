import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { forgetAccountProvider, resolveAccountProvider } from "./registry.server";
import { isSessionGone, phoneDigits, rejoinSameNumber, stillLinked } from "./same-number";

const db = supabaseAdmin as any;

/** The session is gone for sure: the engine says so. Anything unclear (engine not answering) counts as still linked. */
async function isAlive(accountId: string): Promise<boolean> {
  try {
    const ref = await resolveAccountProvider(accountId);
    const [{ state }, { data: plugin }] = await Promise.all([
      ref.provider.getStatus(ref.externalRef),
      db.from("plugin_whatsapp_evolution_instances").select("qr_code").eq("channel_account_id", accountId).maybeSingle(),
    ]);
    return stillLinked(state, Boolean(plugin?.qr_code));
  } catch (e) {
    return !isSessionGone(e);
  }
}

async function isAgent(orgId: string, userId: string): Promise<boolean> {
  const { data } = await db.from("rbac_user_roles").select("rbac_roles(key)").eq("user_id", userId).eq("organization_id", orgId);
  const keys = ((data ?? []) as any[]).map((r) => r.rbac_roles?.key);
  return keys.includes("sales");
}

/** A session has just connected: if its number was here before, the old record takes it over. Never throws. */
export async function onNumberConnected(orgId: string, accountId: string, knownPhone?: string | null): Promise<{ accountId: string; rejoined: boolean }> {
  try {
    let phone = phoneDigits(knownPhone);
    if (!phone) {
      const ref = await resolveAccountProvider(accountId);
      phone = phoneDigits((await ref.provider.getDebugInfo?.(ref.externalRef))?.phoneNumber);
    }
    return await rejoinSameNumber(db, orgId, accountId, phone, { isAlive, isAgent: (userId) => isAgent(orgId, userId), forget: forgetAccountProvider });
  } catch (e) {
    console.error("[same-number] check failed", e instanceof Error ? e.message : e);
    return { accountId, rejoined: false };
  }
}
