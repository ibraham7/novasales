import { createServerFn } from "@tanstack/react-start";
import { z } from "@/lib/validation";
import { ACTIVE_STATUSES, CALL_STATUSES, MISSING_TABLE_MESSAGE, SERVICE_OFF_REASON, isLostCall, isMissingTable, lineBusy, pickPhone } from "./call-model";

const id = z.string().uuid();
const TICKET_PERMISSIONS = ["crm.opportunities.view", "opportunities.view", "opportunities.view_department", "opportunities.view_own"];

/** Who is calling and what they may see. Every function below starts here, so the organization is always the caller's. */
async function callsAccess() {
  const { getWorkspaceAccess } = await import("@/platform/rbac/rbac.server");
  const { getOpportunityVisibility } = await import("@/platform/rbac/data-scope.server");
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const access = await getWorkspaceAccess();
  if (!access.isSuperAdmin && !TICKET_PERMISSIONS.some((p) => access.permissions.includes(p))) throw new Error("ليس لديك صلاحية المكالمات");
  return { access, visibility: getOpportunityVisibility(access), db: supabaseAdmin as any };
}

const tableError = (message: string) => new Error(isMissingTable(message) ? MISSING_TABLE_MESSAGE : message);

/**
 * «اتصال» on a ticket or a chat. An agent may call only the customer of a ticket of theirs; a supervisor, their department's;
 * a manager, anyone in the organization. The company's WhatsApp line takes one call at a time: while a call is on it, the
 * answer is «busy» and nothing is recorded. Where the calling service is on for the organization, the answer carries a signed
 * ticket the page hands to the service; elsewhere the attempt is only recorded.
 */
export const startCall = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ opportunityId: id.nullable().optional(), contactId: id.nullable().optional() }).parse(d))
  .handler(async ({ data }) => {
    const { access, visibility, db } = await callsAccess();
    const { applyOpportunityScope } = await import("@/platform/rbac/data-scope.server");
    if (!data.opportunityId && !data.contactId) throw new Error("اختر تذكرة أو عميلاً للاتصال به");

    // The ticket the call belongs to, only if the caller may see it.
    let ticket: { id: string; contact_id: string; department_id: string | null } | null = null;
    const tickets = db.from("opp_opportunities").select("id, contact_id, department_id").eq("organization_id", access.organizationId).is("deleted_at", null);
    if (data.opportunityId) {
      const scoped = applyOpportunityScope(tickets.eq("id", data.opportunityId), access);
      const { data: row, error } = scoped ? await scoped.maybeSingle() : { data: null, error: null };
      if (error) throw new Error(error.message);
      if (!row) throw new Error("لا يمكنك الاتصال بعميل هذه التذكرة");
      ticket = row;
    } else if (visibility !== "all") {
      const scoped = applyOpportunityScope(tickets.eq("contact_id", data.contactId).order("opened_at", { ascending: false }).limit(1), access);
      const { data: rows, error } = scoped ? await scoped : { data: [], error: null };
      if (error) throw new Error(error.message);
      if (!rows?.length) throw new Error("لا يمكنك الاتصال بهذا العميل: ليس لديك تذكرة له");
      ticket = rows[0];
    }
    const contactId = ticket?.contact_id ?? data.contactId!;

    const { data: contact } = await db.from("crm_contacts").select("id, display_name, full_name").eq("id", contactId).eq("organization_id", access.organizationId).maybeSingle();
    if (!contact) throw new Error("العميل غير موجود");
    const { data: points, error: pointsError } = await db.from("crm_contact_points").select("identifier, is_primary").eq("organization_id", access.organizationId).eq("contact_id", contactId).eq("channel_type", "whatsapp");
    if (pointsError) throw new Error(pointsError.message);
    const phone = pickPhone(points ?? []);
    if (!phone) throw new Error("لا يوجد رقم واتساب صالح لهذا العميل");

    const { data: active, error: activeError } = await db.from("call_logs").select("id, status, started_at").eq("organization_id", access.organizationId).in("status", ACTIVE_STATUSES);
    if (activeError) throw tableError(activeError.message);
    const { callLineFor, callTicket, mayCall } = await import("./call-line.server");
    const line = callLineFor(access.organizationId);
    if (line && !mayCall(phone, line.numbers)) throw new Error("الاتصال متاح حالياً لأرقام التجربة فقط");
    // Calls whose end never reached us are closed, so the log does not show them «in progress» for ever.
    const lost = ((active ?? []) as any[]).filter((c) => isLostCall(c, Date.now())).map((c) => c.id);
    if (lost.length) await db.from("call_logs").update({ status: "failed", failure_reason: "انقطعت المكالمة ولم تصل نتيجتها", ended_at: new Date().toISOString() }).in("id", lost).in("status", ACTIVE_STATUSES);
    if (lineBusy(active ?? [], Date.now())) return { busy: true as const };

    const now = new Date().toISOString();
    const { data: call, error } = await db
      .from("call_logs")
      .insert({
        organization_id: access.organizationId,
        caller_user_id: access.userId,
        opportunity_id: ticket?.id ?? null,
        contact_id: contactId,
        department_id: ticket?.department_id ?? null,
        phone,
        started_at: now,
        ...(line ? { status: "requested" } : { status: "failed", failure_reason: SERVICE_OFF_REASON, ended_at: now }),
      })
      .select("id, status, failure_reason")
      .single();
    if (error) throw tableError(error.message);
    return {
      busy: false as const,
      call,
      line: line ? { ticket: callTicket({ callId: call.id, phone }, line.secret), url: line.url, name: (contact.display_name || contact.full_name || `+${phone}`) as string } : null,
    };
  });

