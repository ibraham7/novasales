import { test } from "node:test";
import assert from "node:assert/strict";
import { advanceAfterFirstContact, nextAfterFirstContact } from "../src/modules/crm/first-contact.server.ts";
import { fakeDb } from "./helpers/fake-db.ts";

const stages = [
  { id: "s1", pipeline_id: "p1", name: "عميل محتمل - ما تواصل", ord: 0, probability: 10, is_won: false, is_lost: false },
  { id: "s2", pipeline_id: "p1", name: "تم التواصل", ord: 1, probability: 25, is_won: false, is_lost: false },
  { id: "s3", pipeline_id: "p1", name: "ربح", ord: 2, probability: 100, is_won: true, is_lost: false },
];

test("only a ticket in the first stage moves, and only to the second", () => {
  assert.equal(nextAfterFirstContact(stages, "s1")?.id, "s2");
  assert.equal(nextAfterFirstContact(stages, "s2"), null);
  assert.equal(nextAfterFirstContact(stages, null), null);
  assert.equal(nextAfterFirstContact([stages[0], stages[2]], "s1"), null);
});

function world(roles: Record<string, string[]>) {
  const db: any = fakeDb({
    crm_opportunity_sessions: [{ organization_id: "o1", session_ref: "chat1", opportunity_id: "t1" }],
    opp_opportunities: [{ id: "t1", organization_id: "o1", pipeline_id: "p1", stage_id: "s1", outcome: null, deleted_at: null }],
    crm_pipeline_stages: stages,
    crm_timeline: [],
  });
  db.rpc = async (_fn: string, args: { _user_id: string; _role: string }) => ({ data: (roles[args._user_id] ?? []).includes(args._role) });
  return db;
}

test("an agent's first message moves the ticket to the second stage", async () => {
  const db = world({ dina: ["sales"] });
  assert.equal(await advanceAfterFirstContact(db, "o1", "chat1", "dina"), 1);
  assert.equal(db.tables.opp_opportunities[0].stage_id, "s2");
  assert.equal(db.tables.crm_timeline.length, 1);
  // A second message changes nothing.
  assert.equal(await advanceAfterFirstContact(db, "o1", "chat1", "dina"), 0);
});

test("a supervisor writing first leaves the ticket where it is", async () => {
  const db = world({ boss: ["sales", "supervisor"] });
  assert.equal(await advanceAfterFirstContact(db, "o1", "chat1", "boss"), 0);
  assert.equal(db.tables.opp_opportunities[0].stage_id, "s1");
});

test("a closed ticket is not moved", async () => {
  const db = world({ dina: ["sales"] });
  db.tables.opp_opportunities[0].outcome = "lost";
  assert.equal(await advanceAfterFirstContact(db, "o1", "chat1", "dina"), 0);
});
