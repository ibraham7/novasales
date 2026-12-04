import { createServerFn } from "@tanstack/react-start";
import { z } from "@/lib/validation";

const PERMISSIONS = ["crm.leads.assign", "opportunities.assign", "org.manage", "crm.pipelines.manage"];

async function access() {
  const { getWorkspace, supabaseAdmin } = await import("@/platform/workspace/workspace.server");
  const { requireAnyPermission } = await import("@/platform/rbac/rbac.server");
  await requireAnyPermission(PERMISSIONS);
  const { organizationId, userId } = await getWorkspace();
  return { db: supabaseAdmin as any, organizationId, userId };
}

const MISSING = new Set(["42P01", "PGRST205"]);

/** The customers currently handled by more than one agent, with who did what and when. Empty until the SQL is installed. */
export const listAgentConflicts = createServerFn({ method: "GET" }).handler(async () => {
  const { db, organizationId } = await access();
  const { data, error } = await db.from("crm_agent_conflicts").select("*").eq("organization_id", organizationId).eq("status", "open").order("last_seen_at", { ascending: false }).limit(200);
  if (error) {
    if (MISSING.has(error.code)) return { installed: false, conflicts: [] as any[] };
    throw new Error(error.message);
  }
  const rows: any[] = data ?? [];
  const userIds = [...new Set(rows.flatMap((r) => [...(r.agent_ids ?? []), r.owner_user_id].filter(Boolean)))] as string[];
  const contactIds = [...new Set(rows.map((r) => r.contact_id))] as string[];
  const [{ data: people }, { data: contacts }] = await Promise.all([
    userIds.length ? db.from("profiles").select("id,full_name").in("id", userIds) : { data: [] },
    contactIds.length ? db.from("crm_contacts").select("id,display_name,full_name").eq("organization_id", organizationId).in("id", contactIds) : { data: [] },
  ]);
  const name = new Map<string, string>((people ?? []).map((p: any) => [p.id, p.full_name || "بدون اسم"]));
  const contactName = new Map<string, string>((contacts ?? []).map((c: any) => [c.id, c.display_name || c.full_name || "بدون اسم"]));
  return {
    installed: true,
    conflicts: rows.map((r) => ({
      id: r.id as string, contactId: r.contact_id as string, contactName: contactName.get(r.contact_id) ?? "بدون اسم", opportunityId: (r.opportunity_id ?? null) as string | null,
      ownerId: (r.owner_user_id ?? null) as string | null, ownerName: r.owner_user_id ? name.get(r.owner_user_id) ?? null : null, detectedAt: r.detected_at as string,
      agents: ((r.details ?? []) as any[]).map((d) => ({ userId: d.userId as string, name: name.get(d.userId) ?? "بدون اسم", outbound: d.outbound as number, firstAt: d.firstAt as string, lastAt: d.lastAt as string })),
    })),
  };
});

/** The supervisor's decision: keep the customer with one agent (the ticket goes to them), or mark the double handling as intended. */
export const resolveAgentConflict = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid(), action: z.enum(["keep", "dismiss"]), userId: z.string().uuid().optional() }).parse(d))
  .handler(async ({ data }) => {
    const { db, organizationId, userId: actor } = await access();
    const { data: row, error } = await db.from("crm_agent_conflicts").select("id,opportunity_id,agent_ids,status").eq("id", data.id).eq("organization_id", organizationId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) throw new Error("التعارض غير موجود");
    const now = new Date().toISOString();
    if (data.action === "keep") {
      if (!data.userId || !(row.agent_ids ?? []).includes(data.userId)) throw new Error("اختر أحد المندوبين المعنيين");
      if (row.opportunity_id) {
        const { error: ownError } = await db.from("opp_opportunities").update({ owner_agent_id: data.userId }).eq("id", row.opportunity_id).eq("organization_id", organizationId);
        if (ownError) throw new Error(ownError.message);
      }
    }
    const { error: updError } = await db.from("crm_agent_conflicts").update({ status: data.action === "keep" ? "resolved" : "dismissed", resolved_by: actor, resolved_at: now, note: data.action === "keep" ? "أُبقي مع مندوب واحد" : "مقصود" }).eq("id", row.id).eq("organization_id", organizationId);
    if (updError) throw new Error(updError.message);
    return { ok: true };
  });
