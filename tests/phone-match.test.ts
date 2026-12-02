import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanPhoneDigits, looksLikeHiddenId, phoneTail, uniqueContact } from "../src/modules/crm/phone-match.ts";

test("every way of typing the same Turkish number ends with the same nine digits; 00 is dropped", () => {
  const typed = ["+90 505 157 49 66", "0505 157 49 66", "00905051574966", "905051574966", "505-157-49-66"];
  assert.equal(cleanPhoneDigits("00905051574966"), "905051574966");
  assert.equal(new Set(typed.map((t) => phoneTail(cleanPhoneDigits(t)))).size, 1, "all the same tail");
  assert.equal(phoneTail("905051574966"), "051574966");
});

test("a short number and a hidden WhatsApp id are never matched by their tail", () => {
  assert.equal(phoneTail("12345"), null);
  assert.equal(looksLikeHiddenId("170110887133322"), true);
  assert.equal(phoneTail("170110887133322"), null);
  assert.equal(looksLikeHiddenId("905051574966"), false);
});

test("the tail decides only when it points to ONE customer", () => {
  assert.equal(uniqueContact([{ contact_id: "c1", identifier: "05051574966" }, { contact_id: "c1", identifier: "905051574966" }]), "c1");
  assert.equal(uniqueContact([{ contact_id: "c1", identifier: "05051574966" }, { contact_id: "c2", identifier: "905051574966" }]), null);
  assert.equal(uniqueContact([]), null);
  assert.equal(uniqueContact([{ contact_id: "c9", identifier: "170110887133322" }]), null, "a hidden id is ignored");
});
