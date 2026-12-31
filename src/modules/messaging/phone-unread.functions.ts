import { createServerFn } from "@tanstack/react-start";
import { z } from "@/lib/validation";

/**
 * After «تعليم كغير مقروءة»: the chat turns unread on the phone of that number too. The phone is shared by the team, so only someone who
 * may answer this chat changes it; for anyone else the mark stays on the site. `ok: false` only when WhatsApp was asked and did not do it.
 */
export const markUnreadOnPhone = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ sessionId: z.string().uuid() }).parse(d))
  .handler(async ({ data }): Promise<{ ok: boolean }> => {
    const { getWorkspace, supabaseAdmin } = await import("@/platform/workspace/workspace.server");
    const { getWorkspaceAccess } = await import("@/platform/rbac/rbac.server");
    const { canAccessOpportunityRow, getOpportunityVisibility } = await import("@/platform/rbac/data-scope.server");
    const db = supabaseAdmin as any;
    const { organizationId } = await getWorkspace();
    const access = await getWorkspaceAccess();
    if (!access.isSuperAdmin && !access.permissions.includes("messaging.send")) return { ok: true };

    const { data: sess } = await db.from("msg_sessions").select("id, channel_account_id, peer_identifier").eq("id", data.sessionId).eq("organization_id", organizationId).maybeSingle();
    if (!sess?.channel_account_id || !sess.peer_identifier) return { ok: true };
    const { data: links } = await db.from("crm_opportunity_sessions").select("opportunity_id").eq("organization_id", organizationId).eq("session_ref", sess.id);
    const ids = (links ?? []).map((l: any) => l.opportunity_id).filter(Boolean);
    const { data: opps } = ids.length ? await db.from("opp_opportunities").select("owner_agent_id, department_id").in("id", ids).eq("organization_id", organizationId) : { data: [] };
    const mine = ids.length ? (opps ?? []).some((o: any) => canAccessOpportunityRow(access, o)) : getOpportunityVisibility(access) === "all";
    if (!mine) return { ok: true };

    try {
      const { lastOnWhatsApp } = await import("./phone-unread");
      const last = await lastOnWhatsApp(db, organizationId, sess);
      if (!last) return { ok: true };
      const { opMarkUnread } = await import("@/modules/channels/whatsapp/channel-ops.server");
      await opMarkUnread(sess.channel_account_id, last);
      return { ok: true };
    } catch (e) {
      console.warn("[phone-unread] failed", e instanceof Error ? e.message : e);
      return { ok: false };
    }
  });
