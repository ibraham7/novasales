import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeDb } from "./helpers/fake-db.ts";
import { assignNewTickets, normalizeAutoAssign, pickAgent, MIN_SPEED_SAMPLES, type AutoAssignSettings } from "../src/modules/assignments/auto-assign-core.ts";
import { runDueSends } from "../src/modules/assignments/redistribute-send-core.ts";

const A = "aaaaaaaa-0000-0000-0000-000000000001", B = "aaaaaaaa-0000-0000-0000-000000000002", C = "aaaaaaaa-0000-0000-0000-000000000003";

/** Hands out n tickets one by one, as the worker does, and returns how many each agent got. */
function distribute(n: number, input: Omit<Parameters<typeof pickAgent>[0], "counts">) {
  const counts: Record<string, number> = {};
  for (let i = 0; i < n; i++) { const to = pickAgent({ ...input, counts })!; counts[to] = (counts[to] ?? 0) + 1; }
  return counts;
}

test("equal mode: everybody gets the same number (the remainder goes one each), whatever the order they come", () => {
  assert.deepEqual(distribute(9, { agents: [A, B, C], speed: {}, mode: "equal", fastShare: 50 }), { [A]: 3, [B]: 3, [C]: 3 });
  const ten = distribute(10, { agents: [C, A, B], speed: {}, mode: "equal", fastShare: 50 });
  assert.deepEqual(Object.values(ten).sort(), [3, 3, 4]);
});

test("a new ticket goes to who has had the fewest, so someone added later catches up first", () => {
  assert.equal(pickAgent({ agents: [A, B, C], counts: { [A]: 5, [B]: 5 }, speed: {}, mode: "equal", fastShare: 50 }), C);
});

test("speed mode: the fastest gets the chosen share (half), the others split the rest equally", () => {
  const speed = { [A]: { median: 3, samples: 20 }, [B]: { median: 40, samples: 20 }, [C]: { median: 90, samples: 20 } };
  assert.deepEqual(distribute(20, { agents: [A, B, C], speed, mode: "speed", fastShare: 50 }), { [A]: 10, [B]: 5, [C]: 5 });
  const sixty = distribute(20, { agents: [A, B, C], speed, mode: "speed", fastShare: 60 });
  assert.deepEqual([sixty[A], sixty[B], sixty[C]], [12, 4, 4]);
});

test("speed mode falls back to equal when there is not enough data, and with one agent everything goes to them", () => {
  const few = { [A]: { median: 3, samples: MIN_SPEED_SAMPLES - 1 }, [B]: { median: 40, samples: 2 } };
  assert.deepEqual(distribute(10, { agents: [A, B], speed: few, mode: "speed", fastShare: 50 }), { [A]: 5, [B]: 5 });
  assert.deepEqual(distribute(4, { agents: [A], speed: {}, mode: "speed", fastShare: 50 }), { [A]: 4 });
  assert.equal(pickAgent({ agents: [], counts: {}, speed: {}, mode: "equal", fastShare: 50 }), null);
});

test("settings: malformed values fall back to the safe defaults (off, equal, no message)", () => {
  const s = normalizeAutoAssign({ enabled: "yes", mode: "weird", fastShare: 5, participantIds: ["x", A], gapMinutes: 0, windowStart: "25:00", dailyLimit: -3 });
  assert.deepEqual([s.enabled, s.mode, s.fastShare, s.participantIds, s.sendMessage, s.gapMinutes, s.windowStart, s.dailyLimit], [false, "equal", 40, [A], false, 1, "09:00", 1]);
  assert.equal(normalizeAutoAssign(undefined).enabled, false);
});

const NOW = new Date("2026-12-04T10:00:00Z");
const ENABLED_AT = "2026-12-04T09:00:00Z";
const settings = (extra: Partial<AutoAssignSettings> = {}): AutoAssignSettings => ({ ...normalizeAutoAssign({}), enabled: true, enabledAt: ENABLED_AT, ...extra });
const ticket = (id: string, extra: any = {}) => ({ id, organization_id: "o1", stage_id: "s1", owner_agent_id: null, outcome: null, deleted_at: null, contact_id: `c-${id}`, opened_at: "2026-12-04T09:30:00Z", ...extra });
const deps = (agents: string[], over: any = {}) => ({ agents: async () => agents, firstStage: async () => "s1", welcomeAllowed: async () => true, now: NOW, ...over });
const world = (tickets: any[]) => fakeDb({ opp_opportunities: tickets, crm_auto_assign_log: [], domain_events: [], crm_redistribution_sends: [] }) as any;

