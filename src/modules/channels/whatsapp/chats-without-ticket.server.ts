/**
 * Every few minutes: opens the ticket of any recent WhatsApp chat that has none (see chats-without-ticket.ts). A chat the rep
 * started from their phone, or one whose first message arrived late, still becomes a ticket owned by the number's owner.
 * Only chats with a message in the last three days are looked at, so old history is never turned into tickets.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { AGENT_START_WINDOW_MS } from "./agent-start";
import { chatsWithoutTicket, peerDigits } from "./chats-without-ticket";

const db = supabaseAdmin as any;
const chunks = <T,>(items: T[], size: number) => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));

export async function openMissingTickets(limit = 100): Promise<{ checked: number }> {
  const since = new Date(Date.now() - AGENT_START_WINDOW_MS).toISOString();
  const { data: sessions, error } = await db
    .from("msg_sessions")
    .select("id,organization_id,channel_account_id,peer_identifier,last_message_at")
    .gte("last_message_at", since)
    .not("channel_account_id", "is", null)
    .order("last_message_at", { ascending: false })
    .limit(400);
  if (error) throw new Error(error.message);
  if (!sessions?.length) return { checked: 0 };

  const linked = new Set<string>();
  for (const part of chunks((sessions as { id: string }[]).map((s) => s.id), 100)) {
    const { data } = await db.from("crm_opportunity_sessions").select("session_ref").in("session_ref", part);
    for (const l of data ?? []) linked.add(l.session_ref);
  }
  const missing = chatsWithoutTicket(sessions, linked).slice(0, limit);
  if (!missing.length) return { checked: 0 };

  const { ensureOpportunity } = await import("./channel-events.server");
  const accounts = new Map<string, { organization_id: string; owner_user_id: string | null; external_ref: string } | null>();
  let checked = 0;
  for (const s of missing) {
    const accountId = s.channel_account_id!;
    if (!accounts.has(accountId)) {
      const { data } = await db.from("msg_channel_accounts").select("organization_id,owner_user_id,external_ref").eq("id", accountId).maybeSingle();
      accounts.set(accountId, data ?? null);
    }
    const account = accounts.get(accountId);
    if (!account) continue;
    const { data: last } = await db.from("msg_messages").select("direction,created_at").eq("session_id", s.id).order("created_at", { ascending: false }).limit(1).maybeSingle();
    try {
      await ensureOpportunity(
        db,
        { accountId, orgId: account.organization_id, ownerUserId: account.owner_user_id ?? null, externalRef: account.external_ref, providerId: "evolution" },
        { phone: peerDigits(s.peer_identifier!), sessionId: s.id, fromMe: last?.direction === "outbound", occurredAt: last?.created_at ?? s.last_message_at ?? undefined, trustRecent: true },
      );
      checked++;
    } catch (e) {
      console.error("[tickets] could not open a ticket for a chat", s.id, e instanceof Error ? e.message : e);
    }
  }
  return { checked };
}

let lastRun = 0;
/** At most once every five minutes, however often the caller asks. */
export async function openMissingTicketsThrottled() {
  if (Date.now() - lastRun < 5 * 60_000) return { checked: 0 };
  lastRun = Date.now();
  return openMissingTickets();
}
