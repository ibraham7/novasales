import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { afterRound, missingMessages, readCatchUp } from "./catch-up";
import type { NormalizedMessage } from "./provider";
import { resolveAccountProvider } from "./registry.server";

const db = supabaseAdmin as any;
/** Kept small: this runs inside the shared minute job. The rest waits for the next minute. */
const PER_RUN = 100;
const RUN_MS = 20_000;

/** Every minute: numbers that came back through a new session get the messages written while they were unlinked. */
export async function tickNumberCatchUp(): Promise<{ saved: number }> {
  const { data: accounts, error } = await db
    .from("msg_channel_accounts")
    .select("id,organization_id,owner_user_id,external_ref,meta")
    .eq("status", "connected")
    .not("meta->catch_up", "is", null)
    .limit(20);
  if (error) throw new Error(error.message);
  let saved = 0;
  const stopAt = Date.now() + RUN_MS;
  for (const acc of accounts ?? []) {
    if (Date.now() > stopAt) break;
    const plan = readCatchUp(acc.meta);
    if (!plan) continue;
    let failed = false;
    let more = false;
    try {
      const ref = await resolveAccountProvider(acc.id);
      if (ref.provider.fetchMessagesBetween) {
        const records = await ref.provider.fetchMessagesBetween(ref.externalRef, plan.from, plan.to);
        const { events } = ref.provider.normalizeWebhook({ event: "messages.upsert", instance: ref.externalRef, data: records });
        const messages = events.flatMap((e): NormalizedMessage[] => (e.kind === "message.in" || e.kind === "message.out" ? [e.message] : []));
        const missing = await missingMessages(db, acc.organization_id, messages);
        more = missing.length > PER_RUN;
        const { saveMissedMessage } = await import("./channel-events.server");
        const ctx = { accountId: acc.id, orgId: acc.organization_id, ownerUserId: acc.owner_user_id ?? null, externalRef: ref.externalRef, providerId: ref.providerId };
        for (const { message, waiting } of missing.slice(0, PER_RUN)) {
          if (Date.now() > stopAt) {
            more = true;
            break;
          }
          await saveMissedMessage(db, ctx, message, waiting);
          saved++;
        }
      }
    } catch (e) {
      failed = true;
      console.error("[catch-up] round failed", acc.id, e instanceof Error ? e.message : e);
    }
    const next = afterRound(plan, { failed, more });
    const { data: fresh } = await db.from("msg_channel_accounts").select("meta").eq("id", acc.id).maybeSingle();
    if (!fresh) continue;
    const { catch_up: _done, ...rest } = fresh.meta ?? {};
    await db.from("msg_channel_accounts").update({ meta: next ? { ...rest, catch_up: next } : rest }).eq("id", acc.id);
  }
  return { saved };
}
