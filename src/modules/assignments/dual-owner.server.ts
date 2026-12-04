// Server-only: the periodic scan for customers handled by two agents, and the supervisor notification.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { scanAgentConflicts, type ScanDeps } from "./dual-owner-core";

const db = supabaseAdmin as any;
const SCAN_EVERY_MS = 5 * 60_000;
let lastScan = 0;

export const conflictDeps = (database: any): ScanDeps => ({
  notifyManagers: async ({ organizationId, contactId, opportunityId, agentIds }) => {
    const { notifyUsers, resolveManagerIds } = await import("@/modules/notifications/notify.server");
    const [{ data: contact }, { data: people }, managers] = await Promise.all([
      database.from("crm_contacts").select("display_name,full_name").eq("id", contactId).eq("organization_id", organizationId).maybeSingle(),
      database.from("profiles").select("id,full_name").in("id", agentIds),
      resolveManagerIds(organizationId),
    ]);
    if (!managers.length) return;
    const names = (people ?? []).map((p: any) => p.full_name).filter(Boolean).join(" و");
    await notifyUsers({
      organizationId, type: "assignment", userIds: managers,
      title: "عميل عند أكثر من مندوب",
      body: `${contact?.display_name || contact?.full_name || "عميل"}: يتواصل معه ${names || "أكثر من مندوب"}`.slice(0, 200),
      url: opportunityId ? `/pipeline/${opportunityId}` : "/pipeline",
      tag: `conflict:${contactId}`,
      dedupeKey: `conflict:${contactId}:${agentIds.slice().sort().join(",")}`,
    });
  },
});

/** At most once every 5 minutes, every organization that has agents' numbers connected. */
export async function tickAgentConflicts(force = false): Promise<{ created: number }> {
  if (!force && Date.now() - lastScan < SCAN_EVERY_MS) return { created: 0 };
  lastScan = Date.now();
  const { data, error } = await db.from("msg_channel_accounts").select("organization_id").not("owner_user_id", "is", null).eq("status", "connected");
  if (error) throw new Error(error.message);
  let created = 0;
  for (const orgId of [...new Set<string>((data ?? []).map((r: any) => r.organization_id))]) {
    try {
      const r = await scanAgentConflicts(db, orgId, conflictDeps(db));
      created += r.created + r.reopened;
    } catch (e) {
      console.error("[conflicts] scan failed", orgId, e instanceof Error ? e.message : e);
    }
  }
  return { created };
}
