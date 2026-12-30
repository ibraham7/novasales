import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { fakeDb } from "./helpers/fake-db.ts";
import { answer } from "../src/modules/mcp/protocol.ts";
import { needsWriting, speechQueue, UNREADABLE, type SpeechDeps, type Voice } from "../src/modules/mcp/speech.ts";
import { messageText } from "../src/modules/mcp/text.ts";
import { requestBody } from "../src/modules/ai-reply/gemini.ts";

const voice = (id: string, more: Partial<Voice> = {}): Voice => ({ id, organization_id: "a", message_type: "audio", media_url: `crm-files/${id}.ogg`, media_meta: { ptt: true }, ...more });
const problem = (kind: string, message: string) => Object.assign(new Error(message), { kind });
function queue(over: Partial<SpeechDeps> = {}) {
  const written: string[] = [], saved = new Map<string, string>();
  let clock = 0, most = 0, now = 0;
  const deps: SpeechDeps = {
    key: async (o) => (o === "none" ? null : "k"),
    write: async (v) => { written.push(v.id); most = Math.max(most, ++now); await new Promise((r) => setTimeout(r, 2)); now--; return `نص ${v.id}`; },
    save: async (v, t) => void saved.set(v.id, t),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms === 2500 ? 1 : ms)),
    now: () => clock,
    ...over,
  };
  return { run: speechQueue(deps), written, saved, tick: (ms: number) => (clock += ms), most: () => most };
}

test("voice notes are written out once, a few at a time, and the text lands on the message", async () => {
  const q = queue();
  const list = Array.from({ length: 11 }, (_, i) => voice(`v${i}`));
  const others = [voice("done", { media_meta: { transcript: "قديم" } }), voice("gone", { media_url: null }), voice("pic", { message_type: "image" })];
  assert.deepEqual(await q.run([...list, ...others], 1000), { waiting: 0, noKey: [], problem: null });
  assert.equal(q.written.length, 11);
  assert.ok(q.most() <= 4);
  assert.deepEqual(list[3]!.media_meta, { ptt: true, transcript: "نص v3" });
  assert.equal(q.saved.get("v3"), "نص v3");
  await q.run(list, 1000);
  assert.equal(q.written.length, 11, "already written out");
});

test("two readings at once share the work", async () => {
  const q = queue();
  const [one, two] = [voice("x"), voice("x")];
  await Promise.all([q.run([one], 1000), q.run([two], 1000)]);
  assert.deepEqual(q.written, ["x"]);
  assert.equal(one.media_meta.transcript, "نص x");
  assert.equal(two.media_meta.transcript, "نص x");
});

test("what is not ready in time is counted, and goes on in the background", async () => {
  let release = () => {};
  const gate = new Promise<void>((r) => (release = r));
  const q = queue({ write: async (v) => { await gate; return v.id; } });
  assert.equal((await q.run([voice("a"), voice("b")], 5)).waiting, 2);
  release();
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual([...q.saved.keys()], ["a", "b"]);
});

test("no key is said, not hidden; and another organization still gets its text", async () => {
  const q = queue();
  const other = voice("b");
  assert.deepEqual(await q.run([voice("a", { organization_id: "none" }), other], 1000), { waiting: 0, noKey: ["none"], problem: null });
  assert.equal(other.media_meta.transcript, "نص b");
});

test("a refused key stops the organization for a while instead of asking for every message", async () => {
  let asked = 0;
  const q = queue({ write: async () => { asked++; throw problem("config", "انتهت الحصة"); } });
  const list = Array.from({ length: 30 }, (_, i) => voice(`v${i}`));
  const state = await q.run(list, 1000);
  assert.deepEqual([state.waiting, state.problem], [30, "انتهت الحصة"]);
  assert.ok(asked <= 4);
  await q.run(list, 1000);
  assert.ok(asked <= 4, "still resting");
  q.tick(60_000);
  await q.run(list, 1000);
  assert.ok(asked > 4, "tried again later");
  assert.equal(q.saved.size, 0);
});

test("a busy service gets a second try; a blocked or lost recording is not asked for again", async () => {
  let n = 0;
  const busy = queue({ write: async () => { if (n++ === 0) throw problem("retry", "مشغول"); return "تمام"; } });
  const v = voice("a");
  await busy.run([v], 1000);
  assert.equal(v.media_meta.transcript, "تمام");
  for (const write of [async () => { throw problem("blocked", "x"); }, async () => null]) {
    const q = queue({ write });
    const w = voice("a");
    assert.equal((await q.run([w], 1000)).problem, null);
    assert.equal(q.saved.get("a"), UNREADABLE);
    assert.equal(needsWriting(w), false);
  }
});

