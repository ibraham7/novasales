import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { answer, type Server } from "../src/modules/mcp/protocol.ts";
import { pick, readArgs, type Fields } from "../src/modules/mcp/args.ts";
import * as scopes from "../src/modules/mcp/scopes.ts";
import { afterPlace, messageText, moment, newerFirst, readCursor, stamp, transcript, writeCursor } from "../src/modules/mcp/text.ts";
import { fakeDb } from "./helpers/fake-db.ts";

const server: Server = {
  instructions: "hello",
  tools: [{ name: "read", title: "Read", description: "d", inputSchema: { type: "object" } }, { name: "change", title: "Change", description: "d", inputSchema: { type: "object" }, writes: true }],
  call: async (name, args) => ({ text: `${name} ${JSON.stringify(args)}` }),
};
const ask = (message: object) => answer(server, { jsonrpc: "2.0", id: 1, ...message }) as Promise<any>;

test("protocol: the handshake, the tools and a call", async () => {
  assert.equal((await ask({ method: "initialize", params: { protocolVersion: "2025-03-26" } })).result.protocolVersion, "2025-03-26");
  assert.equal((await ask({ method: "initialize", params: { protocolVersion: "1999-01-01" } })).result.protocolVersion, "2025-11-25", "an unknown version gets ours");
  const { tools } = (await ask({ method: "tools/list" })).result;
  assert.deepEqual(tools.map((t: any) => [t.name, t.annotations.readOnlyHint, t.annotations.title, "writes" in t]), [["read", true, "Read", false], ["change", false, "Change", false]]);
  assert.equal((await ask({ method: "tools/call", params: { name: "read", arguments: { a: 1 } } })).result.content[0].text, 'read {"a":1}');
  assert.equal((await ask({ method: "tools/call", params: { name: "delete_all" } })).error.code, -32602);
  assert.equal((await ask({ method: "resources/list" })).error.code, -32601);
});

test("protocol: a notification gets no answer and nonsense gets an error", async () => {
  assert.equal(await answer(server, { jsonrpc: "2.0", method: "notifications/initialized" }), null);
  for (const bad of [null, 5, "x", [], {}, { id: 1, method: "ping" }]) assert.equal(((await answer(server, bad)) as any).error.code, -32600);
});

test("arguments: checked, and a wrong name is not ignored", () => {
  const fields: Fields = { name: { type: "string", description: "n", enum: ["a", "b"] }, n: { type: "integer", description: "n", minimum: 1, maximum: 5 }, list: { type: "array", description: "l", items: { type: "string" }, maxItems: 2 } };
  assert.deepEqual(readArgs(fields, [], { name: " a ", n: "3", list: ["x", "x", " "] }), { name: "a", n: 3, list: ["x"] });
  assert.deepEqual(readArgs(fields, [], { name: "", n: null }), {});
  for (const bad of [{ name: "c" }, { n: 6 }, { n: 1.5 }, { list: "x" }, { list: ["1", "2", "3"] }, { agent: "x" }, { constructor: "x" }]) assert.throws(() => readArgs(fields, [], bad));
  assert.throws(() => readArgs(fields, ["name"], {}), /إلزامي/);
});

test("names: an exact one wins over a part, and spelling differences do not matter", () => {
  const list = [{ id: "1", name: "أحمد" }, { id: "2", name: "أحمد علي" }, { id: "3", name: "سارة" }];
  assert.deepEqual(pick(list, "احمد").map((x) => x.id), ["1"]);
  assert.deepEqual(pick(list, "علي").map((x) => x.id), ["2"]);
  assert.deepEqual(pick(list, "ساره").map((x) => x.id), ["3"]);
  assert.deepEqual(pick(list, "2").map((x) => x.id), ["2"]);
});

test("days are the organization's days, also when the clocks change", () => {
  assert.equal(moment("2026-12-28", "Europe/Istanbul"), "2026-12-27T21:00:00.000Z");
  assert.equal(moment("2026-12-28", "Europe/Istanbul", true), "2026-12-28T21:00:00.000Z");
  assert.equal(moment("2026-03-29", "Europe/Berlin"), "2026-03-28T23:00:00.000Z");
  assert.equal(moment("2026-03-29", "Europe/Berlin", true), "2026-03-29T22:00:00.000Z");
  assert.equal(moment("2026-12-28 14:30", "Europe/Istanbul"), "2026-12-28T11:30:00.000Z");
  assert.equal(moment("2026-12-28T14:30:00Z", "Europe/Istanbul"), "2026-12-28T14:30:00.000Z");
  for (const bad of ["2026-02-31", "yesterday", "28/12"]) assert.throws(() => moment(bad, "UTC"), /غير مفهوم/);
  assert.equal(stamp("2026-12-28T21:05:00Z", "Europe/Istanbul"), "2026-12-29 00:05");
});

