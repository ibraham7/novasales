import { test } from "node:test";
import assert from "node:assert/strict";
import { shouldClearOnPhoneRead } from "../src/modules/channels/whatsapp/read-rules";
import { shouldMarkRead } from "../src/hooks/mark-read-rule";

test("phone read clears only the latest incoming message", () => {
  assert.equal(shouldClearOnPhoneRead({ readMessageId: "b", latestInboundId: "b" }), true);
  assert.equal(shouldClearOnPhoneRead({ readMessageId: "a", latestInboundId: "b" }), false);
  assert.equal(shouldClearOnPhoneRead({ readMessageId: "a", latestInboundId: null }), false);
});

test("a chat is marked read only when it has unread, is visible and has ids", () => {
  assert.equal(shouldMarkRead({ unread: 2, visible: true, ids: ["x"] }), true);
  assert.equal(shouldMarkRead({ unread: 2, visible: false, ids: ["x"] }), false);
  assert.equal(shouldMarkRead({ unread: 0, visible: true, ids: ["x"] }), false);
  assert.equal(shouldMarkRead({ unread: 2, visible: true, ids: [] }), false);
});