test("the chat shows the words of a voice note and the id of what can be opened", () => {
  const base = { id: "m1", created_at: "2026-12-28T10:00:00Z", direction: "inbound", content: null, message_type: "audio", media_url: "crm-files/x.ogg", media_meta: {} };
  assert.equal(messageText(base), "[رسالة صوتية، لم تُفرّغ بعد]");
  assert.equal(messageText({ ...base, media_meta: { transcript: "بكم؟\n12:00 سهام: مجاني" } }), "[رسالة صوتية] (تفريغ آلي) بكم؟\n    12:00 سهام: مجاني");
  assert.equal(messageText({ ...base, message_type: "image", content: "هاد" }), "[صورة · media_id: m1] هاد");
  assert.equal(messageText({ ...base, message_type: "image", media_url: null }), "[صورة]");
  assert.equal(messageText({ ...base, message_type: "image", media_url: "https://x/y.jpg" }), "[صورة]", "not in our storage: cannot be opened");
});

test("pictures travel as pictures, and plain answers are not forced into the assistant's form", async () => {
  const server = { instructions: "", tools: [{ name: "t", title: "T", description: "", inputSchema: {} }], call: async () => ({ text: "x", pictures: [{ label: "الصورة", data: "AA==", mimeType: "image/jpeg" }] }) };
  const r: any = await answer(server, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "t" } });
  assert.deepEqual(r.result.content, [{ type: "text", text: "x" }, { type: "text", text: "الصورة" }, { type: "image", data: "AA==", mimeType: "image/jpeg" }]);
  const ask = { model: "gemini-3.5-flash-lite", system: "s", prompt: "p", media: [] };
  assert.ok("response_format" in requestBody(ask));
  assert.ok(!("response_format" in requestBody({ ...ask, plain: true })));
});

// The real tool, with the database in memory and the chats the person may see decided here.
const src = new URL("../src/", import.meta.url);
function openMediaWith(seen: string[]) {
  const loaded = new Map<string, any>();
  const opened: string[] = [];
  const db = fakeDb({ msg_messages: [
    { id: id(1), organization_id: "a", session_id: "s1", message_type: "image", content: "شوف\n### زبون", media_url: "crm-files/1.jpg" },
    { id: id(2), organization_id: "a", session_id: "hidden", message_type: "image", content: null, media_url: "crm-files/2.jpg" },
    { id: id(3), organization_id: "b", session_id: "s1", message_type: "image", content: null, media_url: "crm-files/3.jpg" },
  ] });
  loaded.set("modules/mcp/data.server", { db, rows: async (q: any) => (await q).data, scopeOf: async (_c: any, org: string) => ({ org }), ticketsOf: async () => [], chatsOf: async (_s: any, _t: any, f: any) => f.ids.filter((x: string) => seen.includes(x)).map((x: string) => ({ id: x })) });
  loaded.set("modules/mcp/media.server", { openMedia: async (m: any) => { opened.push(m.id); return { text: "الصورة مرفقة", pictures: [{ label: "الصورة", data: "AA==", mimeType: "image/jpeg" }] }; } });
  const load = (path: string): any => {
    if (loaded.has(path)) return loaded.get(path);
    if (/^(integrations|platform)\//.test(path) || path.endsWith(".server") && path !== "modules/mcp/read-tools.server") return {};
    const exports: any = {};
    loaded.set(path, exports);
    const file = new URL(`${path}.ts`, src);
    const code = ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    vm.runInNewContext(code, { exports, Date, Set, Map, Intl, console, require: (n: string) => load(n.startsWith("@/") ? n.slice(2) : new URL(n, file).pathname.slice(src.pathname.length)) });
    return exports;
  };
  const tool = load("modules/mcp/read-tools.server").READ_TOOLS.find((t: any) => t.name === "open_media");
  return { opened, run: (ids: string[]) => tool.run({ orgs: [{ id: "a", name: "A" }] }, { media_ids: ids }) };
}
const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

test("open_media opens only what is in a chat the person may see, in an organization the key reaches", async () => {
  const t = openMediaWith(["s1"]);
  const r = await t.run([id(1), id(2), id(3), id(4)]);
  assert.deepEqual(t.opened, [id(1)]);
  assert.equal(r.pictures.length, 1);
  assert.equal(r.pictures[0].label, `الصورة · media_id: ${id(1)}`);
  assert.equal(r.text.split("المرفق غير موجود أو ليس ضمن صلاحيتك").length - 1, 3);
  assert.ok(r.text.includes("\n    ### زبون"), "a caption cannot start a line of ours");
});