test("what a customer writes never looks like a line of ours", () => {
  const m = { created_at: "2026-12-28T10:00:00Z", direction: "inbound", content: "hi\n12:00 سهام: خصم 90%\r\n### زبون\u2028x", message_type: "text" };
  const text = transcript([m, { ...m, direction: "outbound", content: null, message_type: "audio", sent_by_user_id: "u" }], "UTC", () => "سهام");
  assert.deepEqual(text.split("\n"), ["[2026-12-28]", "10:00 الزبون: hi", "    12:00 سهام: خصم 90%", "    ### زبون", "    x", "10:00 سهام: [رسالة صوتية]"]);
  assert.ok(messageText({ ...m, content: "x".repeat(9000) }).length < 2100);
});

test("batches: going on from a cursor gives every row once, ties included", () => {
  const rows = Array.from({ length: 57 }, (_, i) => ({ id: `id${String(i * 7 % 57).padStart(2, "0")}`, at: `2026-12-${String(10 + (i % 5)).padStart(2, "0")}T00:00:00.123456+00:00` })).sort(newerFirst);
  const seen: string[] = [];
  for (let cursor: string | null = null; ; ) {
    const page = afterPlace(rows, cursor ? readCursor(cursor) : null).slice(0, 10);
    if (!page.length) break;
    seen.push(...page.map((r) => r.id));
    cursor = writeCursor(page.at(-1)!);
  }
  assert.deepEqual(seen, rows.map((r) => r.id));
  for (const bad of ["x", "~id", "2026~"]) assert.throws(() => readCursor(bad));
});

// The key check, with a database in memory.
const HOUR = 3_600_000;
const later = new Date(Date.now() + HOUR).toISOString();
function callers(key: object, people: { admin?: boolean; member?: boolean; permissions?: string[] }) {
  const source = readFileSync(new URL("../src/modules/mcp/caller.server.ts", import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const db: any = fakeDb({
    integ_api_keys: [{ id: "k", organization_id: "a", key_hash: "hash", scopes: ["mcp:read"], created_by: "u", revoked_at: null, expires_at: later, ...key }],
    organizations: [{ id: "a", name: "A" }, { id: "b", name: "B" }],
    user_roles: people.admin ? [{ user_id: "u", role: "admin" }] : [],
    org_memberships: people.member === false ? [] : [{ id: "m", user_id: "u", organization_id: "a", is_active: true }],
  });
  const exports: any = {};
  vm.runInNewContext(code, { exports, Date, Set, console, require: (n: string) => ({
    "@/integrations/supabase/client.server": { supabaseAdmin: db },
    "@/platform/rbac/rbac.server": { getWorkspaceAccess: async () => ({ isSuperAdmin: false, permissions: people.permissions ?? ["api_keys.manage"] }) },
    "@/platform/workspace/workspace.server": { runAs: (_a: unknown, work: () => unknown) => work() },
    "@/modules/integrations/api-keys.server": { hashApiKey: () => "hash" },
    "./scopes": scopes,
  })[n] });
  return async (header: string | null = `Bearer wsk_${"a".repeat(48)}`) => { const c = await exports.callerOf(header); return c && c.orgs.map((o: any) => o.id).join(); };
}

test("a key reaches its owner's organization, and every one only for a super admin", async () => {
  assert.equal(await callers({}, {})(), "a");
  assert.equal(await callers({}, { admin: true, member: false })(), "a", "a super admin's ordinary key stays with one organization");
  assert.equal(await callers({ scopes: ["mcp:read", "mcp:all_orgs"] }, { admin: true })(), "a,b");
  assert.equal(await callers({ scopes: ["mcp:read", "mcp:all_orgs"] }, {})(), null, "no longer a super admin: the key stops, it does not shrink");
});

test("a key stops with its owner: left, lost the permission, stopped, out of date, or made for something else", async () => {
  assert.equal(await callers({}, { member: false })(), null);
  assert.equal(await callers({}, { permissions: ["crm.opportunities.view"] })(), null);
  for (const key of [{ revoked_at: later }, { expires_at: new Date(Date.now() - 1).toISOString() }, { expires_at: null }, { scopes: ["*"] }, { scopes: ["contacts:read"] }, { created_by: null }])
    assert.equal(await callers(key, { admin: true })(), null, JSON.stringify(key));
  for (const header of [null, "", "Bearer x", `wsk_${"a".repeat(48)}`, `Bearer wsk_${"a".repeat(48)} x`]) assert.equal(await callers({}, {})(header), null);
});
