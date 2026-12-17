import test from "node:test";
import assert from "node:assert/strict";
import { readMessageText } from "../src/modules/channels/whatsapp/message-text";

test("plain and wrapped texts are read", () => {
  assert.equal(readMessageText({ conversation: "مرحبا" }).text, "مرحبا");
  assert.equal(readMessageText({ ephemeralMessage: { message: { extendedTextMessage: { text: "hi" } } } }).text, "hi");
  assert.equal(readMessageText({ viewOnceMessageV2: { message: { imageMessage: { caption: "cap" } } } }).text, "cap");
});
test("kinds without text get a label, not an empty bubble", () => {
  assert.match(readMessageText({ locationMessage: { name: "عيادة" } }).text, /موقع/);
  assert.match(readMessageText({ contactMessage: { displayName: "علي" } }).text, /علي/);
  assert.match(readMessageText({ buttonsMessage: { contentText: "اختر" } }).text, /اختر/);
  assert.match(readMessageText({ somethingNew: {} }).text, /غير مدعومة/);
});
test("technical messages are ignored, media is kept", () => {
  assert.equal(readMessageText({ protocolMessage: { type: 0 } }).ignore, true);
  assert.equal(readMessageText({ senderKeyDistributionMessage: {} }).ignore, true);
  assert.equal(readMessageText({ videoMessage: {} }).ignore, false);
});

test("a known but unshowable kind gets its own label, an unknown one keeps its name", () => {
  const album = readMessageText({ albumMessage: { expectedImageCount: 3 } });
  assert.match(album.text, /ألبوم/);
  assert.equal(album.rawKind, "albumMessage");
  const odd = readMessageText({ somethingNew: {} });
  assert.match(odd.text, /غير مدعومة/);
  assert.equal(odd.rawKind, "somethingNew");
});
