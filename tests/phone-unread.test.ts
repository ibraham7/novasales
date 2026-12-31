import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { fakeDb } from "./helpers/fake-db.ts";
import { lastOnWhatsApp } from "../src/modules/messaging/phone-unread.ts";
import { markChatUnread } from "../src/modules/channels/whatsapp/evolution-http.ts";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

/** Stands in for Evolution: answers by path and keeps what it was asked. */
function evolution(answers: Record<string, () => { status?: number; body: unknown }>) {
  process.env.EVOLUTION_API_URL = "http://evolution.test";
  process.env.EVOLUTION_API_KEY = "test";
  const calls: { path: string; body: any }[] = [];
  globalThis.fetch = (async (url: any, init: any) => {
    const path = new URL(String(url)).pathname;
    calls.push({ path, body: JSON.parse(init.body) });
    const a = answers[path.split("/")[2]!]!();
    return new Response(JSON.stringify(a.body), { status: a.status ?? 200 });
  }) as typeof fetch;
  return calls;
}
const last = { key: { id: "A1", remoteJid: "900000000001@s.whatsapp.net", fromMe: false }, at: 1_790_000_000 };

test("the last message that is really on WhatsApp is chosen, with its time in seconds", async () => {
  const row = (id: string, minute: number, more = {}) => ({ id, organization_id: "o", session_id: "s", external_id: id, direction: "inbound", status: "received", is_internal: false, created_at: `2026-12-01T10:0${minute}:30.900Z`, ...more });
  const db = fakeDb({ msg_messages: [
    row("other org", 9, { organization_id: "z" }), row("other chat", 8, { session_id: "x" }), row("gone", 7, { status: "deleted" }), row("none", 6, { external_id: null }),
    row("note", 5, { is_internal: true }), row("failed", 4, { direction: "outbound", status: "failed" }), row("sent", 3, { direction: "outbound", status: "sent" }), row("old", 1),
  ] });
  assert.deepEqual(await lastOnWhatsApp(db, "o", { id: "s", peer_identifier: "p@s.whatsapp.net" }), { key: { id: "sent", remoteJid: "p@s.whatsapp.net", fromMe: true }, at: Date.parse("2026-12-01T10:03:30Z") / 1000 });
  assert.equal(await lastOnWhatsApp(db, "o", { id: "empty", peer_identifier: "p" }), null);
});

test("Evolution's own copy of the message is used, and only the unread mark is asked for", async () => {
  const calls = evolution({
    findMessages: () => ({ body: { messages: { records: [{ key: { id: "A1", remoteJid: "77@lid", fromMe: false }, messageTimestamp: 1_790_000_005 }] } } }),
    markChatUnread: () => ({ status: 201, body: { markedChatUnread: true } }),
  });
  await markChatUnread("my number", last);
  assert.deepEqual(calls.map((c) => c.path), ["/chat/findMessages/my%20number", "/chat/markChatUnread/my%20number"]);
  assert.deepEqual(calls[1]!.body, { lastMessage: { key: { id: "A1", remoteJid: "77@lid", fromMe: false }, messageTimestamp: 1_790_000_005 }, chat: "77@lid" });
});

test("without a copy there, ours is used; another message is never taken for it", async () => {
  for (const body of [{ messages: { records: [] } }, [], { messages: { records: [{ key: { id: "B2", remoteJid: "x@lid" }, messageTimestamp: 5 }] } }]) {
    const calls = evolution({ findMessages: () => ({ body }), markChatUnread: () => ({ body: {} }) });
    await markChatUnread("n", last);
    assert.deepEqual(calls[1]!.body, { lastMessage: { key: last.key, messageTimestamp: last.at }, chat: last.key.remoteJid });
  }
  const calls = evolution({ findMessages: () => ({ status: 400, body: {} }), markChatUnread: () => ({ body: {} }) });
  await markChatUnread("n", last);
  assert.equal(calls.length, 2);
});

test("a refusal is reported and not repeated", async () => {
  const calls = evolution({ findMessages: () => ({ body: [] }), markChatUnread: () => ({ status: 500, body: { message: "Connection Closed" } }) });
  await assert.rejects(markChatUnread("n", last), /Connection Closed/);
  assert.equal(calls.filter((c) => c.path.includes("markChatUnread")).length, 1);
});
