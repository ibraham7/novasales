import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { allRows, checked } from "./access.server";
import { chooseSenders, takeTurns, type CustomerChat, type SenderChoice } from "./senders-core";
const db = supabaseAdmin as any;

const digits = (value: unknown) => String(value ?? "").split("@")[0]!.replace(/\D/g, "");

/** Which of these numbers writes to each customer (contact id → number). */
export async function assignSenders(org: string, contactIds: string[], accountIds: string[]): Promise<Map<string, SenderChoice>> {
  if (!contactIds.length) return new Map();
  const wanted = new Set(contactIds);
  const [accounts, sessions, points, opps] = await Promise.all([
    checked<any[]>(db.from("msg_channel_accounts").select("id,owner_user_id").eq("organization_id", org).in("id", accountIds)),
    allRows(() => db.from("msg_sessions").select("id,channel_account_id,peer_identifier,last_message_at").eq("organization_id", org).in("channel_account_id", accountIds).order("id")),
    allRows(() => db.from("crm_contact_points").select("id,contact_id,identifier").eq("organization_id", org).eq("channel_type", "whatsapp").order("id")),
    allRows(() => db.from("opp_opportunities").select("id,contact_id,owner_agent_id,outcome,opened_at").eq("organization_id", org).is("deleted_at", null).not("contact_id", "is", null).order("id")),
  ]);
  // A chat belongs to a customer by their number (or hidden WhatsApp id), or because it is linked to their ticket.
  const byNumber = new Map<string, string>();
  for (const p of points) if (wanted.has(p.contact_id) && digits(p.identifier)) byNumber.set(digits(p.identifier), p.contact_id);
  const contactOfOpp = new Map(opps.filter((o) => wanted.has(o.contact_id)).map((o) => [o.id, o.contact_id as string]));
  const linked = new Map<string, string>();
  if (sessions.some((s) => !byNumber.has(digits(s.peer_identifier)))) {
    const links = await allRows(() => db.from("crm_opportunity_sessions").select("id,opportunity_id,session_ref").eq("organization_id", org).order("id"));
    for (const l of links) {
      const contact = contactOfOpp.get(l.opportunity_id);
      if (contact) linked.set(l.session_ref, contact);
    }
  }
  const chats: CustomerChat[] = sessions.flatMap((s) => {
    const contactId = byNumber.get(digits(s.peer_identifier)) ?? linked.get(s.id);
    return contactId ? [{ contactId, accountId: s.channel_account_id, at: s.last_message_at }] : [];
  });
  const agentOf = new Map<string, string>();
  for (const o of opps.filter((o) => !o.outcome && o.owner_agent_id).sort((a, b) => String(a.opened_at ?? "").localeCompare(String(b.opened_at ?? ""))))
    agentOf.set(o.contact_id, o.owner_agent_id);
  // In the order the person chose the numbers, so the preview and the send share people out the same way.
  const inOrder = accountIds.flatMap((id) => accounts.filter((a) => a.id === id)).map((a) => ({ id: a.id as string, ownerUserId: (a.owner_user_id ?? null) as string | null }));
  return chooseSenders(contactIds, inOrder, chats, agentOf);
}

// A number that reached one of its protection limits rests, while the campaign goes on with the others. Kept in memory only:
// after a restart the number is simply asked again.
const resting = new Map<string, number>();
export const restNumber = (accountId: string, minutes: number) => void resting.set(accountId, Date.now() + minutes * 60_000);

/** Of a campaign's numbers: the ones that can send now, and the ones whose customers wait, with the reason. */
export async function splitSenders(org: string, accountIds: string[]) {
  const { pickBestAccountForOutreach } = await import("@/modules/risk/risk.server");
  const accounts = await checked<any[]>(db.from("msg_channel_accounts").select("id,display_name,status").eq("organization_id", org).in("id", accountIds));
  const ready: string[] = [];
  const waiting: { id: string; name: string; why: string }[] = [];
  for (const a of accounts) {
    if (a.status !== "connected") waiting.push({ id: a.id, name: a.display_name, why: "غير متصل" });
    else if ((resting.get(a.id) ?? 0) > Date.now() || !(await pickBestAccountForOutreach(org, [a.id]))) waiting.push({ id: a.id, name: a.display_name, why: "يرتاح ضمن حدود الحماية" });
    else ready.push(a.id);
  }
  return { ready, waiting, gone: accountIds.filter((id) => !accounts.some((a) => a.id === id)) };
}

const queuedFor = (org: string, campaignId: string, accountId: string) =>
  db.from("cmp_recipients").select("id").eq("campaign_id", campaignId).eq("organization_id", org).eq("status", "queued").eq("variables->>account_id", accountId);

/** Takes the next messages of a campaign, in turns between the numbers that can send. Only the run that holds the campaign calls it. */
export async function claimInTurns(org: string, campaignId: string, accountIds: string[], limit: number): Promise<any[]> {
  const lists = await Promise.all(accountIds.map((id) => checked<any[]>(queuedFor(org, campaignId, id).order("created_at").order("id").limit(limit))));
  const ids = takeTurns(lists, limit).map((r) => r.id as string);
  if (!ids.length) return [];
  const rows = await checked<any[]>(
    db.from("cmp_recipients").update({ status: "sending", claimed_at: new Date().toISOString() }).in("id", ids).eq("campaign_id", campaignId).eq("organization_id", org).eq("status", "queued").select("*"),
  );
  return rows.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
}

/** Customers of a number that was deleted cannot be written to by it, and are not moved to another agent's number behind their back. */
export async function failDeletedNumbers(org: string, campaignId: string, accountIds: string[]) {
  for (const id of accountIds)
    await checked(
      db.from("cmp_recipients").update({ status: "failed", failed_at: new Date().toISOString(), error: "الرقم المرسل حُذف من النظام" }).eq("campaign_id", campaignId).eq("organization_id", org).eq("status", "queued").eq("variables->>account_id", id),
    );
}

/** The note shown on the campaign while some customers wait for their number, or null. */
export async function waitingNote(org: string, campaignId: string, waiting: { id: string; name: string; why: string }[]): Promise<string | null> {
  const said: string[] = [];
  for (const w of waiting) if ((await checked<any[]>(queuedFor(org, campaignId, w.id).limit(1))).length) said.push(`«${w.name}» ${w.why}`);
  return said.length ? `زبائن هذه الأرقام ينتظرونها، والباقي مستمر: ${said.join("، ")}` : null;
}
