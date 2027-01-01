import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { forgetAccountProvider, resolveAccountProvider } from "./registry.server";
import { phoneDigits, rejoinSameNumber } from "./same-number";

const db = supabaseAdmin as any;

/** The session is gone for sure: the engine says so. Anything unclear (engine not answering) counts as still linked. */
async function isAlive(accountId: string): Promise<boolean> {
  try {
    const ref = await resolveAccountProvider(accountId);
    return (await ref.provider.getStatus(ref.externalRef)).state !== "disconnected";
  } catch (e) {
    return !/does not exist|not found|\b404\b/i.test(e instanceof Error ? e.message : String(e));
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
