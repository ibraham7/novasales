import { createServerFn } from "@tanstack/react-start";
import { z } from "@/lib/validation";
import { MIN_SPEED_SAMPLES, STATS_DAYS, normalizeAutoAssign } from "./auto-assign-core";

const PERMISSIONS = ["crm.leads.assign", "opportunities.assign", "org.manage", "crm.pipelines.manage"];

async function access() {
  const { getWorkspace, supabaseAdmin } = await import("@/platform/workspace/workspace.server");
  const { requireAnyPermission } = await import("@/platform/rbac/rbac.server");
  await requireAnyPermission(PERMISSIONS);
  const { organizationId, userId } = await getWorkspace();
  return { db: supabaseAdmin as any, organizationId, userId };
}

/** The settings, and for each agent how many tickets the automatic assignment gave them and how fast they reply (last 30 days). */
export const getAutoAssign = createServerFn({ method: "GET" }).handler(async () => {
  const { db, organizationId } = await access();
  const { loadAutoAssign, eligibleAgents } = await import("./auto-assign.server");
  const settings = await loadAutoAssign(db, organizationId);
  const since = new Date(Date.now() - STATS_DAYS * 86_400_000).toISOString();
  const [{ data: members }, { data: log }, { data: owned }] = await Promise.all([
    db.from("org_memberships").select("user_id").eq("organization_id", organizationId).eq("is_active", true),
    db.from("crm_auto_assign_log").select("to_user_id").eq("organization_id", organizationId).gte("created_at", since),
    db.from("opp_opportunities").select("owner_agent_id,opened_at,first_response_at").eq("organization_id", organizationId).gte("opened_at", since).not("first_response_at", "is", null).not("owner_agent_id", "is", null).limit(5000),
  ]);
  const ids = (members ?? []).map((m: any) => m.user_id as string);
  const { data: profiles } = ids.length ? await db.from("profiles").select("id,full_name").in("id", ids) : { data: [] };
  const counts = new Map<string, number>();
  for (const r of log ?? []) counts.set(r.to_user_id, (counts.get(r.to_user_id) ?? 0) + 1);
  const minutes = new Map<string, number[]>();
  for (const o of owned ?? []) {
    const m = (Date.parse(o.first_response_at) - Date.parse(o.opened_at)) / 60_000;
    if (Number.isFinite(m) && m >= 0) minutes.set(o.owner_agent_id, [...(minutes.get(o.owner_agent_id) ?? []), m]);
  }
  const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const i = Math.floor(s.length / 2); return s.length % 2 ? s[i]! : (s[i - 1]! + s[i]!) / 2; };
  const eligible = new Set(await eligibleAgents(db, organizationId, { ...settings, participantIds: [] }));
  return {
    settings,
    minSamples: MIN_SPEED_SAMPLES,
    agents: (profiles ?? []).map((p: any) => ({ id: p.id as string, name: (p.full_name as string) || "بدون اسم", assigned: counts.get(p.id) ?? 0, replySamples: minutes.get(p.id)?.length ?? 0, replyMedianMinutes: minutes.get(p.id)?.length ? Math.round(median(minutes.get(p.id)!)) : null, isSales: eligible.has(p.id) })),
  };
});

export const saveAutoAssign = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z.object({
      enabled: z.boolean(),
      mode: z.enum(["equal", "speed"]),
      fastShare: z.number().int().min(40).max(90),
      participantIds: z.array(z.string().uuid()).max(100),
      sendMessage: z.boolean(),
      message: z.string().trim().min(1).max(900),
      gapMinutes: z.number().int().min(1).max(240),
      windowStart: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
      windowEnd: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
      dailyLimit: z.number().int().min(1).max(500),
    }).parse(d),
  )
  .handler(async ({ data }) => {
    const { db, organizationId, userId } = await access();
    const { scheduleProblem } = await import("@/modules/campaigns/send-schedule");
    const problem = scheduleProblem({ dailyLimit: data.dailyLimit, windowStart: data.windowStart, windowEnd: data.windowEnd, timezone: "Europe/Istanbul", ramp: null });
    if (problem) throw new Error(problem);
    const { loadAutoAssign } = await import("./auto-assign.server");
    const before = await loadAutoAssign(db, organizationId);
    // Switching it on starts from now: tickets that already wait are never taken in bulk; the old backlog stays as it is.
    const enabledAt = data.enabled ? (before.enabled && before.enabledAt ? before.enabledAt : new Date().toISOString()) : null;
    const value = normalizeAutoAssign({ ...data, enabledAt });
    const { error } = await db.from("crm_auto_assign_settings").upsert({ organization_id: organizationId, value, updated_by: userId, updated_at: new Date().toISOString() }, { onConflict: "organization_id" });
    if (error) throw new Error(error.message);
    return { ok: true, settings: value };
  });
