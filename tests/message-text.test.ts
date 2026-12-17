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

test("a known kind gets its own rendering, an unknown one keeps its name", () => {
  const album = readMessageText({ albumMessage: { expectedImageCount: 3 } });
  assert.match(album.text, /ألبوم/);
  assert.equal(album.rawKind, undefined);
  const odd = readMessageText({ somethingNew: {} });
  assert.match(odd.text, /غير مدعومة/);
  assert.equal(odd.rawKind, "somethingNew");
});

test("every kind that carries data is shown with its data", () => {
  const loc = readMessageText({ locationMessage: { degreesLatitude: 41.01, degreesLongitude: 28.97, name: "العيادة", address: "إسطنبول" } }).text;
  assert.match(loc, /العيادة/);
  assert.match(loc, /maps\.google\.com\/\?q=41\.01,28\.97/);
  const card = readMessageText({ contactMessage: { displayName: "علي", vcard: "BEGIN:VCARD\nFN:علي\nTEL;type=CELL:+905551112233\nEND:VCARD" } }).text;
  assert.match(card, /\+905551112233/);
  assert.match(readMessageText({ pollCreationMessage: { name: "متى؟", options: [{ optionName: "صباحاً" }, { optionName: "مساءً" }] } }).text, /• مساءً/);
  assert.match(readMessageText({ listMessage: { title: "الأقسام", sections: [{ rows: [{ title: "أسنان" }] }] } }).text, /• أسنان/);
  assert.match(readMessageText({ interactiveMessage: { body: { text: "اختر" }, nativeFlowMessage: { buttons: [{ buttonParamsJson: '{"display_text":"حجز"}' }] } } }).text, /▫️ حجز/);
  assert.match(readMessageText({ groupInviteMessage: { groupName: "فريق" } }).text, /فريق/);
  assert.match(readMessageText({ callLogMesssage: { isVideo: false, callOutcome: "MISSED" } }).text, /فائتة/);
  assert.match(readMessageText({ albumMessage: { expectedImageCount: 3 } }).text, /3/);
  assert.match(readMessageText({ orderMessage: { itemCount: 2, totalAmount1000: 50000, totalCurrencyCode: "USD" } }).text, /50 USD/);
  assert.equal(readMessageText({ stickerMessage: {} }).text, "");
});
