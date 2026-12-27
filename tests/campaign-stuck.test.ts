import { test } from "node:test";
import assert from "node:assert/strict";
import { isClosedStage, stuckTickets } from "../src/modules/campaigns/stuck-core.ts";

const NOW = new Date("2026-12-01T12:00:00Z");
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();
const opp = (id: string, contact: string | null, days: number, extra: any = {}) => ({ id, contact_id: contact, stage_entered_at: ago(days), outcome: null, deleted_at: null, ...extra });

test("stuck tickets: open ones with a customer, in the stage at least N days; one row per customer (the longest); longest first", () => {
  const rows = [opp("a", "c1", 10), opp("b", "c2", 2), opp("c", "c3", 5, { outcome: "won" }), opp("d", "c4", 6, { deleted_at: ago(1) }), opp("e", null, 9), opp("f", "c1", 20), opp("g", "c5", 3), { id: "h", contact_id: "c6", stage_entered_at: null, updated_at: ago(8), outcome: null, deleted_at: null }];
  const found = stuckTickets(rows, NOW, 3);
  assert.deepEqual(found.map((s) => [s.contactId, s.days, s.opportunityId]), [["c1", 20, "f"], ["c6", 8, "h"], ["c5", 3, "g"]]);
  assert.equal(stuckTickets(rows, NOW, 0).length, 4, "0 days: every open ticket that has a customer");
});

test("several stages at once: won and lost tickets only count in their own stages, and the stage is kept", () => {
  const rows = [opp("a", "c1", 10, { stage_id: "new" }), opp("b", "c2", 0, { stage_id: "talk" }), opp("c", "c3", 5, { stage_id: "won", outcome: "won" }), opp("d", "c4", 5, { stage_id: "new", outcome: "lost" })];
  assert.deepEqual(stuckTickets(rows, NOW, 0, new Set(["won"])).map((s) => [s.contactId, s.stageId]), [["c1", "new"], ["c3", "won"], ["c2", "talk"]]);
  assert.deepEqual(stuckTickets(rows, NOW, 0).map((s) => s.contactId), ["c1", "c2"]);
  assert.equal(stuckTickets([opp("e", "c5", -0.01)], NOW, 0).length, 1, "a server clock slightly ahead does not hide a new ticket");
});

test("a stage counts as finished by its mark or by its name", () => {
  for (const name of ["ربح", "الربح", "مهمل", "العملاء المهملين", "خسارة", "✅ ربح", "Won"]) assert.equal(isClosedStage({ name }), true, name);
  for (const name of ["جديد", "تم التواصل", "بانتظار الدفع", "عرض مربح", "Wonder", ""]) assert.equal(isClosedStage({ name }), false, name);
  assert.equal(isClosedStage({ name: "تم البيع", is_won: true }), true);
  assert.equal(isClosedStage({ name: "انسحب", is_lost: true }), true);
});
