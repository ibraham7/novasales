import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeDb } from "./helpers/fake-db.ts";
import { importTickets, IMPORT_MAX_ROWS } from "../src/modules/crm/ticket-import-core.ts";

const world = (extra: any = {}) => fakeDb({
  crm_contact_points: [{ organization_id: "o1", contact_id: "c-open", identifier: "905000000001" }, { organization_id: "o1", contact_id: "c-closed", identifier: "905000000002" }, { organization_id: "o2", contact_id: "x", identifier: "905000000003" }],
  opp_opportunities: [{ id: "t1", organization_id: "o1", contact_id: "c-open", outcome: null, deleted_at: null }, { id: "t2", organization_id: "o1", contact_id: "c-closed", outcome: "won", deleted_at: null }],
  ...extra,
}) as any;
const maker = (calls: any[]) => async (input: any) => { calls.push(input); return { id: `new${calls.length}` }; };

test("every valid number becomes a ticket in the chosen stage; a customer with an OPEN ticket is skipped; one with only a closed ticket gets a new one", async () => {
  const calls: any[] = [];
  const r = await importTickets(world(), "o1", [{ phone: "905000000001", name: "أ" }, { phone: "+905000000002", name: "ب" }, { phone: "905000000009", name: null }, { phone: "905000000003", name: "ج" }], { stageId: "s1", createTicket: maker(calls) });
  assert.deepEqual([r.added, r.existing, r.failed.length], [3, 1, 0]);
  assert.deepEqual(calls.map((c) => [c.stageId, c.name, c.phone, c.title]), [["s1", "ب", "905000000002", "ب"], ["s1", "905000000009", "905000000009", "905000000009"], ["s1", "ج", "905000000003", "ج"]]);
});

test("duplicates inside the list and unusable numbers are dropped; the owner step runs for each new ticket; one failure does not stop the rest", async () => {
  const calls: any[] = [];
  const owned: string[] = [];
  const r = await importTickets(world(), "o1", [{ phone: "905000000010", name: "أ" }, { phone: "905000000010", name: "مكرر" }, { phone: "12", name: "x" }, { phone: "905000000011", name: "بدون" }, { phone: "905000000012", name: "ج" }], {
    stageId: "s1",
    createTicket: async (i) => { if (i.name === "بدون") throw new Error("فشل"); return maker(calls)(i); },
    setOwner: async (id) => { owned.push(id); },
  });
  assert.deepEqual([r.added, r.failed.map((f) => [f.phone, f.error])], [2, [["905000000011", "فشل"]]]);
  assert.deepEqual(owned, ["new1", "new2"]);
});

test("at most the limit per import", async () => {
  const calls: any[] = [];
  const rows = Array.from({ length: IMPORT_MAX_ROWS + 20 }, (_, i) => ({ phone: `9050001${String(i).padStart(5, "0")}`, name: null }));
  const r = await importTickets(world(), "o1", rows, { stageId: "s1", createTicket: maker(calls) });
  assert.equal(r.added, IMPORT_MAX_ROWS);
});
