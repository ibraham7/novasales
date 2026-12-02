import { test } from "node:test";
import assert from "node:assert/strict";
import { isFreshMessage } from "../src/modules/channels/whatsapp/agent-start.ts";

const NOW = new Date("2026-12-01T12:00:00Z");
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000).toISOString();

test("only a fresh message can open a ticket for an agent-started chat; replayed history and bad times cannot", () => {
  assert.equal(isFreshMessage(ago(0), NOW), true);
  assert.equal(isFreshMessage(ago(10), NOW), true);
  assert.equal(isFreshMessage(ago(16), NOW), true, "a message that waited for the number to reconnect still counts");
  assert.equal(isFreshMessage(ago(60 * 24 * 2), NOW), true);
  assert.equal(isFreshMessage(ago(60 * 24 * 4), NOW), false, "older than three days is history");
  assert.equal(isFreshMessage(ago(60 * 24 * 30), NOW), false);
  assert.equal(isFreshMessage(ago(-3), NOW), true, "a few minutes of clock difference is fine");
  assert.equal(isFreshMessage(ago(-30), NOW), false, "a time far in the future is not trusted");
  for (const bad of [undefined, null, "", "not a date"]) assert.equal(isFreshMessage(bad as any, NOW), false);
});

import { fakeDb } from "./helpers/fake-db.ts";
import { ensureOpportunity } from "../src/modules/channels/whatsapp/channel-events.server.ts";

const world = (extra: any = {}) => fakeDb({
  crm_contact_points: [{ organization_id: "o1", contact_id: "c1", channel_type: "whatsapp", identifier: "905321234567" }],
  crm_opportunity_sessions: [], opp_opportunities: [], domain_events: [],
  crm_pipelines: [{ id: "p1", organization_id: "o1", is_default: true }],
  crm_pipeline_stages: [{ id: "s1", pipeline_id: "p1", ord: 1, probability: 10 }, { id: "s2", pipeline_id: "p1", ord: 2, probability: 20 }],
  user_roles: [{ user_id: "agent", role: "sales" }], rbac_user_roles: [], msg_channel_account_departments: [],
  ...extra,
}) as any;
const ctx: any = { orgId: "o1", accountId: "acc1", ownerUserId: "agent", providerId: "evolution" };
const FRESH = new Date().toISOString();

test("the agent writes first from their own number: a ticket opens in the FIRST stage, owned by the agent, and the chat is linked to it", async () => {
  const db = world();
  await ensureOpportunity(db, ctx, { phone: "905321234567", sessionId: "sess1", fromMe: true, occurredAt: FRESH });
  const opp = db.tables.opp_opportunities[0];
  assert.deepEqual([opp.stage_id, opp.owner_agent_id, opp.contact_id, opp.source, opp.stage], ["s1", "agent", "c1", "whatsapp_outbound", "new"]);
  assert.deepEqual(db.tables.crm_opportunity_sessions.map((l: any) => [l.opportunity_id, l.session_ref]), [[opp.id, "sess1"]]);
});

test("an old (replayed) message from the agent opens nothing", async () => {
  const db = world();
  await ensureOpportunity(db, ctx, { phone: "905321234567", sessionId: "sess1", fromMe: true, occurredAt: new Date(Date.now() - 10 * 86_400_000).toISOString() });
  assert.equal(db.tables.opp_opportunities.length, 0);
});

test("a second message in the same chat does not open a second ticket", async () => {
  const db = world();
  await ensureOpportunity(db, ctx, { phone: "905321234567", sessionId: "sess1", fromMe: true, occurredAt: FRESH });
  await ensureOpportunity(db, ctx, { phone: "905321234567", sessionId: "sess1", fromMe: true, occurredAt: FRESH });
  assert.equal(db.tables.opp_opportunities.length, 1);
});
