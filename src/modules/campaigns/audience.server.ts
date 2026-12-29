import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { allRows, checked } from "./access.server";
import { looksLikeLid } from "./audience-file";
import { wasReached, withoutReached } from "./exclude-core";
import type { CampaignSetup } from "./setup-core";
const db = supabaseAdmin as any;
export interface AudienceFilter {
  lifecycle_stage?: string;
  department_id?: string;
  tag_ids?: string[];
  lead_status?: string;
  contact_ids?: string[];
  /** Whoever got one of these earlier campaigns is left out. */
  exclude_campaign_ids?: string[];
  /** The numbers the campaign sends from, when there is more than one (see senders-core). */
  send_from?: string[];
  /** What was chosen in the form (see setup-core). */
  setup?: CampaignSetup;
}
export interface AudienceRecipient {
  contact_id: string;
  phone: string;
  display_name: string | null;
}
/**
 * WhatsApp sometimes identifies a person by an internal id (LID, «136391484780684@lid») instead of a
 * phone number. Such ids cannot receive a campaign message, so they are left out. They are known from
 * chats stored with «@lid», and an id of 14 digits or more is never a real phone number.
 */
async function lidIdentifiers(org: string) {
  const sessions = await allRows(() =>
    db.from("msg_sessions").select("peer_identifier").eq("organization_id", org).ilike("peer_identifier", "%@lid").order("id"),
  );
  return new Set(sessions.map((s) => String(s.peer_identifier).split("@")[0]));
}

/**
 * The WhatsApp numbers linked to the organization itself. They can be saved as customers too (someone tried a message between two of
 * them), and lists made by stage or kind of customer must not write to them. A person chosen by hand always stays.
 */
async function ownNumbers(org: string): Promise<Set<string>> {
  const accounts = await checked<any[]>(db.from("msg_channel_accounts").select("id,identifier").eq("organization_id", org));
  if (!accounts.length) return new Set();
  const linked = await checked<any[]>(db.from("plugin_whatsapp_evolution_instances").select("phone_number").in("channel_account_id", accounts.map((a) => a.id)));
  const digits = [...accounts.map((a) => a.identifier), ...linked.map((l) => l.phone_number)].map((x) => String(x ?? "").split(/[@:]/)[0]!.replace(/[\s+()-]/g, ""));
  return new Set(digits.filter((d) => /^\d{7,15}$/.test(d)));
}

/** The campaigns of a «إرسال للمتبقي» chain. Asked again at every send, so two of them prepared on the same day never reach one person twice. */
async function chainOf(org: string, root?: string): Promise<string[]> {
  if (!root) return [];
  const rows = await allRows(() =>
    db.from("cmp_campaigns").select("id").eq("organization_id", org).neq("status", "draft").or(`id.eq.${root},audience_filter->setup->>root.eq.${root}`).order("id"),
  );
  return rows.map((r) => r.id as string);
}

/**
 * An older campaign this one must leave out has started but its people are not written down yet (both launched at the same moment):
 * this one waits a minute, otherwise neither would see the other's people.
 */
export async function waitsForOlder(org: string, campaign: { id: string; created_at: string; audience_filter?: AudienceFilter | null }): Promise<boolean> {
  const f = campaign.audience_filter ?? {};
  const ids = new Set([...(f.exclude_campaign_ids ?? []), ...(await chainOf(org, f.setup?.root))]);
  if (!ids.size) return false;
  const starting = await checked<any[]>(
    db.from("cmp_campaigns").select("id").eq("organization_id", org).eq("status", "running").eq("audience_ready", false).lt("created_at", campaign.created_at).limit(100),
  );
  return starting.some((x) => ids.has(x.id));
}

