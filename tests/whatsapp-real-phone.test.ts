import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeDb } from "./helpers/fake-db.ts";
import { rememberRealPhone } from "../src/modules/channels/whatsapp/real-phone.ts";

const point = (contact: string, identifier: string, primary = true, org = "o1") => ({ organization_id: org, contact_id: contact, channel_type: "whatsapp", identifier, is_primary: primary });

test("the real number is added to the customer and becomes the main one; the hidden id stays as a secondary point", async () => {
  const db: any = fakeDb({ crm_contact_points: [point("c1", "761521189694911")] });
  assert.equal(await rememberRealPhone(db, "o1", "c1", "761521189694911", "905516886988"), "added");
  const rows = db.tables.crm_contact_points;
  assert.deepEqual(rows.map((r: any) => [r.identifier, r.is_primary]).sort(), [["761521189694911", false], ["905516886988", true]]);
});

test("a number the customer already has changes nothing; a number of another customer is never merged", async () => {
  const db: any = fakeDb({ crm_contact_points: [point("c1", "761521189694911", false), point("c1", "905516886988"), point("c2", "905000000001")] });
  assert.equal(await rememberRealPhone(db, "o1", "c1", "761521189694911", "905516886988"), "exists");
  assert.equal(await rememberRealPhone(db, "o1", "c1", "761521189694911", "905000000001"), "other_contact");
  assert.equal(db.tables.crm_contact_points.length, 3);
  assert.equal(db.tables.crm_contact_points.find((r: any) => r.contact_id === "c2").is_primary, true);
});

test("another organization's customer with that number does not block (organizations are separate); nonsense numbers are ignored", async () => {
  const db: any = fakeDb({ crm_contact_points: [point("c1", "761521189694911"), point("x9", "905516886988", true, "o2")] });
  assert.equal(await rememberRealPhone(db, "o1", "c1", "761521189694911", "905516886988"), "added");
  for (const bad of ["", "123", "761521189694911", "9".repeat(20)]) assert.equal(await rememberRealPhone(db, "o1", "c1", "761521189694911", bad), "ignored");
});
