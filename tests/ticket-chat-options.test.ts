import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { z } from "zod";
import { fakeDb } from "./helpers/fake-db.ts";
import * as adSource from "../src/modules/messaging/ad-source.ts";

const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const access = { organizationId: "org-a", userId: "ali", departmentIds: [], permissions: [] };
const createServerFn = () => {
  let validate = (d: any) => d;
  const builder: any = { inputValidator(v: any) { validate = v; return builder; }, handler(fn: any) { return (args: any) => fn({ data: validate(args?.data ?? {}) }); }, middleware: () => builder };
  return builder;
};

/** A server file run against a made-up database, without the server around it. */
function load(file: string, db: any) {
  const source = readFileSync(new URL(file, import.meta.url), "utf8").replace(/import\("([^"]+)"\)/g, (_, path) => `Promise.resolve(__deps[${JSON.stringify(path)}] ?? {})`);
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports: any = {};
  vm.runInNewContext(code, { exports, console, process, URL, require: (name: string) => (name === "@tanstack/react-start" ? { createServerFn } : name === "@/lib/validation" ? { z } : name.endsWith("ad-source") ? adSource : {}), __deps: {
    "@/platform/workspace/workspace.server": { supabaseAdmin: db, getWorkspace: async () => access },
    "@/platform/rbac/rbac.server": { requireAnyPermission: async () => access, requirePermission: async () => access, getWorkspaceAccess: async () => access },
    "@/platform/rbac/data-scope.server": { getOpportunityVisibility: () => "all", canAccessOpportunityRow: () => true },
  } });
  return exports;
}
const ticket = (id: string) => ({ id, organization_id: "org-a", stage_id: "st", contact_id: `c-${id}`, owner_agent_id: null, department_id: null, deleted_at: null, opened_at: "2026-12-01T00:00:00Z" });
const chat = (id: string, last_message_at: string) => ({ id, organization_id: "org-a", last_message_at, peer_identifier: id, unread_count: 0 });
const link = (opportunity_id: string, session_ref: string) => ({ organization_id: "org-a", opportunity_id, session_ref, channel: "whatsapp" });

test("each card of the same stage knows its chat: the latest one, and none when the ticket has no chat", async () => {
  const db = fakeDb({
    opp_opportunities: [ticket(ID(1)), ticket(ID(2)), ticket(ID(3))],
    crm_opportunity_sessions: [link(ID(1), "a"), link(ID(2), "old"), link(ID(2), "new")],
    msg_sessions: [chat("a", "2026-12-02T00:00:00Z"), chat("old", "2026-12-01T00:00:00Z"), chat("new", "2026-12-03T00:00:00Z")],
  });
  const ws = await load("../src/modules/crm/opportunity.functions.ts", db).getOpportunityWorkspace({ data: { opportunityId: ID(1) } });
  const chats = Object.fromEntries(ws.siblings.map((s: any) => [s.id, s.session_id]));
  assert.equal(JSON.stringify(chats), JSON.stringify({ [ID(1)]: "a", [ID(2)]: "new", [ID(3)]: null }));
});

test("«clear chat» hides the earlier messages inside the ticket too, for that person and that chat only", async () => {
  const message = (id: string, session_id: string, created_at: string) => ({ id, organization_id: "org-a", session_id, created_at, direction: "inbound", content: id });
  const run = async (user_id: string) => {
    const db = fakeDb({
      opp_opportunities: [ticket(ID(1))],
      crm_opportunity_sessions: [link(ID(1), "a"), link(ID(1), "b")],
      msg_sessions: [chat("a", "2026-12-03T00:00:00Z"), chat("b", "2026-12-02T00:00:00Z")],
      msg_messages: [message("before", "a", "2026-12-01T00:00:00Z"), message("after", "a", "2026-12-03T00:00:00Z"), message("other", "b", "2026-12-01T00:00:00Z")],
      chat_user_state: [{ user_id, session_id: "a", organization_id: "org-a", cleared_at: "2026-12-02T00:00:00Z" }],
    });
    const merged = await load("../src/modules/messaging/chats.functions.ts", db).getMergedChatForOpportunity({ data: { opportunityId: ID(1) } });
    return merged.messages.map((m: any) => m.id).sort().join(",");
  };
  assert.equal(await run("ali"), "after,other");
  assert.equal(await run("sara"), "after,before,other");
});

test("a long chat that was cleared does not push out the messages of the ticket's other chat", async () => {
  const at = (i: number) => new Date(Date.UTC(2026, 11, 2, 0, i)).toISOString();
  const db = fakeDb({
    opp_opportunities: [ticket(ID(1))],
    crm_opportunity_sessions: [link(ID(1), "a"), link(ID(1), "b")],
    msg_sessions: [chat("a", at(300)), chat("b", at(0))],
    msg_messages: [
      { id: "other", organization_id: "org-a", session_id: "b", created_at: at(0), direction: "inbound", content: "x" },
      ...Array.from({ length: 250 }, (_, i) => ({ id: `a${i}`, organization_id: "org-a", session_id: "a", created_at: at(i + 1), direction: "inbound", content: "x" })),
    ],
    chat_user_state: [{ user_id: "ali", session_id: "a", organization_id: "org-a", cleared_at: at(249) }],
  });
  const merged = await load("../src/modules/messaging/chats.functions.ts", db).getMergedChatForOpportunity({ data: { opportunityId: ID(1) } });
  assert.equal(merged.messages.map((m: any) => m.id).join(","), "other,a249");
});
