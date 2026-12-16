import { test } from "node:test";
import assert from "node:assert/strict";
import { incomingPreview, NOTIFICATION_TYPES } from "../src/modules/notifications/types";

test("a customer message shows its text, or a label for media", () => {
  assert.equal(incomingPreview("مرحبا", null), "مرحبا");
  assert.equal(incomingPreview("", "image"), "🖼️ صورة");
  assert.equal(incomingPreview(null, "audio"), "🎤 رسالة صوتية");
  assert.equal(incomingPreview("  ", "document"), "📎 ملف");
  assert.equal(incomingPreview("", null), "رسالة جديدة");
  assert.ok(incomingPreview("x".repeat(500), null).length <= 120);
});

test("the new notification kind is registered", () => {
  assert.ok("message_in" in NOTIFICATION_TYPES);
});

import { clip, safeIconUrl } from "../src/modules/notifications/types";

test("clip keeps up to three lines only when asked", () => {
  assert.equal(clip("a\n b  \n\nc", 100), "a b c");
  assert.equal(clip("a\n b  \n\nc", 100, { keepLines: true }), "a\nb\nc");
  assert.equal(clip("1\n2\n3\n4", 100, { keepLines: true }), "1\n2\n3");
});

test("only a plain https address is accepted as the notification picture", () => {
  assert.equal(safeIconUrl("https://x.supabase.co/a.jpg?t=1"), "https://x.supabase.co/a.jpg?t=1");
  assert.equal(safeIconUrl("http://x.co/a.jpg"), undefined);
  assert.equal(safeIconUrl("javascript:alert(1)"), undefined);
  assert.equal(safeIconUrl(null), undefined);
});
