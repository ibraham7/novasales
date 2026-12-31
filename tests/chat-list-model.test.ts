import { test } from "node:test";
import assert from "node:assert/strict";
import { listPage, passesFilter, pinnedFirst, type ChatMetaMap } from "../src/modules/messaging/chat-list-model.ts";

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

test("the filter, the pins and the numbers cover every chat, not only the ones sent", () => {
  const many = Array.from({ length: 500 }, (_, i) => ({ id: `c${i}`, unread_count: i === 450 ? 4 : 0, owner_agent_id: i % 5 === 0 ? "dina" : i === 499 ? null : "siham", owner_name: i % 5 === 0 ? "دينا" : "سهام" }));
  const mine: ChatMetaMap = {
    c480: { pinned: true, muted: false, markedUnread: false, labelIds: ["L1"] },
    c460: { pinned: false, muted: false, markedUnread: true, labelIds: [] },
    gone: { pinned: true, muted: false, markedUnread: true, labelIds: ["L1"] },
  };
  const page = (want: object) => listPage(many, mine, { filter: "all", owner: "all", limit: 200, ...want });
  const all = page({});
  assert.equal(all.rows.length, 200);
  assert.deepEqual(all.rows.slice(0, 3).map((c) => c.id), ["c480", "c0", "c1"], "a pinned old chat is on top");
  assert.equal(all.matching, 500);
  assert.deepEqual(all.counts, {
    total: 500, unreadChats: 2, unreadMessages: 4, labels: { L1: 1 },
    owners: [{ id: "dina", name: "دينا", count: 100 }, { id: "siham", name: "سهام", count: 399 }, { id: "none", name: "سهام", count: 1 }],
  });
  assert.deepEqual(page({ filter: "unread" }).rows.map((c) => c.id), ["c450", "c460"]);
  assert.deepEqual(page({ owner: "none" }).rows.map((c) => c.id), ["c499"]);
  const dina = page({ owner: "dina", limit: 60 });
  assert.equal(dina.rows.length, 60);
  assert.equal(dina.matching, 100);
  assert.deepEqual(dina.counts, all.counts, "the numbers do not depend on the filter");
  assert.equal(page({ limit: 3000 }).rows.length, 500);
});

test("a chat with two tickets is listed and counted once", () => {
  const twice = [{ id: "a", unread_count: 2, owner_agent_id: "x", owner_name: "س" }, { id: "a", unread_count: 2, owner_agent_id: "y", owner_name: "ص" }];
  const { rows, counts } = listPage(twice, {}, { filter: "all", owner: "all", limit: 200 });
  assert.equal(rows.length, 1);
  assert.equal(counts.total, 1);
  assert.equal(counts.unreadMessages, 2);
});
