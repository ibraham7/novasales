import test from "node:test";
import assert from "node:assert/strict";
import { dayKey, dayLabel } from "../src/lib/chat-day";

const now = new Date(2026, 11, 17, 15, 0);
test("day labels", () => {
  assert.equal(dayLabel(new Date(2026, 11, 17, 1).toISOString(), now), "اليوم");
  assert.equal(dayLabel(new Date(2026, 11, 16, 23).toISOString(), now), "أمس");
  assert.ok(!/\d/.test(dayLabel(new Date(2026, 11, 14, 9).toISOString(), now)));
  assert.ok(/[\d٠-٩]/.test(dayLabel(new Date(2026, 11, 7, 9).toISOString(), now)));
  assert.ok(/2025|٢٠٢٥/.test(dayLabel(new Date(2025, 5, 7, 9).toISOString(), now)));
  assert.equal(dayKey(undefined), "");
});
