import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeDb } from "./helpers/fake-db.ts";
import { domainOf, searchDomain } from "../src/modules/marketing/hunter.ts";
import { findPeopleForProspects, listPeople } from "../src/modules/marketing/people-core.ts";

const NOW = new Date("2026-11-30T12:00:00Z");
const reply = (emails: any[], status = 200) => async () => ({ status, json: async () => ({ data: { emails } }) });
const person = (value: string, extra: any = {}) => ({ value, first_name: "Ali", last_name: "Y", position: "Marketing Manager", seniority: "senior", department: "marketing", confidence: 91, verification: { status: "valid" }, linkedin: "https://linkedin.com/in/x", ...extra });

test("domainOf: a website becomes its domain; unusable ones give nothing", () => {
  assert.equal(domainOf("https://www.Example.com/contact?x=1"), "example.com");
  assert.equal(domainOf("example.com.tr"), "example.com.tr");
  for (const bad of [null, "", "localhost", "http://192.168.1.1", "not a url"]) assert.equal(domainOf(bad as any), null);
});

test("searchDomain: sends the key in a header (not the address), filters, reads and de-duplicates people", async () => {
  let seen: any;
  const people = await searchDomain({ domain: "a.com", seniority: ["senior", "bogus"], department: ["sales"] }, "SECRET", async (url, init) => { seen = { url, init }; return { status: 200, json: async () => ({ data: { emails: [person("A@a.com"), person("a@a.com"), { value: "bad" }, person("b@a.com", { confidence: 500, position: "  " })] } }) }; });
  assert.ok(!seen.url.includes("SECRET"));
  assert.equal(seen.init.headers["X-API-KEY"], "SECRET");
  assert.match(seen.url, /domain=a\.com/);
  assert.match(seen.url, /seniority=senior(&|$)/);
  assert.match(seen.url, /department=sales/);
  assert.deepEqual(people.map((p) => p.email), ["a@a.com", "b@a.com"]);
  assert.deepEqual([people[0]!.position, people[0]!.confidence, people[0]!.status], ["Marketing Manager", 91, "valid"]);
  assert.deepEqual([people[1]!.confidence, people[1]!.position], [100, null]);
});

test("searchDomain: errors become words for the user", async () => {
  await assert.rejects(searchDomain({ domain: "a.com" }, "k", reply([], 401)), /مفتاح Hunter/);
  await assert.rejects(searchDomain({ domain: "a.com" }, "k", reply([], 429)), /يحدّ/);
  await assert.rejects(searchDomain({ domain: "a.com" }, "k", async () => { throw new Error("net"); }), /تعذّر الاتصال/);
});

const base = (extra: any = {}) => ({
  ob_prospects: [{ id: "p1", organization_id: "o1", website: "https://www.a.com" }, { id: "p2", organization_id: "o1", website: null }, { id: "p3", organization_id: "o2", website: "https://c.com" }],
  ob_people: [], ob_people_lookups: [], ...extra,
});
const input = (over: any = {}) => ({ organizationId: "o1", userId: "u1", prospectIds: ["p1", "p2"], key: "k", monthlyCap: 20, now: NOW, fetchFn: reply([person("a@a.com")]) as any, ...over });

test("find people: saves the people, logs the lookup, skips a business without a website", async () => {
  const db: any = fakeDb(base());
  const r = await findPeopleForProspects(db, input());
  assert.deepEqual([r.searched, r.noWebsite, r.found, r.failed], [1, 1, 1, 0]);
  assert.equal(db.tables.ob_people.length, 1);
  assert.deepEqual([db.tables.ob_people[0].organization_id, db.tables.ob_people[0].email], ["o1", "a@a.com"]);
  assert.equal(db.tables.ob_people_lookups.length, 1);
});

test("find people: the same domain is not looked up again within 30 days (nothing is spent), and another organization's business is never used", async () => {
  const db: any = fakeDb(base());
  let calls = 0;
  const fetchFn = async () => { calls++; return { status: 200, json: async () => ({ data: { emails: [person("a@a.com")] } }) }; };
  await findPeopleForProspects(db, input({ fetchFn }));
  const again = await findPeopleForProspects(db, input({ fetchFn }));
  assert.deepEqual([calls, again.searched, again.cached], [1, 0, 1]);
  const other = await findPeopleForProspects(db, input({ fetchFn, prospectIds: ["p3"] }));
  assert.deepEqual([calls, other.searched], [1, 0]);
});

test("find people: stops at the monthly allowance", async () => {
  const db: any = fakeDb(base({ ob_people_lookups: Array.from({ length: 20 }, (_, i) => ({ id: `l${i}`, organization_id: "o1", domain: `d${i}.com`, status: "done", created_at: NOW.toISOString() })) }));
  let calls = 0;
  const r = await findPeopleForProspects(db, input({ fetchFn: async () => { calls++; return { status: 200, json: async () => ({ data: { emails: [] } }) }; } }));
  assert.deepEqual([r.stoppedByCap, r.searched, calls], [true, 0, 0]);
});

test("find people: a wrong key is reported once, logged as failed, and does not spend the allowance", async () => {
  const db: any = fakeDb(base());
  const r = await findPeopleForProspects(db, input({ prospectIds: ["p1"], fetchFn: reply([], 401) as any }));
  assert.deepEqual([r.failed, r.searched, r.errors.length], [1, 0, 1]);
  assert.equal(db.tables.ob_people_lookups[0].status, "failed");
  assert.equal(db.tables.ob_people.length, 0);
});

test("list people: only this organization's people, with the business name", async () => {
  const db: any = fakeDb(base({ ob_people: [{ id: "x1", organization_id: "o1", prospect_id: "p1", email: "a@a.com", position: "CEO", seniority: "executive", department: "management", created_at: NOW.toISOString() }, { id: "x2", organization_id: "o2", prospect_id: "p3", email: "z@c.com", created_at: NOW.toISOString() }] }));
  db.tables.ob_prospects[0].name = "عيادة أ";
  const r = await listPeople(db, "o1", {});
  assert.deepEqual(r.people.map((p: any) => [p.email, p.company]), [["a@a.com", "عيادة أ"]]);
});
