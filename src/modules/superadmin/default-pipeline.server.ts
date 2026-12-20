/** The stages a brand-new organization starts with, so its pipeline page is usable at once. */
export const DEFAULT_STAGES = [
  { name: "جديد", color: "#64748b", probability: 10 },
  { name: "تم التواصل", color: "#3b82f6", probability: 25 },
  { name: "عرض سعر", color: "#8b5cf6", probability: 50 },
  { name: "تفاوض", color: "#f59e0b", probability: 75 },
  { name: "ربح", color: "#22c55e", probability: 100, is_won: true },
  { name: "خسارة", color: "#ef4444", probability: 0, is_lost: true },
] as const;

/** Gives an organization a default pipeline with the standard stages, unless it has one already. */
export async function ensureDefaultPipeline(db: any, organizationId: string): Promise<boolean> {
  const { data: existing, error: e0 } = await db
    .from("crm_pipelines")
    .select("id")
    .eq("organization_id", organizationId)
    .limit(1);
  if (e0) throw new Error(e0.message);
  if ((existing ?? []).length > 0) return false;

  const { data: pipe, error } = await db
    .from("crm_pipelines")
    .insert({ organization_id: organizationId, name: "المبيعات", is_default: true })
    .select("id")
    .single();
  if (error) throw new Error(error.message);

  const { error: e2 } = await db.from("crm_pipeline_stages").insert(
    DEFAULT_STAGES.map((s, i) => ({
      pipeline_id: pipe.id,
      name: s.name,
      color: s.color,
      probability: s.probability,
      ord: i,
      is_won: "is_won" in s ? s.is_won : false,
      is_lost: "is_lost" in s ? s.is_lost : false,
    })),
  );
  if (e2) throw new Error(e2.message);
  return true;
}
