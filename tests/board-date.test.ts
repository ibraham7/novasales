import { test } from "node:test";
import assert from "node:assert/strict";
import { dateFilterActive, inDateRange } from "../src/modules/crm/board-date.ts";

const NOW = Date.parse("2026-12-02T12:00:00Z");
const ago = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString();

test("the filter is active only when it narrows something", () => {
  assert.equal(dateFilterActive("all", "", ""), false);
  assert.equal(dateFilterActive("custom", "", ""), false);
  assert.equal(dateFilterActive("custom", "2026-12-01", ""), true);
  assert.equal(dateFilterActive("week", "", ""), true);
});

test("last day, last 7 days and last month are measured back from now", () => {
  assert.equal(inDateRange(ago(5), "day", "", "", NOW), true);
  assert.equal(inDateRange(ago(30), "day", "", "", NOW), false);
  assert.equal(inDateRange(ago(24 * 6), "week", "", "", NOW), true);
  assert.equal(inDateRange(ago(24 * 8), "week", "", "", NOW), false);
  assert.equal(inDateRange(ago(24 * 29), "month", "", "", NOW), true);
  assert.equal(inDateRange(ago(24 * 31), "month", "", "", NOW), false);
});

test("a custom range includes both end days; either end may be left empty; a ticket without a date stays", () => {
  assert.equal(inDateRange("2026-12-01T10:00:00", "custom", "2026-12-01", "2026-12-01", NOW), true);
  assert.equal(inDateRange("2026-12-02T10:00:00", "custom", "2026-12-01", "2026-12-01", NOW), false);
  assert.equal(inDateRange("2026-11-20T10:00:00", "custom", "2026-12-01", "", NOW), false);
  assert.equal(inDateRange("2026-11-20T10:00:00", "custom", "", "2026-11-30", NOW), true);
  assert.equal(inDateRange(null, "week", "", "", NOW), true);
  assert.equal(inDateRange(ago(1), "all", "", "", NOW), true);
});
