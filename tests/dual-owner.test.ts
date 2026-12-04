import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeDb } from "./helpers/fake-db.ts";
import { findConflicts, scanAgentConflicts } from "../src/modules/assignments/dual-owner-core.ts";

const A = "aaaaaaaa-0000-0000-0000-00000000000a", B = "bbbbbbbb-0000-0000-0000-00000000000b", C = "cccccccc-0000-0000-0000-00000000000c";
const NOW = new Date("2026-12-04T12:00:00Z");
const at = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();

const rows = (over: any = {}) => ({
  sessions: [{ id: "sA", channel_account_id: "accA", peer_identifier: "905321234567@s.whatsapp.net" }, { id: "sB", channel_account_id: "accB", peer_identifier: "905321234567@s.whatsapp.net" }],
  accountOwner: new Map<string, string | null>([["accA", A], ["accB", B], ["accShared", null]]),
  outbound: [{ session_id: "sA", created_at: at(30) }, { session_id: "sA", created_at: at(5) }, { session_id: "sB", created_at: at(2) }],
  contactOfPhone: new Map([["905321234567", "c1"]]),
  ...over,
});

test("two agents who both wrote to the same customer from their own numbers are flagged, in the order they started", () => {
  const [c] = findConflicts(rows());
  assert.deepEqual([c!.contactId, c!.engagements.map((e) => [e.userId, e.outbound])], ["c1", [[A, 2], [B, 1]]]);
});

test("not flagged: one agent only; a second agent who has not answered; the company's shared number; a group chat; a customer we do not know", () => {
  assert.equal(findConflicts(rows({ outbound: [{ session_id: "sA", created_at: at(1) }] })).length, 0);
  assert.equal(findConflicts(rows({ accountOwner: new Map([["accA", A], ["accB", null]]) })).length, 0);
  assert.equal(findConflicts(rows({ sessions: [{ id: "sA", channel_account_id: "accA", peer_identifier: "1203@g.us" }, { id: "sB", channel_account_id: "accB", peer_identifier: "1203@g.us" }] })).length, 0);
  assert.equal(findConflicts(rows({ contactOfPhone: new Map() })).length, 0);
});

test("the same agent with two numbers is one agent; a hidden id (@lid) chat is matched by its digits", () => {
  const same = rows({ accountOwner: new Map([["accA", A], ["accB", A]]) });
  assert.equal(findConflicts(same).length, 0);
  const hidden = rows({ sessions: [{ id: "sA", channel_account_id: "accA", peer_identifier: "761521189694911@lid" }, { id: "sB", channel_account_id: "accB", peer_identifier: "761521189694911@lid" }], contactOfPhone: new Map([["761521189694911", "c9"]]) });
  assert.equal(findConflicts(hidden)[0]?.contactId, "c9");
});

const world = (extra: any = {}) => fakeDb({
  msg_sessions: [{ id: "sA", organization_id: "o1", channel_account_id: "accA", peer_identifier: "905321234567@s.whatsapp.net", last_message_at: at(1) }, { id: "sB", organization_id: "o1", channel_account_id: "accB", peer_identifier: "905321234567@s.whatsapp.net", last_message_at: at(1) }],
  msg_channel_accounts: [{ id: "accA", organization_id: "o1", owner_user_id: A }, { id: "accB", organization_id: "o1", owner_user_id: B }],
  msg_messages: [{ organization_id: "o1", session_id: "sA", direction: "outbound", created_at: at(5), is_internal: false }, { organization_id: "o1", session_id: "sB", direction: "outbound", created_at: at(2), is_internal: false }, { organization_id: "o1", session_id: "sB", direction: "outbound", created_at: at(1), is_internal: true }],
  crm_contact_points: [{ organization_id: "o1", contact_id: "c1", channel_type: "whatsapp", identifier: "905321234567" }],
  opp_opportunities: [{ id: "t1", organization_id: "o1", contact_id: "c1", owner_agent_id: A, outcome: null, deleted_at: null, opened_at: at(100) }],
  crm_agent_conflicts: [],
  ...extra,
}) as any;

test("the scan records the conflict with the ticket and its owner, and tells the managers once", async () => {
  const db = world();
  const told: any[] = [];
  const r = await scanAgentConflicts(db, "o1", { now: NOW, notifyManagers: async (i) => { told.push(i); } });
  assert.deepEqual([r.found, r.created], [1, 1]);
  const row = db.tables.crm_agent_conflicts[0];
  assert.deepEqual([row.contact_id, row.opportunity_id, row.owner_user_id, row.status, [...row.agent_ids].sort()], ["c1", "t1", A, "open", [A, B]]);
  await scanAgentConflicts(db, "o1", { now: NOW, notifyManagers: async (i) => { told.push(i); } });
  assert.equal(told.length, 1, "not told again for the same conflict");
  assert.equal(db.tables.crm_agent_conflicts.length, 1);
});

test("an internal team note does not count as writing to the customer", async () => {
  const db = world({ msg_messages: [{ organization_id: "o1", session_id: "sA", direction: "outbound", created_at: at(5), is_internal: false }, { organization_id: "o1", session_id: "sB", direction: "outbound", created_at: at(1), is_internal: true }] });
  assert.equal((await scanAgentConflicts(db, "o1", { now: NOW })).found, 0);
});

test("dismissed stays dismissed while the agents are the same; reopens when another agent joins; closes by itself when it no longer holds", async () => {
  const db = world();
  await scanAgentConflicts(db, "o1", { now: NOW });
  db.tables.crm_agent_conflicts[0].status = "dismissed";
  await scanAgentConflicts(db, "o1", { now: NOW });
  assert.equal(db.tables.crm_agent_conflicts[0].status, "dismissed");
  db.tables.msg_sessions.push({ id: "sC", organization_id: "o1", channel_account_id: "accC", peer_identifier: "905321234567@s.whatsapp.net", last_message_at: at(1) });
  db.tables.msg_channel_accounts.push({ id: "accC", organization_id: "o1", owner_user_id: C });
  db.tables.msg_messages.push({ organization_id: "o1", session_id: "sC", direction: "outbound", created_at: at(1), is_internal: false });
  const r = await scanAgentConflicts(db, "o1", { now: NOW });
  assert.deepEqual([r.reopened, db.tables.crm_agent_conflicts[0].status], [1, "open"]);
  db.tables.msg_messages = db.tables.msg_messages.filter((m: any) => m.session_id === "sA");
  const done = await scanAgentConflicts(db, "o1", { now: NOW });
  assert.deepEqual([done.autoResolved, db.tables.crm_agent_conflicts[0].status], [1, "resolved"]);
});

test("another organization's chats never mix in", async () => {
  const db = world({ msg_sessions: [{ id: "sA", organization_id: "o1", channel_account_id: "accA", peer_identifier: "905321234567@s.whatsapp.net", last_message_at: at(1) }, { id: "sB", organization_id: "o2", channel_account_id: "accB", peer_identifier: "905321234567@s.whatsapp.net", last_message_at: at(1) }] });
  assert.equal((await scanAgentConflicts(db, "o1", { now: NOW })).found, 0);
});
