import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeDb } from "./helpers/fake-db.ts";
import { afterRound, missingMessages, readCatchUp } from "../src/modules/channels/whatsapp/catch-up.ts";
import { findCandidates } from "../src/modules/workflow/time-triggers.ts";
import { assignNewTickets } from "../src/modules/assignments/auto-assign-core.ts";
import { saveMissedMessage } from "../src/modules/channels/whatsapp/channel-events.server.ts";

const PEER = "900000000009@s.whatsapp.net";
const msg = (externalId: string, at: string, o: any = {}): any => ({ externalId, occurredAt: at, fromMe: false, peer: PEER, identifier: "900000000009", text: externalId, ...o });
const T = (h: number, m = 0) => `2027-01-01T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00.000Z`;

test("only messages we do not have, oldest first, and which of them nobody answered", async () => {
  const db = fakeDb({ msg_messages: [{ organization_id: "o1", external_id: "have" }, { organization_id: "o2", external_id: "b" }] });
  const got = await missingMessages(db, "o1", [
    msg("c", T(5)), msg("have", T(1)), msg("b", T(2)), msg("b", T(2)),
    msg("mine", T(3), { fromMe: true }), msg("other", T(1), { peer: "900000000008@s.whatsapp.net" }), msg("", T(1), { externalId: undefined }),
    msg("justnow", T(5, 59)),
  ], new Date(T(6)));
  assert.deepEqual(got.map((g) => [g.message.externalId, g.waiting]), [["other", true], ["b", false], ["mine", false], ["c", true]]);
});

test("two rounds, then it stops; a failed round is tried again, but not for ever", () => {
  const now = new Date(T(10));
  const plan = { from: T(1), to: T(9), due: T(9), rounds: 0 };
  assert.equal(readCatchUp({}, now), null);
  assert.equal(readCatchUp({ catch_up: { ...plan, due: T(11) } }, now), null, "not due yet");
  const first = readCatchUp({ catch_up: plan }, now)!;
  const second = afterRound(first, { failed: false, more: false }, now)!;
  assert.deepEqual([second.rounds, second.due], [1, T(10, 15)]);
  assert.equal(afterRound({ ...first, to: T(10, 30) }, { failed: false, more: false }, now)!.due, T(10, 33), "the last look comes after the whole stretch has settled");
  assert.equal(afterRound(second, { failed: false, more: false }, now), null);
  assert.equal(afterRound(first, { failed: false, more: true }, now)!.rounds, 0, "the rest comes in the next minute");
  let c: any = first;
  let tries = 0;
  while (c && tries < 50) (c = afterRound(c, { failed: true, more: false }, now)), tries++;
  assert.equal(tries, 10);
});

const world = (extra: any = {}) => {
  const db = fakeDb({
    crm_contacts: [{ id: "c1", organization_id: "o1" }],
    crm_contact_points: [{ organization_id: "o1", contact_id: "c1", channel_type: "whatsapp", identifier: "900000000009" }],
    msg_sessions: [], msg_messages: [], domain_events: [], opp_opportunities: [], crm_opportunity_sessions: [],
    crm_pipelines: [{ id: "p1", organization_id: "o1", is_default: true }],
    crm_pipeline_stages: [{ id: "s1", pipeline_id: "p1", ord: 1, probability: 10 }, { id: "s2", pipeline_id: "p1", ord: 2, probability: 20 }],
    user_roles: [{ user_id: "agent", role: "sales" }], rbac_user_roles: [], msg_channel_account_departments: [],
    ...extra,
  }) as any;
  db.rpc = async () => ({ data: null, error: { message: "no such function" } });
  return db;
};
const ctx = (): any => ({ orgId: "o1", accountId: "acc1", ownerUserId: "agent", externalRef: "r", providerId: "evolution" });

test("a missed message enters a new chat under its own time, and starts no automation", async () => {
  const db = world();
  await saveMissedMessage(db, ctx(), msg("m1", T(5)), true);
  const [s] = db.tables.msg_sessions;
  assert.deepEqual([s.channel_account_id, s.last_message_at, s.unread_count], ["acc1", T(5), 1]);
  assert.deepEqual(db.tables.msg_messages.map((m: any) => [m.external_id, m.created_at, m.direction]), [["m1", T(5), "inbound"]]);
  assert.equal(db.tables.opp_opportunities.length, 1, "the customer still gets a ticket");
  assert.equal(db.tables.crm_opportunity_sessions.length, 1);
  assert.deepEqual(db.tables.domain_events, []);
});

const existing = (answeredAt: string | null) => world({
  msg_sessions: [{ id: "s", organization_id: "o1", channel_account_id: "acc1", external_thread_id: PEER, peer_identifier: PEER, last_message_at: T(12), last_message_preview: "newest", unread_count: 0 }],
  msg_messages: answeredAt ? [{ id: "x", organization_id: "o1", session_id: "s", external_id: "x", direction: "outbound", created_at: answeredAt }] : [],
  opp_opportunities: [{ id: "t", organization_id: "o1", contact_id: "c1", stage_id: "s1", owner_agent_id: null, outcome: null, deleted_at: null }],
  crm_opportunity_sessions: [{ id: "l", organization_id: "o1", opportunity_id: "t", session_ref: "s" }],
});

