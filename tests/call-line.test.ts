import { test } from "node:test";
import assert from "node:assert/strict";
import { callLineFor, callTicket, mayCall, validReport } from "../src/modules/calls/call-line.server.ts";
import { STALE_REQUESTED_MS, STALE_RINGING_MS, isLostCall, reportPatch } from "../src/modules/calls/call-model.ts";
// @ts-ignore plain JavaScript of the calling service
import * as service from "../tools/call-line/rules.mjs";

const secret = "s".repeat(40);
const call = { callId: "11111111-1111-4111-8111-111111111111", phone: "905551112233" };

test("the service accepts the app's ticket once it is real, fresh and untouched", () => {
  const now = Date.now();
  const ticket = callTicket(call, secret, now);
  assert.deepEqual(service.readTicket(ticket, secret, now), call);
  assert.equal(service.readTicket(ticket, secret, now + 61_000), null);
  assert.equal(service.readTicket(ticket, "x".repeat(40), now), null);
  const [body, signature] = ticket.split(".");
  const other = Buffer.from(JSON.stringify({ ...call, phone: "905559999999", exp: now + 60_000 })).toString("base64url");
  assert.equal(service.readTicket(`${other}.${signature}`, secret, now), null);
  for (const bad of [null, "", body, `${body}.`, `${ticket}.x`]) assert.equal(service.readTicket(bad, secret, now), null);
});

test("the app accepts only reports the service signed, and none without a secret", () => {
  const body = JSON.stringify({ callId: call.callId, status: "ringing" });
  assert.equal(validReport(body, service.sign(body, secret), secret), true);
  assert.equal(validReport(`${body} `, service.sign(body, secret), secret), false);
  assert.equal(validReport(body, null, secret), false);
  assert.equal(validReport(body, service.sign(body, ""), ""), false);
  assert.equal(validReport(body, service.sign(body, ""), undefined), false);
});

test("nobody can be called until a number is listed, in the app and in the service", () => {
  for (const f of [mayCall, service.mayCall]) {
    assert.equal(f("905551112233", ""), false);
    assert.equal(f("905551112233", " , "), false);
    assert.equal(f("905551112233", "+90 555 111 22 33, 963900000000"), true);
    assert.equal(f("905551112234", "905551112233"), false);
    assert.equal(f("905551112234", "*"), true);
  }
});

test("calling is on only for a listed organization with a proper secret", () => {
  const env = { CALL_LINE_SECRET: secret, CALL_LINE_ORGS: "a, b" };
  assert.equal(callLineFor("b", env)?.url, "/call-line");
  assert.equal(callLineFor("c", env), null);
  assert.equal(callLineFor("a", { ...env, CALL_LINE_SECRET: "short" }), null);
  assert.equal(callLineFor("a", {}), null);
});

test("a call only moves forward, and a finished call is never changed", () => {
  const at = Date.parse("2026-12-24T12:00:00Z");
  assert.deepEqual(reportPatch({ status: "ringing", at }).from, ["requested"]);
  assert.deepEqual(reportPatch({ status: "in_call", at }).from, ["requested", "ringing"]);
  const done = reportPatch({ status: "answered", seconds: 12, at });
  assert.deepEqual(done.from, ["requested", "ringing", "in_call"]);
  assert.equal(done.patch.duration_seconds, 12);
  assert.equal(done.patch.ended_at, "2026-12-24T12:00:00.000Z");
});

test("a call lost before it was answered frees the line within minutes", () => {
  const now = Date.now();
  const since = (status: string, ms: number) => isLostCall({ status, started_at: new Date(now - ms).toISOString() }, now);
  assert.equal(since("requested", STALE_REQUESTED_MS + 1), true);
  assert.equal(since("ringing", STALE_REQUESTED_MS + 1), false);
  assert.equal(since("ringing", STALE_RINGING_MS + 1), true);
  assert.equal(since("in_call", STALE_RINGING_MS + 1), false);
  assert.equal(since("answered", 1e12), false);
});

test("how a call ended", () => {
  assert.equal(service.outcome({ answered: true, by: "agent" }), "answered");
  assert.equal(service.outcome({ answered: false, by: "agent" }), "cancelled");
  assert.equal(service.outcome({ answered: false, by: "customer" }), "no_answer");
  assert.equal(service.outcome({ answered: false, by: "customer", busyText: true }), "busy");
  assert.equal(service.outcome({ answered: false, by: "timeout" }), "no_answer");
  assert.equal(service.outcome({ answered: false, by: "error" }), "failed");
});

test("the employee's voice leaves evenly: silence in gaps, no growing delay", () => {
  const p = new service.Pacer();
  p.take(0);
  assert.equal(p.take(20).length, 640);
  p.push(Buffer.alloc(640, 1));
  assert.equal(p.take(40)[0], 0); // too little waiting: a late next piece would leave a hole
  p.push(Buffer.alloc(32 * 80, 1));
  for (let t = 60; t <= 140; t += 20) assert.equal(p.take(t)[639], 1);
  assert.equal(p.take(160)[0], 0);
  p.push(Buffer.alloc(32 * 1000, 2)); // a second of sound at once, after a stall
  assert.equal(p.queue.length, 32 * 100);
  assert.equal(p.take(5000).length, 32 * 100);
});
