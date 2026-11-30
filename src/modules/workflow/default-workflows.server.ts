import { RECIPES, planDefaultWorkflows, recipeDefinition } from "./recipes";

const MISSING = new Set(["42P01", "PGRST205", "42703", "PGRST204"]);

/**
 * Switches the ready-made automations on for an organization, ONCE (recorded in wf_settings.recipes_seeded_at, so a rule the
 * team deletes or switches off later is not brought back). Returns whether anything was done.
 */
export async function seedDefaultWorkflows(db: any, organizationId: string): Promise<boolean> {
  const { data: settings, error } = await db.from("wf_settings").select("recipes_seeded_at").eq("organization_id", organizationId).maybeSingle();
  if (error) {
    if (MISSING.has(error.code)) return false; // the SQL is not installed yet
    throw new Error(error.message);
  }
  if (settings?.recipes_seeded_at) return false;
  const { data: existing, error: listError } = await db.from("wf_workflows").select("id,name,is_active,definition,updated_at").eq("organization_id", organizationId).order("updated_at", { ascending: false });
  if (listError) throw new Error(listError.message);
  const { create, activate } = planDefaultWorkflows(RECIPES, existing ?? []);
  const { validateWorkflowDefinition } = await import("./definition");
  const { validateMessageSteps } = await import("./send/message-config");
  const { validateTriggerConfig } = await import("./trigger-config");
  const rows = [];
  for (const recipe of create) {
    const definition = recipeDefinition(recipe);
    try {
      validateWorkflowDefinition(definition, false);
      if (validateMessageSteps(definition.steps) ?? validateTriggerConfig(recipe.trigger.type, recipe.trigger.config)) continue;
    } catch {
      continue;
    }
    rows.push({ organization_id: organizationId, name: recipe.title, description: recipe.description, is_active: true, trigger_type: recipe.trigger.type, trigger_config: recipe.trigger.config, definition });
  }
  if (rows.length) {
    const { error: insertError } = await db.from("wf_workflows").insert(rows);
    if (insertError) throw new Error(insertError.message);
  }
  if (activate.length) {
    const { error: updateError } = await db.from("wf_workflows").update({ is_active: true }).eq("organization_id", organizationId).in("id", activate);
    if (updateError) throw new Error(updateError.message);
  }
  const { error: markError } = await db.from("wf_settings").upsert({ organization_id: organizationId, recipes_seeded_at: new Date().toISOString() }, { onConflict: "organization_id" });
  if (markError) throw new Error(markError.message);
  return rows.length + activate.length > 0;
}

/** The worker's round: switch the automations on for the next few organizations that have not had it yet. */
export async function seedDefaultWorkflowsForAll(db: any, limit = 20): Promise<number> {
  const { data: orgs, error } = await db.from("organizations").select("id");
  if (error) throw new Error(error.message);
  const { data: done, error: doneError } = await db.from("wf_settings").select("organization_id").not("recipes_seeded_at", "is", null);
  if (doneError) {
    if (MISSING.has(doneError.code)) return 0;
    throw new Error(doneError.message);
  }
  const seeded = new Set((done ?? []).map((r: any) => r.organization_id));
  let n = 0;
  for (const o of orgs ?? []) {
    if (seeded.has(o.id)) continue;
    if (n >= limit) break;
    n++;
    try { await seedDefaultWorkflows(db, o.id); } catch (e) { console.error("[workflow] default automations failed", o.id, e instanceof Error ? e.message : e); }
  }
  return n;
}
