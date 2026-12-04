/**
 * Customers handled by more than one agent. Each agent has their own WhatsApp number; when two agents have BOTH written to the
 * same customer from their own numbers (from the system or outside it: the system sees the chats of every connected number), that
 * customer is flagged for the supervisor. A number that belongs to nobody in particular (the company's public number) is not an
 * agent, and a customer who only wrote to a second agent without an answer from them is not flagged. Pure: rows in, conflicts out;
 * `scanAgentConflicts` reads and writes the database, which is passed in.
 */
export const SCAN_DAYS = 14;
const CHUNK = 100;
const chunks = <T>(items: T[], size = CHUNK) => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
const digits = (v: unknown) => String(v ?? "").split("@")[0]!.replace(/\D/g, "");

export type Engagement = { userId: string; accountId: string; sessionId: string; outbound: number; firstAt: string; lastAt: string };
export type Conflict = { contactId: string; engagements: Engagement[]; key: string };

export type ScanRows = {
  sessions: { id: string; channel_account_id: string | null; peer_identifier: string | null }[];
  accountOwner: Map<string, string | null>;
  outbound: { session_id: string; created_at: string }[];
  contactOfPhone: Map<string, string>;
};

export function findConflicts(rows: ScanRows): Conflict[] {
  const outboundBy = new Map<string, { n: number; first: string; last: string }>();
  for (const m of rows.outbound) {
    const have = outboundBy.get(m.session_id);
    outboundBy.set(m.session_id, { n: (have?.n ?? 0) + 1, first: have && have.first < m.created_at ? have.first : m.created_at, last: have && have.last > m.created_at ? have.last : m.created_at });
  }
  // contact → agent → engagement
  const perContact = new Map<string, Map<string, Engagement>>();
  for (const s of rows.sessions) {
    const peer = s.peer_identifier ?? "";
    if (!s.channel_account_id || peer.endsWith("@g.us")) continue;
    const owner = rows.accountOwner.get(s.channel_account_id);
    if (!owner) continue; // a shared / company number is not an agent
    const out = outboundBy.get(s.id);
    if (!out) continue; // the customer wrote to this agent, but the agent has not answered
    const contactId = rows.contactOfPhone.get(digits(peer));
    if (!contactId) continue;
    const agents = perContact.get(contactId) ?? new Map<string, Engagement>();
    const have = agents.get(owner);
    agents.set(owner, have
      ? { ...have, outbound: have.outbound + out.n, firstAt: have.firstAt < out.first ? have.firstAt : out.first, lastAt: have.lastAt > out.last ? have.lastAt : out.last }
      : { userId: owner, accountId: s.channel_account_id, sessionId: s.id, outbound: out.n, firstAt: out.first, lastAt: out.last });
    perContact.set(contactId, agents);
  }
  const conflicts: Conflict[] = [];
  for (const [contactId, agents] of perContact) {
    if (agents.size < 2) continue;
    const engagements = [...agents.values()].sort((a, b) => a.firstAt.localeCompare(b.firstAt));
    conflicts.push({ contactId, engagements, key: engagements.map((e) => e.userId).sort().join(",") });
  }
  return conflicts;
}

export type ScanDeps = { notifyManagers?: (input: { organizationId: string; contactId: string; opportunityId: string | null; agentIds: string[] }) => Promise<void>; now?: Date };
export type ScanSummary = { found: number; created: number; reopened: number; autoResolved: number };

