import { test } from "node:test";
import assert from "node:assert/strict";
import { automaticTarget } from "../src/modules/channels/whatsapp/recipient.ts";

test("an automatic message goes to the phone number, or to the full hidden id when the customer's chat is a hidden one", () => {
  assert.deepEqual(automaticTarget("905066903027", false), { jid: "905066903027@s.whatsapp.net", number: "905066903027" });
  assert.deepEqual(automaticTarget("25241858375722", true), { jid: "25241858375722@lid", number: "25241858375722@lid" });
});
