import { test } from "node:test";
import assert from "node:assert/strict";
import { recipeStatus } from "../src/modules/workflow/recipes.ts";

const wf = (id: string, recipe: string, active: boolean) => ({ id, is_active: active, definition: { metadata: { recipe } } });

test("recipe status: none, off, on (on wins over an off copy)", () => {
  assert.equal(recipeStatus("welcome-new-ticket", []).state, "none");
  assert.equal(recipeStatus("welcome-new-ticket", [wf("a", "welcome-new-ticket", false)]).state, "off");
  const both = recipeStatus("welcome-new-ticket", [wf("a", "welcome-new-ticket", false), wf("b", "welcome-new-ticket", true)]);
  assert.deepEqual([both.state, both.workflowId], ["on", "b"]);
});
