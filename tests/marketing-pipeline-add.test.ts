import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeDb } from "./helpers/fake-db.ts";
import { addProspectsToPipeline, firstStageId } from "../src/modules/marketing/pipeline-add-core.ts";

const prospect = (id: string, extra: any = {}) => ({ id, organization_id: "o1", name: `شركة ${id}`, category: "عيادة", phone_e164: "905321234567", phone_kind: "mobile", status: "new", promoted_contact_id: null, emails: [], socials: {}, ...extra });
const world = (extra: any = {}) => ({
  ob_prospects: [prospect("a"), prospect("b", { phone_e164: "905320000001" })],
  ob_suppressions: [], crm_contact_points: [], opp_opportunities: [],
  crm_pipelines: [{ id: "p2", organization_id: "o1", is_default: false, created_at: "2026-01-01" }, { id: "p1", organization_id: "o1", is_default: true, created_at: "2026-02-01" }, { id: "px", organization_id: "o2", is_default: true, created_at: "2026-01-01" }],
  crm_pipeline_stages: [{ id: "won", pipeline_id: "p1", ord: 0, is_won: true }, { id: "s2", pipeline_id: "p1", ord: 2 }, { id: "s1", pipeline_id: "p1", ord: 1 }, { id: "other", pipeline_id: "p2", ord: 1 }],
  ...extra,
});
const makeTicket = (db: any, calls: any[]) => async (input: any) => {
  calls.push(input);
  const id = `opp${calls.length}`;
  db.tables.opp_opportunities.push({ id, organization_id: "o1", contact_id: `contact-${id}`, outcome: null, deleted_at: null });
  return { id };
};

test("first stage: the default pipeline's first working stage (not won/lost), never another organization's", async () => {
  assert.equal(await firstStageId(fakeDb(world()) as any, "o1"), "s1");
  assert.equal(await firstStageId(fakeDb(world({ crm_pipelines: [] })) as any, "o1"), null);
});

test("adds a ticket in the first stage for each business, marks it moved, and keeps the number and details in the notes", async () => {
  const db: any = fakeDb(world());
  const calls: any[] = [];
  const r = await addProspectsToPipeline(db, "o1", ["a", "b"], { stageId: "s1", createTicket: makeTicket(db, calls) });
  assert.deepEqual([r.added, r.existing, r.already, r.blocked, r.notReady, r.failed.length], [2, 0, 0, 0, 0, 0]);
  assert.deepEqual([calls[0].stageId, calls[0].name, calls[0].phone, calls[0].title], ["s1", "شركة a", "905321234567", "شركة a"]);
  assert.match(calls[0].notes, /من التسويق · عيادة/);
  const a = db.tables.ob_prospects.find((p: any) => p.id === "a");
  assert.deepEqual([a.status, a.promoted_contact_id], ["converted", "contact-opp1"]);
});

test("not added: stop list or opted out, already moved, excluded/invalid; a number that already has an open ticket links instead of duplicating", async () => {
  const db: any = fakeDb(world({
    ob_prospects: [prospect("blocked"), prospect("out", { status: "opted_out", phone_e164: "905000000002" }), prospect("done", { status: "converted", phone_e164: "905000000003" }), prospect("ex", { status: "excluded", phone_e164: "905000000004" }), prospect("dup", { phone_e164: "905000000005" }), prospect("fresh", { phone_e164: "905000000006" })],
    ob_suppressions: [{ organization_id: "o1", channel: "whatsapp", identifier: "905321234567" }],
    crm_contact_points: [{ organization_id: "o1", contact_id: "c9", identifier: "905000000005" }],
    opp_opportunities: [{ id: "old", organization_id: "o1", contact_id: "c9", outcome: null, deleted_at: null }],
  }));
  const calls: any[] = [];
  const r = await addProspectsToPipeline(db, "o1", ["blocked", "out", "done", "ex", "dup", "fresh"], { stageId: "s1", createTicket: makeTicket(db, calls) });
  assert.deepEqual([r.added, r.existing, r.already, r.blocked, r.notReady], [1, 1, 1, 2, 1]);
  assert.deepEqual(calls.map((c) => c.name), ["شركة fresh"]);
  assert.equal(db.tables.ob_prospects.find((p: any) => p.id === "dup").promoted_contact_id, "c9");
});

test("a landline is added without a phone (a ticket must not get a WhatsApp number it cannot use); one failure does not stop the others", async () => {
  const db: any = fakeDb(world({ ob_prospects: [prospect("land", { phone_kind: "landline", phone_raw: "0212 000 00 00" }), prospect("bad", { phone_e164: "905000000007" }), prospect("ok", { phone_e164: "905000000008" })] }));
  const calls: any[] = [];
  const create = makeTicket(db, calls);
  const r = await addProspectsToPipeline(db, "o1", ["land", "bad", "ok"], { stageId: "s1", createTicket: async (i) => { if (i.name === "شركة bad") throw new Error("فشل"); return create(i); } });
  assert.deepEqual([r.added, r.failed.map((f) => f.error)], [2, ["فشل"]]);
  assert.equal(calls[0].phone, undefined);
  assert.match(calls[0].notes, /الهاتف: 0212 000 00 00/);
  assert.equal(db.tables.ob_prospects.find((p: any) => p.id === "bad").status, "new");
});
