// Reading for the tools. Every function starts from a Scope: the organizations this call covers, and for each what the person behind the
// key may see there. Rows are taken only through it.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { requireAnyPermission, type WorkspaceAccess } from "@/platform/rbac/rbac.server";
import { canAccessOpportunityRow, getOpportunityVisibility } from "@/platform/rbac/data-scope.server";
import { runAs } from "@/platform/workspace/workspace.server";
import { readPages } from "@/modules/crm/last-contact.server";
import { includesText, isUuid, pick } from "./args";
import { actorIn, type Caller, type OrgRef } from "./caller.server";
import { oneLine, zoneOf, type Msg } from "./text";

export const db = supabaseAdmin as any;
export async function rows(query: any): Promise<any[]> {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data ?? [];
}
/** Many ids at once make the request too long, so they go in groups, a few at a time. */
export async function byIds(ids: Iterable<string>, read: (part: string[]) => any): Promise<any[]> {
  const list = [...new Set(ids)];
  const parts = Array.from({ length: Math.ceil(list.length / 100) }, (_, i) => list.slice(i * 100, i * 100 + 100));
  const out: any[] = [];
  for (let i = 0; i < parts.length; i += 6) out.push(...(await Promise.all(parts.slice(i, i + 6).map((p) => readPages(() => read(p))))).flat());
  return out;
}

const VIEW = ["crm.opportunities.view", "opportunities.view", "opportunities.view_department", "opportunities.view_own"];
export type OrgScope = OrgRef & { access: WorkspaceAccess; zone: string; all: boolean };
export type Scope = { orgs: OrgScope[]; ids: string[]; org: (id: string) => OrgScope };

/** The organizations a call is about: the named one, or every one the key reaches. */
export function chosenOrgs(caller: Caller, wanted?: string): OrgRef[] {
  if (!wanted) return caller.orgs;
  const found = pick(caller.orgs, wanted);
  if (!found.length) throw new Error(`لا توجد مؤسسة باسم «${wanted}» ضمن صلاحية هذا المفتاح. استعمل list_organizations`);
  if (found.length > 1) throw new Error(`أكثر من مؤسسة تطابق «${wanted}»: ${found.map((o) => `${oneLine(o.name)} (${o.id})`).join("، ")}. أرسل المعرّف`);
  return found;
}

export async function scopeOf(caller: Caller, wanted?: string): Promise<Scope> {
  const chosen = chosenOrgs(caller, wanted);
  const ids = chosen.map((o) => o.id);
  for (const id of ids) caller.used.add(id);
  // Without the calendar tables every organization simply has the default time.
  const { data: settings } = await db.from("cal_settings").select("organization_id,timezone").in("organization_id", ids);
  const zones = new Map<string, string>((settings ?? []).map((s: any) => [s.organization_id, s.timezone]));
  const orgs = await Promise.all(
    chosen.map(async (o) => {
      const access: WorkspaceAccess = caller.superAdmin
        ? { userId: caller.userId, organizationId: o.id, permissions: [], roleKeys: [], departmentIds: [], isSuperAdmin: true }
        : await runAs(actorIn(caller, o.id), () => requireAnyPermission(VIEW));
      return { ...o, access, zone: zoneOf(zones.get(o.id)), all: getOpportunityVisibility(access) === "all" };
    }),
  );
  const byId = new Map(orgs.map((o) => [o.id, o]));
  return { orgs, ids, org: (id) => byId.get(id)! };
}

export type Person = { id: string; name: string; orgId: string };
export type Stage = { id: string; name: string; orgId: string; pipeline: string; ord: number; won: boolean; lost: boolean };

export async function peopleOf(scope: Scope): Promise<Person[]> {
  const members = await readPages(() => db.from("org_memberships").select("id,user_id,organization_id").in("organization_id", scope.ids).eq("is_active", true));
  const names = await namesOf(members.map((m) => m.user_id));
  return members.map((m) => ({ id: m.user_id, orgId: m.organization_id, name: names.get(m.user_id) ?? "بلا اسم" }));
}
export async function namesOf(userIds: Iterable<string | null | undefined>): Promise<Map<string, string>> {
  const ids = [...userIds].filter((x): x is string => !!x);
  const found = await byIds(ids, (p) => db.from("profiles").select("id,full_name").in("id", p));
  return new Map(found.map((p) => [p.id, oneLine(p.full_name, 60) || "بلا اسم"]));
}
export async function stagesOf(scope: Scope): Promise<Stage[]> {
  const found = await readPages(() => db.from("crm_pipeline_stages").select("id,name,ord,is_won,is_lost,crm_pipelines!inner(organization_id,name)").in("crm_pipelines.organization_id", scope.ids));
  return found
    .map((s) => ({ id: s.id, name: oneLine(s.name, 80), orgId: s.crm_pipelines.organization_id, pipeline: oneLine(s.crm_pipelines.name, 80), ord: s.ord ?? 0, won: !!s.is_won, lost: !!s.is_lost }))
    .sort((a, b) => a.pipeline.localeCompare(b.pipeline, "ar") || a.ord - b.ord);
}

