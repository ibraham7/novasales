import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { allRows, checked } from "./access.server";
import { looksLikeLid } from "./audience-file";
const db = supabaseAdmin as any;
export interface AudienceFilter {
  lifecycle_stage?: string;
  department_id?: string;
  tag_ids?: string[];
  lead_status?: string;
  contact_ids?: string[];
}
export interface AudienceRecipient {
  contact_id: string;
  phone: string;
  display_name: string | null;
}
/**
 * WhatsApp sometimes identifies a person by an internal id (LID, «136391484780684@lid») instead of a
 * phone number. Such ids cannot receive a campaign message, so they are left out. They are known from
 * chats stored with «@lid», and a 14–15 digit number starting with 1 is never a real phone number.
 */
async function lidIdentifiers(org: string) {
  const sessions = await allRows(() =>
    db.from("msg_sessions").select("peer_identifier").eq("organization_id", org).ilike("peer_identifier", "%@lid").order("id"),
  );
  return new Set(sessions.map((s) => String(s.peer_identifier).split("@")[0]));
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
): Promise<{ recipients: AudienceRecipient[]; unknownNumbers: number }> {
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
  if (filter.contact_ids?.length)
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
  return { recipients: out, unknownNumbers: unknown.size };
}
export async function previewAudience(org: string, filter: AudienceFilter) {
  const { recipients, unknownNumbers } = await resolveAudienceWithSkipped(org, filter);
  return { count: recipients.length, sample: recipients.slice(0, 10), unknownNumbers };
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
      const phone = points.find((p) => p.contact_id === c.id)?.identifier?.split("@")[0] ?? null;
      return { id: c.id, name: c.display_name ?? c.full_name ?? null, phone, unknown: !!phone && (lids.has(phone) || looksLikeLid(phone)) };
    })
    .filter((c) => c.phone);
}

/**
 * Customers whose open ticket has been in one stage for at least `minDays`, with their WhatsApp number, for choosing who gets a
 * campaign (an offer). Only a stage of this organization is read; people without a usable number are left out.
 */
export async function stuckStageContacts(org: string, stageId: string, minDays: number, now = new Date()) {
  const { stuckTickets } = await import("./stuck-core");
  const { data: stage, error } = await db.from("crm_pipeline_stages").select("id,name,crm_pipelines!inner(organization_id)").eq("id", stageId).eq("crm_pipelines.organization_id", org).maybeSingle();
  if (error) throw new Error("تعذر تحميل المرحلة");
  if (!stage) throw new Error("المرحلة غير موجودة");
  const opps = await allRows(() =>
    db.from("opp_opportunities").select("id,contact_id,stage_entered_at,updated_at,opened_at,outcome,deleted_at").eq("organization_id", org).eq("stage_id", stageId).is("deleted_at", null).is("outcome", null).not("contact_id", "is", null).order("id"),
  );
  const stuck = stuckTickets(opps, now, minDays);
  if (!stuck.length) return { stage: stage.name as string, contacts: [] as any[] };
  const ids = stuck.map((s) => s.contactId);
  const contacts: any[] = [];
  const points: any[] = [];
  for (let i = 0; i < ids.length; i += 150) {
    const part = ids.slice(i, i + 150);
    contacts.push(...(await checked<any[]>(db.from("crm_contacts").select("id,display_name,full_name").eq("organization_id", org).in("id", part))));
    points.push(...(await checked<any[]>(db.from("crm_contact_points").select("contact_id,identifier,is_primary").eq("organization_id", org).eq("channel_type", "whatsapp").in("contact_id", part).order("is_primary", { ascending: false }))));
  }
  const lids = await lidIdentifiers(org);
  const nameOf = new Map(contacts.map((c) => [c.id, c.display_name ?? c.full_name ?? null]));
  const out = [];
  for (const s of stuck) {
    const phone = points.find((p) => p.contact_id === s.contactId)?.identifier?.split("@")[0] ?? null;
    if (!phone || lids.has(phone) || looksLikeLid(phone)) continue;
    out.push({ id: s.contactId, name: nameOf.get(s.contactId) ?? null, phone, days: s.days });
  }
  return { stage: stage.name as string, contacts: out };
}
