/**
 * When an agent writes to a customer, the ticket has been contacted: if it still sits in the first
 * stage of its pipeline («not contacted yet»), it moves on to the next working stage by itself.
 * Only that first step is automatic; every later move stays the agent's call.
 */

type Stage = { id: string; name: string; ord: number | null; probability: number | null; is_won: boolean | null; is_lost: boolean | null };

/** The stage a ticket moves to after the first contact, or null when it should stay where it is. */
export function nextAfterFirstContact(stages: Stage[], currentStageId: string | null): Stage | null {
  if (!currentStageId) return null;
  const open = stages
    .filter((s) => !s.is_won && !s.is_lost)
    .sort((a, b) => (a.ord ?? 0) - (b.ord ?? 0));
  if (open.length < 2 || open[0].id !== currentStageId) return null;
  return open[1];
}

/** Only a sales agent's message counts as the first contact: a supervisor, admin or owner writing first
 * leaves the ticket in the first stage until they hand it to an agent. */
export async function isAgentOnly(db: any, userId: string): Promise<boolean> {
  const [agent, supervisor, admin] = await Promise.all([
    db.rpc("has_role", { _user_id: userId, _role: "sales" }),
    db.rpc("has_role", { _user_id: userId, _role: "supervisor" }),
    db.rpc("has_role", { _user_id: userId, _role: "admin" }),
  ]);
  return Boolean(agent?.data) && !supervisor?.data && !admin?.data;
}

/** Moves every open ticket linked to this chat out of the first stage, when the sender is a sales agent.
 * Returns how many moved. */
export async function advanceAfterFirstContact(
  db: any,
  organizationId: string,
  sessionId: string,
  senderUserId: string | null,
): Promise<number> {
  if (!senderUserId || !(await isAgentOnly(db, senderUserId))) return 0;
  const { data: links, error: linkError } = await db
    .from("crm_opportunity_sessions")
    .select("opportunity_id")
    .eq("organization_id", organizationId)
    .eq("session_ref", sessionId);
  if (linkError) throw new Error(linkError.message);
  const ids = [...new Set<string>((links ?? []).map((l: any) => l.opportunity_id))];
  if (!ids.length) return 0;

  const { data: opps, error: oppError } = await db
    .from("opp_opportunities")
    .select("id,pipeline_id,stage_id,outcome")
    .eq("organization_id", organizationId)
    .in("id", ids)
    .is("deleted_at", null);
  if (oppError) throw new Error(oppError.message);

  let moved = 0;
  const stagesByPipeline = new Map<string, Stage[]>();
  for (const opp of (opps ?? []) as any[]) {
    if (opp.outcome || !opp.pipeline_id || !opp.stage_id) continue;
    let stages = stagesByPipeline.get(opp.pipeline_id);
    if (!stages) {
      const { data, error } = await db
        .from("crm_pipeline_stages")
        .select("id,name,ord,probability,is_won,is_lost")
        .eq("pipeline_id", opp.pipeline_id);
      if (error) throw new Error(error.message);
      stages = (data ?? []) as Stage[];
      stagesByPipeline.set(opp.pipeline_id, stages);
    }
    const next = nextAfterFirstContact(stages, opp.stage_id);
    if (!next) continue;
    // Only if the ticket is still in that first stage (someone may have moved it meanwhile). The database
    // records the «stage changed» event and the time it entered the stage (trigger wf_opportunity_events).
    const { data: updated, error } = await db
      .from("opp_opportunities")
      .update({ stage_id: next.id, probability: next.probability ?? 0, stage: "contacted", first_response_at: new Date().toISOString() })
      .eq("id", opp.id)
      .eq("organization_id", organizationId)
      .eq("stage_id", opp.stage_id)
      .select("id");
    if (error) throw new Error(error.message);
    if (!(updated ?? []).length) continue;
    moved++;
    await db.from("crm_timeline").insert({
      organization_id: organizationId,
      entity_type: "opportunity",
      entity_id: opp.id,
      event_kind: "stage.changed",
      title: `انتقلت تلقائياً إلى «${next.name}» بعد أول رسالة من المندوب`,
      actor_user_id: null,
      ref_type: "opportunity",
      ref_id: opp.id,
      metadata: { stage_id: next.id, stage_name: next.name, source: "first_contact" },
    });
  }
  return moved;
}

/** The same, never failing the send it follows: a send must not fail because the ticket could not move. */
export async function advanceAfterFirstContactSafe(db: any, organizationId: string, sessionId: string, senderUserId: string | null) {
  try {
    await advanceAfterFirstContact(db, organizationId, sessionId, senderUserId);
  } catch (e) {
    console.warn("[first-contact] could not move ticket", sessionId, e instanceof Error ? e.message : e);
  }
}
