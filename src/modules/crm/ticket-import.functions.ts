import { createServerFn } from "@tanstack/react-start";
import { z } from "@/lib/validation";
import { IMPORT_MAX_ROWS } from "./ticket-import-core";

/**
 * Imports numbers + names (read from Excel/CSV in the browser) as tickets in one stage. Owner: the person importing (default),
 * a chosen active member of the organization, or nobody. Sends nothing.
 */
export const importTicketsFromRows = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z.object({
      stageId: z.string().uuid(),
      rows: z.array(z.object({ phone: z.string().trim().min(5).max(30), name: z.string().trim().max(120).nullable().optional() })).min(1).max(IMPORT_MAX_ROWS),
      owner: z.object({ mode: z.enum(["me", "user", "none"]), userId: z.string().uuid().optional() }).default({ mode: "me" }),
    }).parse(d),
  )
  .handler(async ({ data }) => {
    const { getWorkspace, supabaseAdmin } = await import("@/platform/workspace/workspace.server");
    const { requireAnyPermission } = await import("@/platform/rbac/rbac.server");
    const db = supabaseAdmin as any;
    const { organizationId } = await getWorkspace();
    const access = await requireAnyPermission(["crm.opportunities.create", "crm.opportunities.update", "opportunities.manage"]);

    let ownerId: string | null = access.userId;
    if (data.owner.mode === "none") ownerId = null;
    if (data.owner.mode === "user") {
      if (!data.owner.userId) throw new Error("اختر المندوب");
      const { data: member } = await db.from("org_memberships").select("user_id").eq("organization_id", organizationId).eq("user_id", data.owner.userId).eq("is_active", true).maybeSingle();
      if (!member) throw new Error("المندوب غير موجود في المؤسسة");
      ownerId = data.owner.userId;
    }

    const { importTickets } = await import("./ticket-import-core");
    const { createOpportunityInStage } = await import("./pipeline.functions");
    const result = await importTickets(db, organizationId, data.rows.map((r) => ({ phone: r.phone, name: r.name ?? null })), {
      stageId: data.stageId,
      createTicket: (input) => (createOpportunityInStage as any)({ data: input }),
      // The ticket is made owned by the importer; another owner (or nobody) is set right after.
      setOwner: ownerId === access.userId ? undefined : async (id) => {
        const { error } = await db.from("opp_opportunities").update({ owner_agent_id: ownerId }).eq("id", id).eq("organization_id", organizationId);
        if (error) throw new Error(error.message);
      },
    });
    return result;
  });
