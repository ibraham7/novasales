import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { answer } from "../src/modules/mcp/protocol.ts";

// The real files of the server, with the database and the sign-in left empty: only what is offered is looked at here.
const src = new URL("../src/", import.meta.url);
const loaded = new Map<string, any>();
function load(path: string): any {
  if (/^(integrations|platform)\//.test(path)) return {};
  if (loaded.has(path)) return loaded.get(path);
  const exports: any = {};
  loaded.set(path, exports);
  const file = new URL(`${path}.ts`, src);
  assert.ok(existsSync(file), path);
  const code = ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, { exports, Date, Set, Map, Intl, console, Response, URL, setInterval, require: (n: string) => load(n.startsWith("@/") ? n.slice(2) : new URL(n, file).pathname.slice(src.pathname.length)) });
  return exports;
}
loaded.set("modules/integrations/api-keys.server", {});
loaded.set("modules/mcp/media.server", {});
const { serverFor } = load("modules/mcp/server.server");
const { READ_TOOLS } = load("modules/mcp/read-tools.server");
const { WRITE_TOOLS } = load("modules/mcp/write-tools.server");

const caller = (canWrite: boolean) => ({ keyId: "k", userId: "u", superAdmin: true, canWrite, orgs: [], homeOrgId: "o", used: new Set<string>() });
const list = async (canWrite: boolean) => ((await answer(serverFor(caller(canWrite), null), { jsonrpc: "2.0", id: 1, method: "tools/list" })) as any).result.tools.map((t: any) => JSON.parse(JSON.stringify(t)));

test("a reading key is not offered a changing tool, and cannot call one by name", async () => {
  assert.ok((await list(false)).every((t: any) => t.annotations.readOnlyHint));
  const reply: any = await answer(serverFor(caller(false), null), { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "add_note", arguments: {} } });
  assert.match(reply.error.message, /Unknown tool/);
});

test("changing tools are marked, name their organization, and none deletes, sends or launches", async () => {
  const tools: any[] = Array.from(await list(true));
  assert.deepEqual([...tools].filter((t: any) => !t.annotations.readOnlyHint).map((t: any) => t.name), ["move_ticket", "add_note", "create_task", "update_task", "create_template", "create_campaign_draft"]);
  assert.deepEqual([...tools].filter((t: any) => t.annotations.openWorldHint).map((t: any) => t.name), ["move_ticket"], "an automation on the stage can message the customer");
  for (const t of WRITE_TOOLS) assert.ok(t.required?.includes("organization"), t.name);
  for (const t of tools) assert.doesNotMatch(t.name, /delete|remove|send|launch/);
  assert.equal(new Set(tools.map((t: any) => t.name)).size, READ_TOOLS.length + WRITE_TOOLS.length);
});
