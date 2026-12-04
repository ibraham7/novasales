import { test } from "node:test";
import assert from "node:assert/strict";
import { formatDay, parseDay } from "../src/lib/day.ts";

test("a day is read and written as the same YYYY-MM-DD text, with no time-zone shift, in any zone", () => {
  for (const tz of ["UTC", "Asia/Riyadh", "Europe/Istanbul", "America/Los_Angeles", "Pacific/Auckland"]) {
    process.env.TZ = tz;
    for (const day of ["2026-12-04", "2026-01-01", "2026-12-31", "2028-02-29"]) assert.equal(formatDay(parseDay(day)!), day, `${day} in ${tz}`);
  }
});

test("empty or invalid values give no date", () => {
  for (const bad of ["", null, undefined, "04/12/2026", "2026-13-40", "abc"]) assert.equal(parseDay(bad as any), undefined, String(bad));
});