export type Ticket = {
  id: string; orgId: string; contactId: string | null; title: string | null; ownerId: string | null; stageId: string | null; outcome: string | null;
  openedAt: string; closedAt: string | null; stageSince: string | null; value: number | null; currency: string | null; source: string | null;
};
const TICKET = "id,organization_id,contact_id,title,owner_agent_id,department_id,stage_id,outcome,opened_at,closed_at,stage_entered_at,value,currency,source";
const asTicket = (o: any): Ticket => ({
  id: o.id, orgId: o.organization_id, contactId: o.contact_id, title: o.title, ownerId: o.owner_agent_id, stageId: o.stage_id, outcome: o.outcome,
  openedAt: o.opened_at, closedAt: o.closed_at, stageSince: o.stage_entered_at ?? null, value: o.value, currency: o.currency, source: o.source,
});

/** Every ticket in the scope that the person may see. */
export async function ticketsOf(scope: Scope): Promise<Ticket[]> {
  const found = await readPages(() => db.from("opp_opportunities").select(TICKET).in("organization_id", scope.ids).is("deleted_at", null));
  return found.filter((o) => canAccessOpportunityRow(scope.org(o.organization_id).access, o)).map(asTicket);
}

export type Chat = {
  id: string; orgId: string; number: string; peer: string; pushName: string | null; createdAt: string; lastAt: string | null; preview: string | null; unread: number;
  ticket: Ticket | null;
};

/**
 * The chats in the scope that the person may see, with their ticket. As on the chat page, one without a ticket is only for whoever sees the
 * whole organization. `since` leaves out chats with nothing newer.
 */
export async function chatsOf(scope: Scope, tickets: Ticket[], filter: { since?: string; ids?: string[]; ticketId?: string } = {}): Promise<Chat[]> {
  const base = (part?: string[]) => {
    let q = db.from("msg_sessions").select("id,organization_id,channel_account_id,peer_identifier,push_name,created_at,last_message_at,last_message_preview,unread_count").in("organization_id", scope.ids);
    if (filter.since) q = q.gte("last_message_at", filter.since);
    return part ? q.in("id", part) : q;
  };
  const link = (part?: string[]) => {
    let q = db.from("crm_opportunity_sessions").select("id,opportunity_id,session_ref").in("organization_id", scope.ids);
    if (filter.ticketId) q = q.eq("opportunity_id", filter.ticketId);
    return part ? q.in("session_ref", part) : q;
  };
  let links: any[];
  let sessions: any[];
  if (filter.ticketId) {
    links = await readPages(() => link());
    sessions = await byIds(links.map((l) => l.session_ref).filter(isUuid), base);
  } else if (filter.ids) [links, sessions] = await Promise.all([byIds(filter.ids, link), byIds(filter.ids, base)]);
  else [links, sessions] = await Promise.all([readPages(() => link()), readPages(() => base())]);

  const ticketById = new Map(tickets.map((t) => [t.id, t]));
  const ticketOf = new Map<string, Ticket>();
  for (const l of links) {
    const t = ticketById.get(l.opportunity_id);
    if (t && (!ticketOf.has(l.session_ref) || (ticketOf.get(l.session_ref)!.outcome && !t.outcome))) ticketOf.set(l.session_ref, t);
  }
  const accounts = await byIds(sessions.map((s) => s.channel_account_id), (p) => db.from("msg_channel_accounts").select("id,display_name").in("id", p).in("organization_id", scope.ids));
  const numbers = new Map(accounts.map((a) => [a.id, oneLine(a.display_name, 60)]));
  return sessions
    .map((s): Chat => ({
      id: s.id, orgId: s.organization_id, number: numbers.get(s.channel_account_id) ?? "—", peer: String(s.peer_identifier ?? ""), pushName: s.push_name, createdAt: s.created_at,
      lastAt: s.last_message_at, preview: s.last_message_preview, unread: s.unread_count ?? 0, ticket: ticketOf.get(s.id) ?? null,
    }))
    .filter((c) => c.ticket || scope.org(c.orgId).all);
}

