import { test } from "node:test";
import assert from "node:assert/strict";
import { continuesGroup, countCopies, createLinkKeeper, replyPreview, splitLinks, withPending, type PendingRow } from "../src/modules/messaging/chat-view-model.ts";

const row = (id: string, content: string, extra = {}) => ({ id, content, from_me: true, status: "sent", created_at: "2026-01-05T10:00:00Z", message_type: "text", ...extra });
const pending = (id: string, content: string, copiesBefore: number, status = "sending"): PendingRow => ({ ...row(id, content), status, copiesBefore });

test("a message on its way disappears once its saved copy is in the chat", () => {
  assert.deepEqual(withPending([], [pending("p1", "hi", 0)]).map((m) => m.id), ["p1"]);
  assert.deepEqual(withPending([row("a", "hi")], [pending("p1", "hi", 0)]).map((m) => m.id), ["a"]);
});

test("an older message with the same text does not hide the new one", () => {
  const old = row("a", "تمام");
  assert.equal(countCopies(pending("p1", "تمام", 0), [old]), 1);
  assert.deepEqual(withPending([old], [pending("p1", "تمام", 1)]).map((m) => m.id), ["a", "p1"]);
  assert.deepEqual(withPending([old, row("b", "تمام")], [pending("p1", "تمام", 1)]).map((m) => m.id), ["a", "b"]);
  assert.equal(withPending([row("c", "تمام", { from_me: false })], [pending("p1", "تمام", 0)]).length, 2);
});

test("the same text sent twice quickly: each waits for its own copy", () => {
  const first = pending("p1", "ok", 0);
  const second = pending("p2", "ok", countCopies(row("p2", "ok"), [], [first]));
  assert.equal(second.copiesBefore, 1);
  assert.deepEqual(withPending([row("a", "ok")], [first, second]).map((m) => m.id), ["a", "p2"]);
});

test("a failed message stays, to be tried again", () => {
  assert.equal(withPending([row("a", "hi")], [pending("p1", "hi", 0, "failed")]).length, 2);
});

test("bubbles group by side, day and time", () => {
  const a = row("a", "1");
  assert.equal(continuesGroup(undefined, a), false);
  assert.equal(continuesGroup(a, row("b", "2", { created_at: "2026-01-05T10:03:00Z" })), true);
  assert.equal(continuesGroup(a, row("b", "2", { created_at: "2026-01-05T10:06:00Z" })), false);
  assert.equal(continuesGroup(a, row("b", "2", { from_me: false })), false);
});

test("only web links become links, without the punctuation after them", () => {
  assert.deepEqual(splitLinks("شوف https://a.com/x?y=1، وwww.b.com."), [
    { text: "شوف " }, { text: "https://a.com/x?y=1", href: "https://a.com/x?y=1" }, { text: "، و" }, { text: "www.b.com", href: "https://www.b.com" }, { text: "." },
  ]);
  assert.deepEqual(splitLinks("javascript:alert(1) a.b"), [{ text: "javascript:alert(1) a.b" }]);
});

test("a file keeps its address while the address is still good", () => {
  let now = 0;
  const keep = createLinkKeeper(() => now);
  const load = (token: string, path = "f") => keep([{ id: "a", media_url: `https://s/${path}?token=${token}` }])[0].media_url;
  assert.equal(load("1"), "https://s/f?token=1");
  assert.equal(load("2"), "https://s/f?token=1");
  assert.equal(load("3", "g"), "https://s/g?token=3");
  now = 46 * 60_000;
  assert.equal(load("4", "g"), "https://s/g?token=4");
});

test("a reply says what it answers", () => {
  assert.equal(replyPreview({ content: "مرحبا" }), "مرحبا");
  assert.equal(replyPreview({ message_type: "audio" }), "🎙️ رسالة صوتية");
});
