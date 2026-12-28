import { test } from "node:test";
import assert from "node:assert/strict";
import { floatsUnreadFirst } from "../src/modules/crm/board-money";

test("new-messages-first applies only to the newest order", () => {
  assert.equal(floatsUnreadFirst("newest", true), true);
  assert.equal(floatsUnreadFirst("newest", false), false);
  for (const sort of ["oldest", "value_desc", "value_asc", "stage_entered", "contact_newest", "contact_oldest", "manual"] as const) assert.equal(floatsUnreadFirst(sort, true), false);
});