test("in a chat with newer messages it does not move the chat, its ticket's stage or its owner", async () => {
  const db = existing(null);
  await saveMissedMessage(db, ctx(), msg("m1", T(5)), true);
  const [s] = db.tables.msg_sessions;
  assert.deepEqual([s.last_message_at, s.last_message_preview, s.unread_count], [T(12), "newest", 1]);
  assert.deepEqual([db.tables.opp_opportunities[0].stage_id, db.tables.opp_opportunities[0].owner_agent_id], ["s1", null]);
  assert.deepEqual(db.tables.domain_events, []);
});

test("a message someone has answered since is not shown as unread", async () => {
  const db = existing(T(11));
  await saveMissedMessage(db, ctx(), msg("m1", T(5)), true);
  assert.equal(db.tables.msg_sessions[0].unread_count, 0);
  assert.equal(db.tables.msg_messages.length, 2);
});

test("the «customer did not answer» automation does not start because of a message saved late, and works again after a new one", async () => {
  const now = new Date(T(10));
  const config = { event: "time.no_reply", after_minutes: 180 };
  const db = existing(null);
  db.tables.msg_sessions[0].last_message_at = T(1);
  await saveMissedMessage(db, ctx(), msg("mine", T(5), { fromMe: true }), false);
  assert.equal(db.tables.msg_sessions[0].last_message_at, T(5));
  // The stand-in keeps the order rows were added in; here the saved message is the only one.
  assert.deepEqual(await findCandidates(db, "o1", "time.no_reply", config, now), []);
  db.tables.msg_messages = [{ id: "n", organization_id: "o1", session_id: "s", direction: "outbound", created_at: T(6), media_meta: {} }];
  db.tables.msg_sessions[0].last_message_at = T(6);
  assert.equal((await findCandidates(db, "o1", "time.no_reply", config, now)).length, 1);
  // While the missed messages are still being read, the answer may be among them.
  db.tables.msg_channel_accounts = [{ id: "acc1", organization_id: "o1", "meta->catch_up": {} }];
  assert.deepEqual(await findCandidates(db, "o1", "time.no_reply", config, now), []);
});

test("a ticket with two chats: the answer saved late in one chat counts for our message in the other", async () => {
  const db = existing(null);
  db.tables.msg_sessions = ["a", "b"].map((id, i) => ({ id, organization_id: "o1", channel_account_id: "acc1", last_message_at: T(6 - i) }));
  db.tables.crm_opportunity_sessions = ["a", "b"].map((id) => ({ id: `l${id}`, organization_id: "o1", opportunity_id: "t", session_ref: id }));
  const ours = { id: "1", organization_id: "o1", session_id: "b", direction: "outbound", created_at: T(5), media_meta: {} };
  const config = { event: "time.no_reply", after_minutes: 180 };
  for (const direction of ["inbound", "outbound"]) {
    db.tables.msg_messages = [ours, { id: "2", organization_id: "o1", session_id: "a", direction, created_at: T(6), media_meta: { caught_up: true } }];
    assert.deepEqual(await findCandidates(db, "o1", "time.no_reply", config, new Date(T(10))), []);
  }
  db.tables.msg_messages = [ours];
  // The other chat is on a number whose missed messages are still being read.
  db.tables.msg_sessions[0].channel_account_id = "acc2";
  db.tables.msg_channel_accounts = [{ id: "acc2", organization_id: "o1", "meta->catch_up": {} }];
  assert.deepEqual(await findCandidates(db, "o1", "time.no_reply", config, new Date(T(10))), []);
  db.tables.msg_channel_accounts = [];
  assert.equal((await findCandidates(db, "o1", "time.no_reply", config, new Date(T(10)))).length, 1);
});

test("an old message does not bring back a ticket that was moved to the trash after it", async () => {
  for (const [deletedAt, back] of [[T(7), false], [T(3), true]] as const) {
    const db = existing(null);
    db.tables.opp_opportunities[0].deleted_at = deletedAt;
    await saveMissedMessage(db, ctx(), msg("m1", T(5)), true);
    assert.equal(db.tables.opp_opportunities[0].deleted_at === null, back);
  }
});

test("automatic distribution gives such a ticket to an agent without an event or a welcome message", async () => {
  for (const late of [true, false]) {
    const db = fakeDb({
      opp_opportunities: [{ id: "t", organization_id: "o1", contact_id: "c1", stage_id: "s1", owner_agent_id: null, outcome: null, deleted_at: null, opened_at: T(9) }],
      crm_opportunity_sessions: [{ organization_id: "o1", opportunity_id: "t", session_ref: "s" }],
      msg_messages: [{ id: "m", organization_id: "o1", session_id: "s", "media_meta->>caught_up": late ? "true" : null }],
      crm_auto_assign_log: [],
      // What the database trigger writes by itself when the owner changes.
      domain_events: [{ id: "e", organization_id: "o1", aggregate_type: "opportunity", aggregate_id: "t", event_type: "crm.opportunity.assigned", workflow_status: "pending", created_at: new Date().toISOString() }],
    }) as any;
    let asked = 0;
    const settings: any = { enabled: true, enabledAt: T(0), mode: "fair", sendMessage: true, message: "x" };
    const deps: any = { now: new Date(T(10)), firstStage: async () => "s1", agents: async () => ["agent"], welcomeAllowed: async () => (asked++, false) };
    assert.equal((await assignNewTickets(db, "o1", settings, deps)).assigned, 1);
    assert.equal(db.tables.opp_opportunities[0].owner_agent_id, "agent");
    assert.deepEqual([db.tables.domain_events.length, db.tables.domain_events[0].workflow_status, asked], late ? [1, "done", 0] : [2, "pending", 1]);
  }
});
