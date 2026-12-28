import { createServerFn } from "@tanstack/react-start";
import { z } from "@/lib/validation";
import { canOrderStages, stageOrderProblem } from "./stage-order";

async function managementContext() {
  const { requireAnyPermission } = await import("@/platform/rbac/rbac.server");
  const access = await requireAnyPermission(["crm.pipelines.manage", "org.manage"]);
  const { supabaseAdmin } = await import("@/platform/workspace/workspace.server");
  return { ...access, db: supabaseAdmin as any };
}
async function assertPipeline(db: any, organizationId: string, pipelineId: string) {
  const { data, error } = await db
    .from("crm_pipelines")
    .select("id,is_default")
    .eq("id", pipelineId)
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("القمع غير موجود ضمن مؤسستك");
  return data;
}
async function assertStage(db: any, organizationId: string, stageId: string) {
  const { data, error } = await db
    .from("crm_pipeline_stages")
    .select("id,pipeline_id")
    .eq("id", stageId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("المرحلة غير موجودة");
  await assertPipeline(db, organizationId, data.pipeline_id);
  return data;
}
export const listPipelines = createServerFn({ method: "GET" }).handler(async () => {
  const { getWorkspace, supabaseAdmin } = await import("@/platform/workspace/workspace.server");
  const db = supabaseAdmin as any;
  const { organizationId } = await getWorkspace();
  // Pipelines with their stages, and the stage quality scores, in one parallel round.
  const [{ data: pipes, error }, { data: scored }] = await Promise.all([
    db
      .from("crm_pipelines")
      .select("*, crm_pipeline_stages(*)")
      .eq("organization_id", organizationId)
      .order("is_default", { ascending: false })
      .order("created_at", { ascending: true }),
    // Quality scores are optional decoration; the board must still load without them.
    db
      .from("crm_conversion_stage_rules")
      .select("stage_id,quality_level")
      .eq("organization_id", organizationId)
      .not("quality_level", "is", null),
  ]);
  if (error) throw new Error(error.message);
  const qualityByStage = new Map<string, string>(
    (scored ?? []).map((r: any) => [r.stage_id, r.quality_level]),
  );
  return (pipes ?? []).map(({ crm_pipeline_stages: stages, ...p }: any) => ({
    ...p,
    stages: [...(stages ?? [])]
      .sort((a: any, b: any) => (a.ord ?? 0) - (b.ord ?? 0))
      .map((stage: any) => ({ ...stage, quality_level: qualityByStage.get(stage.id) ?? null })),
  }));
});

export const getDefaultPipeline = createServerFn({ method: "GET" }).handler(async () => {
  const { getWorkspace, supabaseAdmin } = await import("@/platform/workspace/workspace.server");
  const db = supabaseAdmin as any;
  const { organizationId } = await getWorkspace();
  const { data: p } = await db
    .from("crm_pipelines")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("is_default", true)
    .maybeSingle();
  if (!p) return null;
  const { data: stages } = await db
    .from("crm_pipeline_stages")
    .select("*")
    .eq("pipeline_id", p.id)
    .order("ord", { ascending: true });
  return { ...p, stages: stages ?? [] };
});

export const createPipeline = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        name: z.string().trim().min(1).max(100),
        description: z.string().max(500).optional(),
        isDefault: z.boolean().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const { db, organizationId, userId } = await managementContext();
    if (data.isDefault) {
      await db
        .from("crm_pipelines")
        .update({ is_default: false })
        .eq("organization_id", organizationId);
    }
    const { data: row, error } = await db
      .from("crm_pipelines")
      .insert({
        organization_id: organizationId,
        name: data.name,
        description: data.description,
        is_default: !!data.isDefault,
        created_by: userId,
      })
      .select()
      .single();
    if (error) throw new Error(error.message);
    return row;
  });

