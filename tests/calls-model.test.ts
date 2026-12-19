import { test } from "node:test";
import assert from "node:assert/strict";
import { formatDuration, isMissingTable, lineBusy, pickPhone, STALE_ACTIVE_MS } from "../src/modules/calls/call-model.ts";

test("the line is busy only while a recent call is still active", () => {
  const now = Date.parse("2026-12-19T12:00:00Z");
  const ago = (ms: number) => new Date(now - ms).toISOString();
  assert.equal(lineBusy([], now), false);
  assert.equal(lineBusy([{ status: "ringing", started_at: ago(10_000) }], now), true);
  assert.equal(lineBusy([{ status: "in_call", started_at: ago(60_000) }], now), true);
  assert.equal(lineBusy([{ status: "answered", started_at: ago(10_000) }, { status: "failed", started_at: ago(1_000) }], now), false);
  // A call stuck «active» for hours (a crash) no longer blocks everyone.
  assert.equal(lineBusy([{ status: "requested", started_at: ago(STALE_ACTIVE_MS + 1) }], now), false);
});

test("the number dialled is the main WhatsApp number, digits only, and never something that cannot be a phone", () => {
  assert.equal(pickPhone([{ identifier: "905551112233", is_primary: false }, { identifier: "+90 532 000 11 22", is_primary: true }]), "905320001122");
  assert.equal(pickPhone([{ identifier: "905551112233@s.whatsapp.net" }]), "905551112233");
  assert.equal(pickPhone([{ identifier: "123" }]), null);
  assert.equal(pickPhone([{ identifier: "1234567890123456789" }, { identifier: "963944111222" }]), "963944111222");
  assert.equal(pickPhone([]), null);
});

test("a call's length reads like a clock", () => {
  assert.equal(formatDuration(null), "—");
  assert.equal(formatDuration(-3), "—");
  assert.equal(formatDuration(0), "0:00");
  assert.equal(formatDuration(65), "1:05");
  assert.equal(formatDuration(3723), "1:02:03");
});

test("a missing call_logs table is recognised, other errors are not", () => {
  assert.equal(isMissingTable('relation "public.call_logs" does not exist'), true);
  assert.equal(isMissingTable("Could not find the table 'public.call_logs' in the schema cache"), true);
  assert.equal(isMissingTable("permission denied for table call_logs"), false);
  assert.equal(isMissingTable('relation "public.other" does not exist'), false);
});
