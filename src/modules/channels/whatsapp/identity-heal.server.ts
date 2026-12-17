/**
 * Heals conversations that were already split in two (customer's replies under the hidden id, our phone messages under the
 * number) before the fix. For each candidate chat it reads the messages WhatsApp itself keeps (Evolution's store) and looks
 * for the two ids side by side; only then are the two customer cards and chats joined. No guessing: no pair, no change.
 * A few chats per round, each chat once per server run.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { idsFromHistoryRecord, findCustomer, joinCustomers, rememberIds, joinChats, type MessageIds } from "./conversation-identity";

const db = supabaseAdmin as any;
const looked = new Set<string>();
const PER_ROUND = 5;

async function candidates(): Promise<any[]> {
  // Chats under a hidden id, and chats our agent started from the phone (the other half of a split conversation).
  const { data: hidden } = await db
    .from("msg_sessions")
    .select("id, organization_id, channel_account_id, peer_identifier")
    .like("peer_identifier", "%@lid")
    .not("channel_account_id", "is", null)
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .limit(300);
  const since = new Date(Date.now() - 180 * 86_400_000).toISOString();
  const { data: started } = await db
    .from("opp_opportunities")
    .select("id")
    .eq("source", "whatsapp_outbound")
    .gte("opened_at", since)
    .limit(500);
  const oppIds = ((started ?? []) as any[]).map((o) => o.id);
  let agentChats: any[] = [];
  for (let i = 0; i < oppIds.length; i += 100) {
    const { data: links } = await db.from("crm_opportunity_sessions").select("session_ref").in("opportunity_id", oppIds.slice(i, i + 100));
    const refs = ((links ?? []) as any[]).map((l) => l.session_ref).filter(Boolean);
    if (!refs.length) continue;
    const { data: chats } = await db
      .from("msg_sessions")
      .select("id, organization_id, channel_account_id, peer_identifier")
      .in("id", refs)
      .not("channel_account_id", "is", null);
    agentChats = agentChats.concat(((chats ?? []) as any[]).filter((c) => !String(c.peer_identifier).endsWith("@lid")));
  }
  return [...(hidden ?? []), ...agentChats].filter((c) => !looked.has(c.id));
}

export async function tickHiddenIdChats(): Promise<{ joined: number }> {
  const { opFetchHistory } = await import("./channel-ops.server");
  let joined = 0;
  for (const chat of (await candidates()).slice(0, PER_ROUND)) {
    looked.add(chat.id);
    const records = ((await opFetchHistory(chat.channel_account_id, chat.peer_identifier, 40).catch(() => [])) ?? []) as any[];
    let phone: string | null = null;
    let lid: string | null = null;
    for (const r of records) {
      const found = idsFromHistoryRecord(r);
      phone ??= found.phone;
      lid ??= found.lid;
      if (phone && lid) break;
    }
    if (!phone || !lid) continue;
    const org = chat.organization_id as string;
    const ids: MessageIds = { phone, lid, own: String(chat.peer_identifier).split("@")[0] ?? "" };
    const found = await findCustomer(db, org, ids);
    let contactId = found.contactId;
    if (!contactId) continue;
    for (const other of found.duplicates) contactId = await joinCustomers(db, org, contactId, other);
    await rememberIds(db, org, contactId, ids);
    if (await joinChats(db, org, chat.channel_account_id, contactId)) joined++;
    else if (found.duplicates.length) joined++;
  }
  return { joined };
}