/** The page could not reach the calling service (no microphone, no connection): the caller's own waiting call is closed. */
export const dropCall = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ callId: id, reason: z.string().trim().max(200) }).parse(d))
  .handler(async ({ data }) => {
    const { access, db } = await callsAccess();
    const { error } = await db
      .from("call_logs")
      .update({ status: "failed", failure_reason: data.reason, ended_at: new Date().toISOString() })
      .eq("id", data.callId).eq("organization_id", access.organizationId).eq("caller_user_id", access.userId).eq("status", "requested");
    if (error) throw tableError(error.message);
    return { ok: true };
  });

/**
 * The call log: an agent sees their own calls, a supervisor their department's (and their own), a manager everyone's.
 * The newest first, at most 300 per request.
 */
export const listCalls = createServerFn({ method: "GET" })
  .inputValidator((d: unknown) =>
    z
      .object({
        from: z.string().trim().max(40).optional(),
        to: z.string().trim().max(40).optional(),
        callerId: id.optional(),
        opportunityId: id.optional(),
        status: z.enum(CALL_STATUSES).optional(),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data }) => {
    const { access, visibility, db } = await callsAccess();
    let q = db.from("call_logs").select("*").eq("organization_id", access.organizationId).order("started_at", { ascending: false }).limit(300);
    if (visibility === "own") q = q.eq("caller_user_id", access.userId);
    else if (visibility === "department") {
      q = access.departmentIds.length
        ? q.or(`department_id.in.(${access.departmentIds.join(",")}),caller_user_id.eq.${access.userId}`)
        : q.eq("caller_user_id", access.userId);
    }
    if (data.callerId && visibility !== "own") q = q.eq("caller_user_id", data.callerId);
    if (data.opportunityId) q = q.eq("opportunity_id", data.opportunityId);
    if (data.status) q = q.eq("status", data.status);
    if (data.from && !Number.isNaN(Date.parse(data.from))) q = q.gte("started_at", new Date(data.from).toISOString());
    if (data.to && !Number.isNaN(Date.parse(data.to))) q = q.lt("started_at", new Date(data.to).toISOString());
    const { data: rows, error } = await q;
    if (error) throw tableError(error.message);

    const list = (rows ?? []) as any[];
    const ids = (key: string) => [...new Set(list.map((r) => r[key]).filter(Boolean))] as string[];
    const [people, contacts] = await Promise.all([
      ids("caller_user_id").length ? db.from("profiles").select("id, full_name").in("id", ids("caller_user_id")) : { data: [] },
      ids("contact_id").length ? db.from("crm_contacts").select("id, display_name, full_name").eq("organization_id", access.organizationId).in("id", ids("contact_id")) : { data: [] },
    ]);
    const person = new Map<string, string>(((people.data ?? []) as any[]).map((p) => [p.id, p.full_name || ""]));
    const contact = new Map<string, string>(((contacts.data ?? []) as any[]).map((c) => [c.id, c.display_name || c.full_name || ""]));
    return {
      visibility,
      calls: list.map((r) => ({ ...r, caller_name: person.get(r.caller_user_id) || null, contact_name: contact.get(r.contact_id) || null })),
    };
  });