/** One scan of an organization: records new conflicts, reopens one whose agents changed, closes one that no longer holds. */
export async function scanAgentConflicts(db: any, organizationId: string, deps: ScanDeps = {}): Promise<ScanSummary> {
  const now = deps.now ?? new Date();
  const since = new Date(now.getTime() - SCAN_DAYS * 86_400_000).toISOString();
  const out: ScanSummary = { found: 0, created: 0, reopened: 0, autoResolved: 0 };
  const { data: sessions, error } = await db.from("msg_sessions").select("id,channel_account_id,peer_identifier").eq("organization_id", organizationId).gte("last_message_at", since).not("channel_account_id", "is", null).limit(5000);
  if (error) throw new Error(error.message);
  const list: ScanRows["sessions"] = (sessions ?? []).filter((s: any) => !String(s.peer_identifier ?? "").endsWith("@g.us"));

  const accountOwner = new Map<string, string | null>();
  const accountIds = [...new Set(list.map((s) => s.channel_account_id as string))];
  for (const part of chunks(accountIds)) {
    const { data, error: e } = await db.from("msg_channel_accounts").select("id,owner_user_id").eq("organization_id", organizationId).in("id", part);
    if (e) throw new Error(e.message);
    for (const a of data ?? []) accountOwner.set(a.id, a.owner_user_id ?? null);
  }
  // Only sessions of numbers that belong to an agent can matter.
  const mine = list.filter((s) => accountOwner.get(s.channel_account_id as string));
  const outbound: ScanRows["outbound"] = [];
  for (const part of chunks(mine.map((s) => s.id))) {
    const { data, error: e } = await db.from("msg_messages").select("session_id,created_at,is_internal").eq("organization_id", organizationId).eq("direction", "outbound").gte("created_at", since).in("session_id", part).limit(5000);
    if (e) throw new Error(e.message);
    // Internal team notes are not messages to the customer.
    outbound.push(...(data ?? []).filter((m: any) => m.is_internal !== true));
  }
  const contactOfPhone = new Map<string, string>();
  const phones = [...new Set(mine.map((s) => digits(s.peer_identifier)).filter(Boolean))];
  for (const part of chunks(phones)) {
    const { data, error: e } = await db.from("crm_contact_points").select("contact_id,identifier").eq("organization_id", organizationId).eq("channel_type", "whatsapp").in("identifier", part);
    if (e) throw new Error(e.message);
    for (const p of data ?? []) contactOfPhone.set(digits(p.identifier), p.contact_id);
  }

  const conflicts = findConflicts({ sessions: mine, accountOwner, outbound, contactOfPhone });
  out.found = conflicts.length;
  const { data: existingRows, error: existingError } = await db.from("crm_agent_conflicts").select("id,contact_id,status,agent_ids").eq("organization_id", organizationId);
  if (existingError) throw new Error(existingError.message);
  const existing = new Map<string, any>((existingRows ?? []).map((r: any) => [r.contact_id, r]));

  for (const c of conflicts) {
    const agentIds = [...new Set(c.engagements.map((e) => e.userId))];
    const { data: opp } = await db.from("opp_opportunities").select("id,owner_agent_id").eq("organization_id", organizationId).eq("contact_id", c.contactId).is("deleted_at", null).is("outcome", null).order("opened_at", { ascending: false }).limit(1).maybeSingle();
    const fields = { opportunity_id: opp?.id ?? null, owner_user_id: opp?.owner_agent_id ?? null, agent_ids: agentIds, details: c.engagements, last_seen_at: now.toISOString() };
    const have = existing.get(c.contactId);
    if (!have) {
      const { error: e } = await db.from("crm_agent_conflicts").insert({ organization_id: organizationId, contact_id: c.contactId, status: "open", detected_at: now.toISOString(), ...fields });
      if (e) throw new Error(e.message);
      out.created++;
      await deps.notifyManagers?.({ organizationId, contactId: c.contactId, opportunityId: opp?.id ?? null, agentIds }).catch(() => {});
      continue;
    }
    const sameAgents = JSON.stringify([...(have.agent_ids ?? [])].sort()) === JSON.stringify([...agentIds].sort());
    // A conflict the supervisor dismissed stays dismissed, unless another agent joined; a resolved one that returns is open again.
    const reopen = have.status === "resolved" || (have.status === "dismissed" && !sameAgents);
    await db.from("crm_agent_conflicts").update({ ...fields, ...(reopen ? { status: "open", resolved_by: null, resolved_at: null, note: null, detected_at: now.toISOString() } : {}) }).eq("id", have.id).eq("organization_id", organizationId);
    if (reopen) {
      out.reopened++;
      await deps.notifyManagers?.({ organizationId, contactId: c.contactId, opportunityId: opp?.id ?? null, agentIds }).catch(() => {});
    }
  }
  const still = new Set(conflicts.map((c) => c.contactId));
  for (const r of existing.values()) {
    if (r.status === "open" && !still.has(r.contact_id)) {
      await db.from("crm_agent_conflicts").update({ status: "resolved", resolved_at: now.toISOString(), note: "انتهى التعارض (لم يعد مندوبان يراسلان العميل)" }).eq("id", r.id).eq("organization_id", organizationId);
      out.autoResolved++;
    }
  }
  return out;
}
