import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { z } from "zod";
import { fakeDb } from "./helpers/fake-db.ts";
import * as mcpScopes from "../src/modules/mcp/scopes.ts";
import * as scopes from "../src/modules/integrations/api-scopes.ts";

const KEY = "00000000-0000-0000-0000-0000000000a1";
const FOREIGN = "00000000-0000-0000-0000-0000000000b1";

function setup(file: string, permissions: string[]) {
  const source = readFileSync(new URL(`../src/modules/integrations/${file}`, import.meta.url), "utf8").replace(/import\("([^"]+)"\)/g, (_, path) => `Promise.resolve(__deps[${JSON.stringify(path)}])`);
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const db: any = fakeDb({ integ_api_keys: [{ id: KEY, organization_id: "org-a" }, { id: FOREIGN, organization_id: "org-b" }], integ_marketplace_installs: [] });
  const access = { organizationId: "org-a", userId: "me", permissions, isSuperAdmin: false };
  const createServerFn = () => {
    let validate = (d: any) => d;
    const builder: any = { inputValidator(v: any) { validate = v; return builder; }, handler(fn: any) { return async (args: any) => fn({ data: validate(args?.data ?? {}) }); } };
    return builder;
  };
  const exports: any = {};
  vm.runInNewContext(code, { exports, Date, require: (name: string) => (name === "@tanstack/react-start" ? { createServerFn } : name === "./api-scopes" ? scopes : name === "@/modules/mcp/scopes" ? mcpScopes : { z }), __deps: {
    "@/integrations/supabase/client.server": { supabaseAdmin: db },
    "@/platform/workspace/workspace.server": { supabaseAdmin: db, getWorkspace: async () => access },
    "@/platform/rbac/rbac.server": { requireAnyPermission: async (any: string[]) => { if (!any.some((p) => permissions.includes(p))) throw new Error("Forbidden: missing permission"); return access; } },
    "./api-keys.server": { generateApiKey: () => ({ fullKey: "wsk_test", prefix: "wsk_", hash: "h" }) },
  } });
  return { fns: exports, db };
}
const KEY_CALLS: [string, unknown][] = [["listApiKeys", {}], ["createApiKey", { name: "x", scopes: ["contacts:read"] }], ["revokeApiKey", { id: KEY }], ["deleteApiKey", { id: KEY }]];

test("a member who may not manage keys cannot list, make, stop or delete one", async () => {
  const { fns, db } = setup("api-keys.functions.ts", ["crm.opportunities.view", "messaging.send"]);
  for (const [name, data] of KEY_CALLS) await assert.rejects(fns[name]({ data }), /Forbidden/, name);
  assert.equal(db.calls.length, 0, "the database is never reached");
});

test("whoever manages keys can, inside their organization only, and it is written down", async () => {
  const { fns, db } = setup("api-keys.functions.ts", ["api_keys.manage"]);
  assert.deepEqual((await fns.listApiKeys()).map((k: any) => k.id), [KEY]);
  assert.equal((await fns.createApiKey({ data: { name: "x", scopes: ["contacts:read"] } })).key, "wsk_test");
  await fns.deleteApiKey({ data: { id: FOREIGN } });
  assert.ok(db.tables.integ_api_keys.some((k: any) => k.id === FOREIGN), "another organization's key stays");
  await fns.revokeApiKey({ data: { id: KEY } });
  assert.ok(db.tables.integ_api_keys.find((k: any) => k.id === KEY).revoked_at);
  const log = db.tables.platform_audit_log;
  assert.deepEqual(log.map((r: any) => r.action), ["api_key.created", "api_key.deleted", "api_key.revoked"]);
  assert.ok(!JSON.stringify(log).includes("wsk_test"), "the key itself is never logged");
});

test("a key cannot be given a permission that does not exist, like «everything»", async () => {
  const { fns } = setup("api-keys.functions.ts", ["api_keys.manage"]);
  await assert.rejects(fns.createApiKey({ data: { name: "x", scopes: ["*"] } }));
  await assert.rejects(fns.createApiKey({ data: { name: "x", scopes: [] } }));
});

test("adding or removing a marketplace app needs its own permission", async () => {
  const no = setup("marketplace.functions.ts", ["messaging.send"]);
  for (const name of ["installApp", "uninstallApp"]) await assert.rejects(no.fns[name]({ data: { appId: KEY } }), /Forbidden/);
  assert.equal(no.db.calls.length, 0);
  assert.deepEqual({ ...(await setup("marketplace.functions.ts", ["plugins.manage"]).fns.installApp({ data: { appId: KEY } })) }, { ok: true });
});
