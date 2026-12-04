import { test } from "node:test";
import assert from "node:assert/strict";
import { passesFilter, pinnedFirst, type ChatMetaMap } from "../src/modules/messaging/chat-list-model.ts";

const meta: ChatMetaMap = {
  a: { pinned: false, muted: false, markedUnread: false, labelIds: ["L1"] },
  b: { pinned: true, muted: false, markedUnread: true, labelIds: [] },
  c: { pinned: true, muted: true, markedUnread: false, labelIds: ["L1", "L2"] },
};
const chats = [{ id: "a", unread_count: 0 }, { id: "b", unread_count: 0 }, { id: "c", unread_count: 3 }, { id: "d", unread_count: 0 }];

test("filters: all shows everything; unread counts real unread and chats I marked unread; a list shows only its chats", () => {
  const ids = (f: any) => chats.filter((c) => passesFilter(c, meta, f)).map((c) => c.id);
  assert.deepEqual(ids("all"), ["a", "b", "c", "d"]);
  assert.deepEqual(ids("unread"), ["b", "c"]);
  assert.deepEqual(ids("label:L1"), ["a", "c"]);
  assert.deepEqual(ids("label:L2"), ["c"]);
  assert.deepEqual(ids("label:nope"), []);
});

test("pinned chats come first, everything else keeps its order, and the input list is not changed", () => {
  const before = chats.map((c) => c.id);
  assert.deepEqual(pinnedFirst(chats, meta).map((c) => c.id), ["b", "c", "a", "d"]);
  assert.deepEqual(chats.map((c) => c.id), before);
  assert.deepEqual(pinnedFirst(chats, {}).map((c) => c.id), before);
});
