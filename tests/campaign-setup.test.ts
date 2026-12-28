import { test } from "node:test";
import assert from "node:assert/strict";
import { choiceOf, refreshedContacts, restName, restOf } from "../src/modules/campaigns/setup-core.ts";

test("the name of a «remaining» campaign counts up and never repeats the word", () => {
  assert.equal(restName("عرض", []), "عرض (المتبقي)");
  assert.equal(restName("عرض", ["عرض (المتبقي)"]), "عرض (المتبقي 2)");
  assert.equal(restName("عرض (المتبقي 2)", ["عرض (المتبقي)", "عرض (المتبقي 2)"]), "عرض (المتبقي 3)");
  assert.ok(restName("ع".repeat(200), []).length <= 200);
});

test("a «remaining» campaign leaves out the start of the chain and what the source left out, and never grows", () => {
  assert.deepEqual(restOf({ id: "a", name: "A" }), { root: "a", excludeIds: ["a"] });
  assert.deepEqual(restOf({ id: "b", name: "B", audience_filter: { exclude_campaign_ids: ["a", "x"], setup: { root: "a" } } }), { root: "a", excludeIds: ["a", "x"] });
});

test("at launch the stages are read again, but a list trimmed by hand never grows", () => {
  assert.deepEqual(refreshedContacts(["1", "2"], ["2", "3"], []), ["2", "3"]);
  assert.deepEqual(refreshedContacts(["1", "2"], ["2", "3", "9"], ["9"]), ["2"]);
});

test("a draft fills the form as it was; one from before the setup keeps its people", () => {
  const c = choiceOf({ contact_ids: ["1"], exclude_campaign_ids: ["x"], setup: { mode: "pipeline", stage_ids: ["s"], min_days: 3, unticked: ["2"] } });
  assert.deepEqual(c, { mode: "pipeline", contactIds: ["1"], lifecycle: "lead", stages: { stageIds: ["s"], minDays: 3, unticked: ["2"] }, excludeIds: ["x"] });
  assert.equal(choiceOf({ contact_ids: ["1"] }).mode, "contacts");
  assert.equal(choiceOf({ lifecycle_stage: "customer" }).lifecycle, "customer");
});
