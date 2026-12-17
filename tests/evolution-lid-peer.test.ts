import test from "node:test";
import assert from "node:assert/strict";
import { normalizeEvolutionWebhook } from "../src/modules/channels/whatsapp/evolution.webhook.ts";

const hook = (key: any) => normalizeEvolutionWebhook({ event: "MESSAGES_UPSERT", instance: "i1", data: { key: { id: "A1", ...key }, message: { conversation: "تمام" } } }) as any;

test("a phone-sent message under the real number carries the customer's hidden id", () => {
  const m = hook({ remoteJid: "905558899445@s.whatsapp.net", fromMe: true, remoteJidAlt: "150706174582835@lid" }).events[0].message;
  assert.equal(m.lidPeer, "150706174582835@lid");
  assert.equal(m.fromMe, true);
});

test("no hidden id → nothing changes; a hidden-id chat has no lidPeer", () => {
  assert.equal(hook({ remoteJid: "905558899445@s.whatsapp.net", fromMe: true }).events[0].message.lidPeer, undefined);
  assert.equal(hook({ remoteJid: "150706174582835@lid", fromMe: true }).events[0].message.lidPeer, undefined);
});