/** Everyone the given campaigns reached. A campaign that is no longer there stops the send: guessing would message people twice. */
async function reachedBefore(org: string, campaignIds: string[]) {
  const ids = [...new Set(campaignIds)];
  if (!ids.length) return [];
  const parts = Array.from({ length: Math.ceil(ids.length / 50) }, (_, i) => ids.slice(i * 50, i * 50 + 50));
  const campaigns: any[] = [];
  for (const part of parts) campaigns.push(...(await checked<any[]>(db.from("cmp_campaigns").select("id,status").eq("organization_id", org).in("id", part))));
  if (campaigns.length !== ids.length) throw new Error("حملة من الحملات المستثناة لم تعد موجودة؛ افتح الحملة واحفظها من جديد");
  const statusOf = new Map(campaigns.map((c) => [c.id, c.status as string]));
  const rows: any[] = [];
  for (const part of parts)
    rows.push(...(await allRows(() => db.from("cmp_recipients").select("id,campaign_id,contact_id,phone,status,error").eq("organization_id", org).in("campaign_id", part).order("id"))));
  return rows.filter((r) => wasReached(r, statusOf.get(r.campaign_id) ?? "")) as { contact_id: string | null; phone: string }[];
}

export async function resolveAudience(
  org: string,
  filter: AudienceFilter,
): Promise<AudienceRecipient[]> {
  return (await resolveAudienceWithSkipped(org, filter)).recipients;
}

export async function resolveAudienceWithSkipped(
  org: string,
  filter: AudienceFilter,
): Promise<{ recipients: AudienceRecipient[]; unknownNumbers: number; excluded: number }> {
  const query = (ids?: string[]) => () => {
    let q = db
      .from("crm_contacts")
      .select("id,display_name,full_name,primary_department_id,lifecycle_stage")
      .eq("organization_id", org)
      .order("id");
    if (filter.lifecycle_stage) q = q.eq("lifecycle_stage", filter.lifecycle_stage);
    if (filter.department_id) q = q.eq("primary_department_id", filter.department_id);
    if (ids) q = q.in("id", ids);
    return q;
  };
  // Chosen or imported contacts are read in small groups so the request stays short.
  const contacts: any[] = [];
  // An empty choice means nobody, never everybody.
  if (filter.contact_ids)
    for (let i = 0; i < filter.contact_ids.length; i += 150)
      contacts.push(...(await allRows(query(filter.contact_ids.slice(i, i + 150)))));
  else contacts.push(...(await allRows(query())));
  let allowed = new Set(contacts.map((c) => c.id));
  if (filter.tag_ids?.length)
    throw new Error(
      "فلترة الحملات بالوسوم غير متاحة حاليًا؛ استخدم المرحلة أو القسم أو العملاء المحددين",
    );
  if (filter.lead_status) {
    const leads = await allRows(() =>
      db
        .from("crm_leads")
        .select("id,contact_id")
        .eq("organization_id", org)
        .eq("status", filter.lead_status)
        .order("id"),
    );
    const ids = new Set(leads.map((l) => l.contact_id));
    allowed = new Set([...allowed].filter((id) => ids.has(id)));
  }
  const points = await allRows(() =>
    db
      .from("crm_contact_points")
      .select("id,contact_id,identifier,is_primary")
      .eq("organization_id", org)
      .eq("channel_type", "whatsapp")
      .order("is_primary", { ascending: false })
      .order("id"),
  );
  const byId = new Map(contacts.map((c) => [c.id, c]));
  const lids = await lidIdentifiers(org);
  const own = filter.contact_ids ? new Set<string>() : await ownNumbers(org);
  const unknown = new Set<string>();
  const phones = new Set<string>(),
    seen = new Set<string>();
  const out: AudienceRecipient[] = [];
  for (const p of points) {
    const phone = String(p.identifier ?? "")
      .split("@")[0]
      .replace(/\D/g, "");
    if (allowed.has(p.contact_id) && !seen.has(p.contact_id) && (lids.has(phone) || looksLikeLid(phone))) {
      unknown.add(p.contact_id);
      continue;
    }
    if (
      !allowed.has(p.contact_id) ||
      seen.has(p.contact_id) ||
      phones.has(phone) ||
      own.has(phone) ||
      !/^\d{7,15}$/.test(phone)
    )
      continue;
    const c = byId.get(p.contact_id);
    seen.add(p.contact_id);
    phones.add(phone);
    out.push({
      contact_id: p.contact_id,
      phone,
      display_name: c?.display_name ?? c?.full_name ?? null,
    });
  }
  // A contact skipped for an unknown id but reachable on a real number is not counted as skipped.
  for (const r of out) unknown.delete(r.contact_id);
  const { kept, excluded } = withoutReached(out, await reachedBefore(org, [...(filter.exclude_campaign_ids ?? []), ...(await chainOf(org, filter.setup?.root))]));
  return { recipients: kept, unknownNumbers: unknown.size, excluded };
}
export async function previewAudience(org: string, filter: AudienceFilter) {
  const { recipients, unknownNumbers, excluded } = await resolveAudienceWithSkipped(org, filter);
  return { count: recipients.length, sample: recipients.slice(0, 10), unknownNumbers, excluded, contactIds: recipients.map((r) => r.contact_id) };
}
export function estimateSendTime(count: number, perMinute: number) {
  const minutes = Math.ceil(count / Math.max(1, perMinute));
  return {
    minutes,
    label:
      minutes >= 60
        ? `${Math.floor(minutes / 60)} ساعة و${minutes % 60} دقيقة`
        : `${minutes} دقيقة`,
  };
}

