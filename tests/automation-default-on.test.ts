import test from "node:test";
import assert from "node:assert/strict";
import { RECIPES, planDefaultWorkflows, recipeStatus } from "../src/modules/workflow/recipes.ts";

const wf = (id: string, recipe: string, active: boolean) => ({ id, is_active: active, definition: { metadata: { recipe } } });

test("recipe status: none, off, on (on wins over an off copy)", () => {
  assert.equal(recipeStatus("welcome-new-ticket", []).state, "none");
  assert.equal(recipeStatus("welcome-new-ticket", [wf("a", "welcome-new-ticket", false)]).state, "off");
  const both = recipeStatus("welcome-new-ticket", [wf("a", "welcome-new-ticket", false), wf("b", "welcome-new-ticket", true)]);
  assert.deepEqual([both.state, both.workflowId], ["on", "b"]);
});

test("default plan: creates what is missing, switches on one off copy, leaves active ones, skips the test recipe", () => {
  const plan = planDefaultWorkflows(RECIPES, [wf("a", "welcome-new-ticket", true), wf("b", "meeting-reminder-hour", false), wf("c", "meeting-reminder-hour", false)]);
  const ids = plan.create.map((r) => r.id);
  assert.ok(!ids.includes("welcome-new-ticket"));
  assert.ok(!ids.includes("meeting-reminder-hour"));
  assert.ok(!ids.includes("starter-task-on-stage"));
  assert.deepEqual(plan.activate, ["b"]);
  assert.equal(ids.length, RECIPES.length - 3);
});