export type Contact = { name: string; phone: string };
export async function contactsOf(scope: Scope, contactIds: Iterable<string | null>): Promise<Map<string, Contact>> {
  const ids = [...contactIds].filter((x): x is string => !!x);
  const [cards, points] = await Promise.all([
    byIds(ids, (p) => db.from("crm_contacts").select("id,display_name,full_name").in("organization_id", scope.ids).in("id", p)),
    byIds(ids, (p) => db.from("crm_contact_points").select("id,contact_id,identifier,is_primary").in("organization_id", scope.ids).eq("channel_type", "whatsapp").in("contact_id", p)),
  ]);
  const phones = new Map<string, string>();
  for (const p of points) if (!phones.has(p.contact_id) || p.is_primary) phones.set(p.contact_id, phoneOf(p.identifier));
  return new Map(cards.map((c) => [c.id, { name: oneLine(c.display_name || c.full_name, 80), phone: phones.get(c.id) ?? "" }]));
}
/** WhatsApp's hidden ids («…@lid») are not numbers anyone can call. */
export const phoneOf = (identifier: unknown) => (String(identifier ?? "").includes("@lid") ? "رقم مخفي" : String(identifier ?? "").split("@")[0]!.slice(0, 30));

export type Message = Msg & { id: string; organization_id: string; session_id: string };
/** The messages of these chats, oldest first in each chat. */
export async function messagesOf(scope: Scope, chatIds: string[], range: { from?: string; to?: string; find?: string }, columns = "content,message_type,media_url,media_meta,status,sent_by_user_id"): Promise<Map<string, Message[]>> {
  const read = (column: string) => byIds(chatIds, (p) => {
    let q = db.from("msg_messages").select(`id,organization_id,session_id,direction,is_internal,created_at,${columns}`).in("organization_id", scope.ids).in("session_id", p);
    if (range.from) q = q.gte("created_at", range.from);
    if (range.to) q = q.lt("created_at", range.to);
    if (range.find) q = q.ilike(column, `%${range.find.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
    return q;
  });
  // A search also looks in what was said in the voice notes that are written out.
  const found = range.find ? (await Promise.all([read("content"), read("media_meta->>transcript")])).flat() : await read("content");
  const out = new Map<string, Message[]>();
  for (const m of new Map(found.map((m) => [m.id, m])).values()) (out.get(m.session_id) ?? out.set(m.session_id, []).get(m.session_id)!).push(m);
  for (const list of out.values()) list.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || (a.id < b.id ? -1 : 1));
  return out;
}

export type TicketFilter = { agent?: string; stage?: string; status?: string };
/** A test for tickets by agent, stage and status; names that match nothing are an error, not an empty answer. */
export async function ticketFilter(scope: Scope, f: TicketFilter): Promise<((t: Ticket | null) => boolean) | null> {
  if (!f.agent && !f.stage && !f.status) return null;
  const [people, stages] = await Promise.all([f.agent && f.agent !== "none" ? peopleOf(scope) : [], f.stage ? stagesOf(scope) : []]);
  const owners = f.agent && f.agent !== "none" ? new Set(pick(people, f.agent).map((p) => p.id)) : null;
  if (owners && !owners.size) throw new Error(`لا يوجد موظف باسم «${f.agent}». المتاح: ${names(people)}`);
  const stageIds = f.stage ? new Set(pick(stages, f.stage).map((s) => s.id)) : null;
  if (stageIds && !stageIds.size) throw new Error(`لا توجد مرحلة باسم «${f.stage}». المتاح: ${names(stages)}`);
  return (t) =>
    !!t &&
    (f.agent !== "none" || !t.ownerId) &&
    (!owners || (!!t.ownerId && owners.has(t.ownerId))) &&
    (!stageIds || (!!t.stageId && stageIds.has(t.stageId))) &&
    (!f.status || f.status === "all" || (f.status === "open" ? !t.outcome : t.outcome === f.status));
}
const names = (list: { name: string }[]) => [...new Set(list.map((x) => x.name))].slice(0, 60).join("، ") || "لا أحد";

export const chatMatches = (c: Chat, contact: Contact | undefined, wanted: string) => {
  const digits = wanted.replace(/\D/g, "");
  return [contact?.name, c.pushName, c.ticket?.title].some((x) => includesText(x, wanted)) || (digits.length >= 4 && [contact?.phone, c.peer].some((x) => String(x ?? "").replace(/\D/g, "").includes(digits)));
};