/**
 * Contacts for imported numbers: an existing contact with the same WhatsApp number is reused, other
 * numbers become new contacts (stage lead). Returns the contact ids in the file's order.
 */
export async function importAudienceContacts(org: string, rows: { phone: string; name: string | null }[]) {
  const byPhone = new Map<string, string>();
  for (let i = 0; i < rows.length; i += 150) {
    const points = await allRows(() =>
      db
        .from("crm_contact_points")
        .select("contact_id,identifier")
        .eq("organization_id", org)
        .eq("channel_type", "whatsapp")
        .in("identifier", rows.slice(i, i + 150).map((r) => r.phone))
        .order("id"),
    );
    for (const p of points) if (!byPhone.has(p.identifier)) byPhone.set(p.identifier, p.contact_id);
  }
  const missing = rows.filter((r) => !byPhone.has(r.phone));
  for (let i = 0; i < missing.length; i += 200) {
    const chunk = missing.slice(i, i + 200);
    const created = await checked<any[]>(
      db
        .from("crm_contacts")
        .insert(chunk.map((r) => ({ organization_id: org, display_name: r.name, full_name: r.name, lifecycle_stage: "lead" })))
        .select("id"),
    );
    if (created.length !== chunk.length) throw new Error("تعذر إضافة بعض جهات الاتصال؛ أعد المحاولة");
    await checked(
      db.from("crm_contact_points").insert(
        chunk.map((r, index) => ({
          organization_id: org,
          contact_id: created[index].id,
          channel_type: "whatsapp",
          identifier: r.phone,
          is_primary: true,
          verified: false,
        })),
      ),
    );
    chunk.forEach((r, index) => byPhone.set(r.phone, created[index].id));
  }
  return { contactIds: rows.map((r) => byPhone.get(r.phone)!), created: missing.length, existing: rows.length - missing.length };
}

/** Contacts with a WhatsApp number matching a name or number, for choosing campaign recipients. */
export async function contactNames(org: string, ids: string[]): Promise<Record<string, string>> {
  const [contacts, points] = await Promise.all([
    checked<any[]>(db.from("crm_contacts").select("id,display_name,full_name").eq("organization_id", org).in("id", ids)),
    checked<any[]>(db.from("crm_contact_points").select("contact_id,identifier").eq("organization_id", org).eq("channel_type", "whatsapp").in("contact_id", ids).order("is_primary", { ascending: false })),
  ]);
  const phone = (id: string) => String(points.find((p) => p.contact_id === id)?.identifier ?? "").split("@")[0]!;
  return Object.fromEntries(contacts.map((c) => [c.id, String(c.display_name || c.full_name || phone(c.id))]));
}
export async function searchAudienceContacts(org: string, search: string) {
  const term = search.trim().replace(/[%_,()]/g, "");
  const digits = term.replace(/[^0-9٠-٩]/g, "").replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660));
  let contacts: any[];
  if (digits.length >= 3) {
    const points = await checked<any[]>(
      db
        .from("crm_contact_points")
        .select("contact_id")
        .eq("organization_id", org)
        .eq("channel_type", "whatsapp")
        .ilike("identifier", `%${digits}%`)
        .limit(50),
    );
    const ids = [...new Set(points.map((p) => p.contact_id))];
    contacts = ids.length
      ? await checked<any[]>(db.from("crm_contacts").select("id,display_name,full_name").eq("organization_id", org).in("id", ids))
      : [];
  } else {
    let q = db.from("crm_contacts").select("id,display_name,full_name").eq("organization_id", org).order("last_activity_at", { ascending: false, nullsFirst: false }).limit(50);
    if (term) q = q.or(`display_name.ilike.%${term}%,full_name.ilike.%${term}%`);
    contacts = await checked<any[]>(q);
  }
  if (!contacts.length) return [];
  const points = await checked<any[]>(
    db
      .from("crm_contact_points")
      .select("contact_id,identifier,is_primary")
      .eq("organization_id", org)
      .eq("channel_type", "whatsapp")
      .in("contact_id", contacts.map((c) => c.id))
      .order("is_primary", { ascending: false }),
  );
  const lids = await lidIdentifiers(org);
  return contacts
    .map((c) => {
      const phones = points.filter((p) => p.contact_id === c.id && p.identifier).map((p) => String(p.identifier).split("@")[0]!);
      // A hidden id next to a real number does not make the person unreachable.
      const real = phones.find((x) => !lids.has(x) && !looksLikeLid(x));
      return { id: c.id, name: c.display_name ?? c.full_name ?? null, phone: real ?? phones[0] ?? null, unknown: phones.length > 0 && !real };
    })
    .filter((c) => c.phone);
}