test("new unowned tickets in the first stage are shared out equally, logged, and announced; nothing else is touched", async () => {
  const db = world([ticket("t1"), ticket("t2"), ticket("t3"), ticket("t4"), ticket("owned", { owner_agent_id: A }), ticket("other-stage", { stage_id: "s2" }), ticket("closed", { outcome: "won" }), ticket("gone", { deleted_at: "x" })]);
  const r = await assignNewTickets(db, "o1", settings(), deps([A, B]));
  assert.equal(r.assigned, 4);
  const mine = (id: string) => db.tables.opp_opportunities.find((t: any) => t.id === id).owner_agent_id;
  assert.deepEqual(["t1", "t2", "t3", "t4"].map(mine).sort(), [A, A, B, B]);
  assert.deepEqual(["owned", "other-stage", "closed", "gone"].map(mine), [A, null, null, null]);
  assert.equal(db.tables.crm_auto_assign_log.length, 4);
  assert.equal(db.tables.domain_events.filter((e: any) => e.event_type === "crm.opportunity.assigned").length, 4);
  assert.equal(db.tables.crm_redistribution_sends.length, 0, "no message unless switched on");
});

test("the old backlog is never taken: only tickets that arrived after it was switched on; off means nothing happens", async () => {
  const db = world([ticket("old", { opened_at: "2026-12-01T09:00:00Z" }), ticket("new")]);
  assert.equal((await assignNewTickets(db, "o1", settings(), deps([A]))).assigned, 1);
  assert.equal(db.tables.opp_opportunities.find((t: any) => t.id === "old").owner_agent_id, null);
  const off = world([ticket("t")]);
  assert.equal((await assignNewTickets(off, "o1", settings({ enabled: false }), deps([A]))).assigned, 0);
});

test("nobody available: tickets wait unassigned (nothing is lost); the counter keeps the shares fair across rounds", async () => {
  const db = world([ticket("t1")]);
  const none = await assignNewTickets(db, "o1", settings(), deps([]));
  assert.deepEqual([none.assigned, none.noAgents], [0, true]);
  assert.equal(db.tables.opp_opportunities[0].owner_agent_id, null);
  const db2 = world([ticket("t1"), ticket("t2")]);
  db2.tables.crm_auto_assign_log.push({ organization_id: "o1", to_user_id: A, created_at: "2026-12-03T10:00:00Z" }, { organization_id: "o1", to_user_id: A, created_at: "2026-12-03T11:00:00Z" });
  await assignNewTickets(db2, "o1", settings(), deps([A, B]));
  assert.deepEqual(db2.tables.opp_opportunities.map((t: any) => t.owner_agent_id), [B, B]);
});

test("the welcome message is queued only when switched on AND allowed; with the chosen gap and hours, from the agent", async () => {
  const db = world([ticket("t1"), ticket("t2")]);
  const r = await assignNewTickets(db, "o1", settings({ sendMessage: true, gapMinutes: 20, windowStart: "10:00", windowEnd: "18:00", dailyLimit: 30 }), deps([A], { welcomeAllowed: async (_o: string, c: string) => c === "c-t1" }));
  assert.deepEqual([r.assigned, r.queuedMessages], [2, 1]);
  const row = db.tables.crm_redistribution_sends[0];
  assert.deepEqual([row.opportunity_id, row.to_user_id, row.status, row.created_by ?? null], ["t1", A, "pending", null]);
  assert.deepEqual([row.schedule.gapMinutes, row.schedule.windowStart, row.schedule.windowEnd, row.schedule.dailyLimit], [20, "10:00", "18:00", 30]);
});

test("the sender waits the chosen gap between two messages of the same agent (about 20 minutes), even when several were queued at once", async () => {
  const schedule = { dailyLimit: 40, windowStart: "00:00", windowEnd: "23:59", timezone: "UTC", ramp: null, gapMinutes: 20 };
  const queued = (id: string) => ({ id, organization_id: "o1", opportunity_id: `t${id}`, contact_id: `c${id}`, to_user_id: A, body: "مرحباً", schedule, status: "pending", run_after: NOW.toISOString(), created_at: `2026-12-04T09:0${id}:00Z` });
  const db: any = fakeDb({ crm_redistribution_sends: [queued("1"), queued("2"), queued("3")], opp_opportunities: [1, 2, 3].map((i) => ({ id: `t${i}`, organization_id: "o1", owner_agent_id: A, deleted_at: null })) });
  const sends: string[] = [];
  const d = { agent: async () => ({ name: "علي", departmentName: "م", orgName: "ن", accountId: "acc" }), contactName: async () => "عميل", send: async (i: any) => { sends.push(i.opportunityId); return { sent: true }; }, now: NOW, random: () => 0.5 };
  await runDueSends(db, d);
  assert.deepEqual(sends, ["t1"], "one message per agent per round");
  const next = db.tables.crm_redistribution_sends.find((r: any) => r.id === "2");
  const waited = (Date.parse(next.run_after) - NOW.getTime()) / 60_000;
  assert.ok(waited >= 17 && waited <= 23, `waited ${waited} minutes`);
});
