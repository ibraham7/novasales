import { test } from "node:test";
import assert from "node:assert/strict";
import { INTERRUPTED, wasReached, withoutReached } from "../src/modules/campaigns/exclude-core.ts";

test("who counts as having got the earlier campaign", () => {
  for (const status of ["sent", "delivered", "read", "sending"]) assert.equal(wasReached({ status }, "completed"), true, status);
  assert.equal(wasReached({ status: "queued" }, "running"), true, "about to get it");
  assert.equal(wasReached({ status: "queued" }, "cancelled"), false, "never got it");
  assert.equal(wasReached({ status: "failed", error: "الرقم غير موجود" }, "completed"), false);
  assert.equal(wasReached({ status: "failed", error: INTERRUPTED }, "completed"), true, "it may have gone out: no second message");
  assert.equal(wasReached({ status: "skipped" }, "completed"), false);
});

test("the same person is left out by customer card or by number", () => {
  const people = [{ contact_id: "c1", phone: "1" }, { contact_id: "c2", phone: "2" }, { contact_id: "c3", phone: "3" }];
  const { kept, excluded } = withoutReached(people, [{ contact_id: "c1", phone: "9" }, { contact_id: "old", phone: "2" }, { contact_id: null, phone: "8" }]);
  assert.deepEqual(kept.map((p) => p.contact_id), ["c3"]);
  assert.equal(excluded, 2);
  assert.equal(withoutReached(people, []).kept.length, 3);
});