/**
 * Customers whose ticket is in one of these stages, there for at least `minDays` (0 = everyone), with their WhatsApp number, for
 * choosing who gets a campaign (an offer). Only stages of this organization are read; people without a usable number are left out.
 */
export async function stageContacts(org: string, stageIds: string[], minDays: number, now = new Date()) {
  const { isClosedStage, stuckTickets } = await import("./stuck-core");
  const ids = [...new Set(stageIds)];
  const stages = await checked<any[]>(
    db.from("crm_pipeline_stages").select("id,name,is_won,is_lost,crm_pipelines!inner(organization_id)").in("id", ids).eq("crm_pipelines.organization_id", org),
  );
  if (stages.length !== ids.length) throw new Error("المرحلة غير موجودة؛ حدّث الصفحة");
  const opps = await allRows(() =>
    db.from("opp_opportunities").select("id,contact_id,stage_id,stage_entered_at,updated_at,opened_at,outcome,deleted_at").eq("organization_id", org).in("stage_id", ids).is("deleted_at", null).not("contact_id", "is", null).order("id"),
  );
  const found = stuckTickets(opps, now, minDays, new Set(stages.filter(isClosedStage).map((s) => s.id)));
  if (!found.length) return { contacts: [] as { id: string; name: string | null; phone: string; days: number; stage: string }[], noNumber: 0 };
  const contacts: any[] = [];
  const points: any[] = [];
  for (let i = 0; i < found.length; i += 150) {
    const part = found.slice(i, i + 150).map((s) => s.contactId);
    contacts.push(...(await checked<any[]>(db.from("crm_contacts").select("id,display_name,full_name").eq("organization_id", org).in("id", part))));
    points.push(...(await checked<any[]>(db.from("crm_contact_points").select("contact_id,identifier,is_primary").eq("organization_id", org).eq("channel_type", "whatsapp").in("contact_id", part).order("is_primary", { ascending: false }))));
  }
  const [lids, own] = await Promise.all([lidIdentifiers(org), ownNumbers(org)]);
  const nameOf = new Map(contacts.map((c) => [c.id, (c.display_name ?? c.full_name ?? null) as string | null]));
  const stageOf = new Map(stages.map((s) => [s.id, s.name as string]));
  // The first usable number: a hidden WhatsApp id next to a real number does not leave the person out.
  const phoneOf = new Map<string, string>();
  for (const p of points) {
    const phone = String(p.identifier ?? "").split("@")[0]!.replace(/\D/g, "");
    if (!phoneOf.has(p.contact_id) && /^\d{7,15}$/.test(phone) && !lids.has(phone) && !looksLikeLid(phone)) phoneOf.set(p.contact_id, phone);
  }
  const people = found.filter((s) => !own.has(phoneOf.get(s.contactId) ?? ""));
  const out = people.flatMap((s) => {
    const phone = phoneOf.get(s.contactId);
    return phone ? [{ id: s.contactId, name: nameOf.get(s.contactId) ?? null, phone, days: s.days, stage: stageOf.get(s.stageId ?? "") ?? "" }] : [];
  });
  return { contacts: out, noNumber: people.length - out.length };
}
