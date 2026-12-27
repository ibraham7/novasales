import { test } from "node:test";
import assert from "node:assert/strict";
import { lateFields, lateLabel } from "../src/modules/messaging/late-message.ts";

const NOW = new Date("2026-12-27T16:10:00Z");
const ago = (s: number) => new Date(NOW.getTime() - s * 1000).toISOString();

test("a message held back keeps the time it was written; one on time (or without a usable time) is left alone", () => {
  assert.deepEqual(lateFields(ago(5), NOW), {});
  assert.deepEqual(lateFields(ago(-30), NOW), {}, "a clock slightly ahead is not late");
  assert.deepEqual(lateFields("not a date", NOW), {});
  assert.deepEqual(lateFields(ago(120), NOW), { created_at: ago(120) }, "a little late: right place, nothing to say");
  assert.deepEqual(lateFields(ago(3600), NOW), { created_at: ago(3600), arrived_at: NOW.toISOString() });
});

test("the label says when it arrived, with the day only when it is another day", () => {
  assert.equal(lateLabel({ created_at: ago(5), media_meta: {} }), null);
  assert.equal(lateLabel({ created_at: ago(5), media_meta: null }), null);
  assert.equal(lateLabel({ created_at: ago(5), media_meta: { arrived_at: "x" } }), null);
  const at = (d: number, h: number) => new Date(2020, 0, d, h).toISOString();
  const same = lateLabel({ created_at: at(5, 9), media_meta: { arrived_at: at(5, 12) } })!;
  const other = lateLabel({ created_at: at(4, 9), media_meta: { arrived_at: at(5, 12) } })!;
  assert.match(same, /^وصلت متأخرة: /);
  assert.ok(other.length > same.length);
});
