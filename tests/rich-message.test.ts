import test from "node:test";
import assert from "node:assert/strict";
import { readMessageText } from "../src/modules/channels/whatsapp/message-text.ts";
import { asRich, mapTiles } from "../src/modules/messaging/rich.ts";

test("location, contact and poll come back as data as well as text", () => {
  const loc = readMessageText({ locationMessage: { degreesLatitude: 37.0385585, degreesLongitude: 37.3303169, name: "العيادة" } });
  assert.deepEqual(loc.rich, { kind: "location", lat: 37.0385585, lng: 37.3303169, name: "العيادة", address: undefined, live: false });
  assert.match(loc.text, /maps\.google/);
  const c = readMessageText({ contactMessage: { displayName: "Nazmi", vcard: "BEGIN:VCARD\nFN:Nazmi\nTEL;type=CELL:+90 555 111 22 33\nEND:VCARD" } });
  assert.deepEqual(c.rich, { kind: "contacts", items: [{ name: "Nazmi", phones: ["+90 555 111 22 33"] }] });
  const p = readMessageText({ pollCreationMessage: { name: "متى؟", options: [{ optionName: "غداً" }, { optionName: "بعد غد" }] } });
  assert.deepEqual(p.rich, { kind: "poll", question: "متى؟", options: ["غداً", "بعد غد"] });
});

test("buttons/list become a card; plain text and media have no rich", () => {
  const b = readMessageText({ buttonsMessage: { contentText: "اختر", buttons: [{ buttonText: { displayText: "نعم" } }] } });
  assert.deepEqual(b.rich, { kind: "card", icon: "", title: "اختر", lines: [], buttons: ["نعم"] });
  assert.equal(readMessageText({ conversation: "مرحبا" }).rich, undefined);
  assert.equal(readMessageText({ imageMessage: {} }).rich, undefined);
});

test("stored data is checked before drawing; bad coordinates are refused", () => {
  assert.equal(asRich({ kind: "location", lat: 99, lng: 0 }), null);
  assert.equal(asRich({ kind: "location", lat: "x", lng: 0 }), null);
  assert.equal(asRich(null), null);
  assert.equal(asRich({ kind: "poll", question: "؟", options: ["a", 3] })?.kind, "poll");
});

test("map tiles cover the picture and put the point at its centre", () => {
  const tiles = mapTiles(37.0385585, 37.3303169, 260, 150);
  assert.ok(tiles.length >= 1 && tiles.length <= 6);
  assert.ok(Math.min(...tiles.map((t) => t.left)) <= 0 && Math.max(...tiles.map((t) => t.left)) + 256 >= 260);
  assert.ok(Math.min(...tiles.map((t) => t.top)) <= 0 && Math.max(...tiles.map((t) => t.top)) + 256 >= 150);
  assert.ok(tiles.every((t) => /^https:\/\/tile\.openstreetmap\.org\/16\/\d+\/\d+\.png$/.test(t.url)));
});
