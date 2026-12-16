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
