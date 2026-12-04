// Server-only: the worker round of the automatic assignment, and what its core needs from the database.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { assignNewTickets, normalizeAutoAssign, type AssignDeps, type AutoAssignSettings } from "./auto-assign-core";

const db = supabaseAdmin as any;

/** Active sales agents of the organization who are available now, limited to the chosen participants when there are any. */
export async function eligibleAgents(database: any, organizationId: string, settings: AutoAssignSettings): Promise<string[]> {
  const { data: members } = await database.from("org_memberships").select("user_id").eq("organization_id", organizationId).eq("is_active", true);
  const active = new Set<string>((members ?? []).map((m: any) => m.user_id));
  let ids: string[];
  if (settings.participantIds.length) {
    ids = settings.participantIds.filter((id) => active.has(id));
  } else {
    const { data: app } = await database.from("user_roles").select("user_id").eq("role", "sales");
    const { data: roles } = await database.from("rbac_roles").select("id").eq("key", "sales");
    const roleIds = (roles ?? []).map((r: any) => r.id);
    const { data: rbac } = roleIds.length ? await database.from("rbac_user_roles").select("user_id").eq("organization_id", organizationId).in("role_id", roleIds) : { data: [] };
    ids = [...new Set<string>([...(app ?? []), ...(rbac ?? [])].map((r: any) => r.user_id as string))].filter((id) => active.has(id));
  }
  if (!ids.length) return [];
  const { data: availability } = await database.from("id_availability").select("user_id,status").in("user_id", ids);
  const away = new Set<string>((availability ?? []).filter((a: any) => a.status && a.status !== "available").map((a: any) => a.user_id));
  return ids.filter((id) => !away.has(id));
}

export async function loadAutoAssign(database: any, organizationId: string): Promise<AutoAssignSettings> {
  const { data, error } = await database.from("crm_auto_assign_settings").select("value").eq("organization_id", organizationId).maybeSingle();
  if (error) throw new Error(error.message);
  return normalizeAutoAssign(data?.value);
}

export const autoAssignDeps = (database: any): AssignDeps => ({
  agents: (org, settings) => eligibleAgents(database, org, settings),
  firstStage: async (org) => (await import("@/modules/marketing/pipeline-add-core")).firstStageId(database, org),
  // The welcome message follows the same safety rules as every automatic message: the sending switch, test mode, the stop list.
  welcomeAllowed: async (org, contactId) => {
    const { loadSendSettings, isOnStopList } = await import("@/modules/workflow/send/send-core");
    const { isTestRecipient } = await import("@/modules/workflow/send/gate");
    const settings = await loadSendSettings(database, org);
    if (!settings.sending_enabled) return false;
    const { data: points } = await database.from("crm_contact_points").select("identifier,is_primary").eq("organization_id", org).eq("contact_id", contactId).eq("channel_type", "whatsapp").order("is_primary", { ascending: false }).limit(1);
    const phone = String(points?.[0]?.identifier ?? "").split("@")[0] ?? "";
    if (!phone || /[a-zA-Z]/.test(phone)) return false;
    if ((settings.test_recipients?.length ?? 0) > 0 && !isTestRecipient(settings.test_recipients, phone)) return false;
    return !(await isOnStopList(database, org, "whatsapp", phone));
  },
  notify: async ({ organizationId, toUserId, opportunityId, contactId }) => {
    const m = await import("@/modules/notifications/events.server");
    await m.notifyAssignment({ organizationId, toUserId, entityId: opportunityId, contactId, url: `/pipeline/${opportunityId}` });
  },
});

/** One round for every organization that switched the automatic assignment on. */
export async function tickAutoAssign(): Promise<{ assigned: number }> {
  const { data, error } = await db.from("crm_auto_assign_settings").select("organization_id,value");
  if (error) {
    if (["42P01", "PGRST205"].includes(error.code)) return { assigned: 0 }; // the SQL is not installed yet
    throw new Error(error.message);
  }
  let assigned = 0;
  for (const row of data ?? []) {
    const settings = normalizeAutoAssign(row.value);
    if (!settings.enabled) continue;
    try {
      assigned += (await assignNewTickets(db, row.organization_id, settings, autoAssignDeps(db))).assigned;
    } catch (e) {
      console.error("[auto-assign] failed", row.organization_id, e instanceof Error ? e.message : e);
    }
  }
  return { assigned };
}