export const updatePipeline = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        pipelineId: z.string().uuid(),
        name: z.string().trim().min(1).max(100).optional(),
        description: z.string().max(500).nullable().optional(),
        isDefault: z.boolean().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const { db, organizationId } = await managementContext();
    await assertPipeline(db, organizationId, data.pipelineId);
    if (data.isDefault) {
      await db
        .from("crm_pipelines")
        .update({ is_default: false })
        .eq("organization_id", organizationId);
    }
    const patch: Record<string, unknown> = {};
    if (data.name !== undefined) patch.name = data.name;
    if (data.description !== undefined) patch.description = data.description;
    if (data.isDefault !== undefined) patch.is_default = data.isDefault;
    const { error } = await db
      .from("crm_pipelines")
      .update(patch)
      .eq("id", data.pipelineId)
      .eq("organization_id", organizationId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const deletePipeline = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ pipelineId: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const { db, organizationId } = await managementContext();
    await assertPipeline(db, organizationId, data.pipelineId);
    const { data: p } = await db
      .from("crm_pipelines")
      .select("is_default")
      .eq("id", data.pipelineId)
      .maybeSingle();
    if (p?.is_default) throw new Error("لا يمكن حذف القمع الافتراضي");
    const { error } = await db
      .from("crm_pipelines")
      .delete()
      .eq("id", data.pipelineId)
      .eq("organization_id", organizationId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const upsertStage = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid().optional(),
        pipelineId: z.string().uuid(),
        name: z.string().trim().min(1).max(100),
        color: z
          .string()
          .regex(/^#[0-9a-fA-F]{6}$/)
          .default("#94a3b8"),
        probability: z.number().int().min(0).max(100).default(0),
        isWon: z.boolean().default(false),
        isLost: z.boolean().default(false),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    if (data.isWon && data.isLost) throw new Error("لا يمكن أن تكون المرحلة نجاحًا وخسارة معًا");
    const { db, organizationId } = await managementContext();
    await assertPipeline(db, organizationId, data.pipelineId);
    const row = {
      pipeline_id: data.pipelineId,
      name: data.name,
      color: data.color,
      probability: data.probability,
      is_won: data.isWon,
      is_lost: data.isLost,
    };
    // A stage's place changes only through reorderStages, so saving its name or color never puts it back where it was.
    if (data.id) {
      // The pipeline is already checked against the organization, so filtering the update by that
      // pipeline keeps a stage from moving to another pipeline without a separate lookup first
      // (each lookup is a database round trip, ~0.35 s from production).
      const { data: updated, error } = await db
        .from("crm_pipeline_stages")
        .update(row)
        .eq("id", data.id)
        .eq("pipeline_id", data.pipelineId)
        .select("id");
      if (error) throw new Error(error.message);
      if (!updated?.length) throw new Error("المرحلة غير موجودة ضمن هذا القمع");
      return { ok: true, id: data.id };
    }
    const { data: others, error: othersError } = await db
      .from("crm_pipeline_stages")
      .select("ord")
      .eq("pipeline_id", data.pipelineId);
    if (othersError) throw new Error(othersError.message);
    const last = Math.max(0, ...(others ?? []).map((s: any) => Number(s.ord ?? 0)));
    const { data: inserted, error } = await db
      .from("crm_pipeline_stages")
      .insert({ ...row, ord: last + 1 })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    return { ok: true, id: inserted.id };
  });

export const deleteStage = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ stageId: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const { db, organizationId } = await managementContext();
    await assertStage(db, organizationId, data.stageId);
    const { count, error: countError } = await db
      .from("opp_opportunities")
      .select("*", { count: "exact", head: true })
      .eq("stage_id", data.stageId);
    if (countError) throw new Error(countError.message);
    if ((count ?? 0) > 0) throw new Error("لا يمكن حذف مرحلة تحتوي على فرص");
    const { error } = await db.from("crm_pipeline_stages").delete().eq("id", data.stageId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Saves the stages in this order (every stage of the pipeline, first to last). Super admin, owner and general supervisor only. */
export const reorderStages = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z.object({ pipelineId: z.string().uuid(), orderedIds: z.array(z.string().uuid()).min(1).max(200) }).parse(d),
  )
  .handler(async ({ data }) => {
    const { getWorkspaceAccess } = await import("@/platform/rbac/rbac.server");
    const { supabaseAdmin } = await import("@/platform/workspace/workspace.server");
    const db = supabaseAdmin as any;
    const access = await getWorkspaceAccess();
    if (!canOrderStages(access)) throw new Error("ترتيب المراحل لمالك المؤسسة والمشرف العام والسوبر أدمن فقط");
    await assertPipeline(db, access.organizationId, data.pipelineId);
    const { data: rows, error } = await db
      .from("crm_pipeline_stages")
      .select("id,name,ord,is_won,is_lost")
      .eq("pipeline_id", data.pipelineId)
      .order("ord", { ascending: true });
    if (error) throw new Error(error.message);
    const before = (rows ?? []) as any[];
    const byId = new Map(before.map((s) => [s.id, s]));
    const after = [...new Set(data.orderedIds)].map((id) => byId.get(id)).filter(Boolean);
    // Someone added or deleted a stage meanwhile: saving would leave a stage without a place.
    if (after.length !== before.length || data.orderedIds.length !== before.length)
      throw new Error("تغيّرت المراحل قبل الحفظ، جرّب مرة ثانية");
    const problem = stageOrderProblem(before, after);
    if (problem) throw new Error(problem);
    const results = await Promise.all(
      after
        .map((stage, i) => ({ stage, ord: i + 1 }))
        .filter(({ stage, ord }) => stage.ord !== ord)
        .map(({ stage, ord }) =>
          db.from("crm_pipeline_stages").update({ ord }).eq("id", stage.id).eq("pipeline_id", data.pipelineId),
        ),
    );
    for (const result of results) if (result.error) throw new Error(result.error.message);
    return { ok: true };
  });

export const moveOpportunityToStage = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z.object({ opportunityId: z.string().uuid(), stageId: z.string().uuid() }).parse(d),
  )
  .handler(async ({ data }) => {
    const { getWorkspace, supabaseAdmin } = await import("@/platform/workspace/workspace.server");
    const db = supabaseAdmin as any;
    const { requireAnyPermission } = await import("@/platform/rbac/rbac.server");
    const { canAccessOpportunityRow, applyOpportunityScope } =
      await import("@/platform/rbac/data-scope.server");
    const access = await requireAnyPermission([
      "crm.opportunities.update",
      "opportunities.manage",
      "org.manage",
    ]);
    const { organizationId, userId } = access;
    // The opportunity and the stage (checked against the organization through its pipeline) are
    // independent lookups, so they share one round trip (~0.35 s each from production).
    const [{ data: current, error: currentError }, { data: stage, error: stageError }] =
      await Promise.all([
        db
          .from("opp_opportunities")
          .select("id,owner_agent_id,department_id")
          .eq("id", data.opportunityId)
          .eq("organization_id", organizationId)
          .is("deleted_at", null)
          .maybeSingle(),
        db
          .from("crm_pipeline_stages")
          .select("id, name, probability, is_won, is_lost, pipeline_id, crm_pipelines!inner(organization_id)")
          .eq("id", data.stageId)
          .eq("crm_pipelines.organization_id", organizationId)
          .maybeSingle(),
      ]);
    if (currentError) throw new Error(currentError.message);
    if (!current || !canAccessOpportunityRow(access, current))
      throw new Error("الفرصة غير موجودة أو غير مسموح بتعديلها");
    if (stageError) throw new Error(stageError.message);
    if (!stage) throw new Error("المرحلة غير موجودة");
    const patch: Record<string, unknown> = {
      stage_id: stage.id,
      pipeline_id: stage.pipeline_id,
      probability: stage.probability,
    };
    if (stage.is_won) {
      patch.outcome = "won";
      patch.closed_at = new Date().toISOString();
      patch.stage = "won";
    } else if (stage.is_lost) {
      patch.outcome = "lost";
      patch.closed_at = new Date().toISOString();
      patch.stage = "lost";
    } else {
      patch.outcome = null;
      patch.closed_at = null;
    }
    const runUpdate = (values: Record<string, unknown>) => {
      const query = applyOpportunityScope(
        db
          .from("opp_opportunities")
          .update(values)
          .eq("id", data.opportunityId)
          .eq("organization_id", organizationId)
          .is("deleted_at", null),
        access,
      );
      if (!query) throw new Error("غير مسموح بتعديل الفرصة");
      return query.select("id, contact_id, lead_id").single();
    };
    // When the ticket entered this stage: the board can show the latest moves first. A database without that column just skips it.
    let { data: opp, error } = await runUpdate({ ...patch, stage_entered_at: new Date().toISOString() });
    if (error && /stage_entered_at/i.test(error.message)) ({ data: opp, error } = await runUpdate(patch));
    if (error) throw new Error(error.message);

    // Emit the timeline and domain events together; neither depends on the other.
    await Promise.all([
      db.from("crm_timeline").insert({
        organization_id: organizationId,
        entity_type: "opportunity",
        entity_id: opp.id,
        event_kind: "stage.changed",
        title: `تم النقل إلى المرحلة: ${stage.name}`,
        actor_user_id: userId,
        ref_type: "opportunity",
        ref_id: opp.id,
        metadata: { stage_id: stage.id, stage_name: stage.name },
      }),
      // The «stage changed» event itself is recorded by the database (trigger wf_opportunity_events), with the previous
      // and new stage, the customer and the owner. Recording it here too would run every automation twice.
    ]);
    return { ok: true };
  });
