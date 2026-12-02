import { test } from "node:test";
import assert from "node:assert/strict";
import { chatsWithoutTicket, isWhatsappPeer, peerDigits } from "../src/modules/channels/whatsapp/chats-without-ticket.ts";

const s = (id: string, peer: string | null, at: string | null, account: string | null = "a1") => ({ id, channel_account_id: account, peer_identifier: peer, last_message_at: at });

test("only WhatsApp chats of a connected account that have no ticket are picked, newest first", () => {
  const rows = [
    s("1", "905051574966@s.whatsapp.net", "2026-12-02T10:00:00Z"),
    s("2", "905321234567@s.whatsapp.net", "2026-12-02T12:00:00Z"),
    s("3", "170110887133322@lid", "2026-12-02T11:00:00Z"),
    s("4", "17841400000000000", "2026-12-02T13:00:00Z"),
    s("5", "905000000000@s.whatsapp.net", "2026-12-02T14:00:00Z", null),
  ];
  const picked = chatsWithoutTicket(rows, new Set(["1"]));
  assert.deepEqual(picked.map((r) => r.id), ["2", "3"]);
});

test("peer helpers", () => {
  assert.equal(isWhatsappPeer("905051574966@s.whatsapp.net"), true);
  assert.equal(isWhatsappPeer("25241858375722@lid"), true);
  assert.equal(isWhatsappPeer("group@g.us"), false);
  assert.equal(isWhatsappPeer(null), false);
  assert.equal(peerDigits("905051574966@s.whatsapp.net"), "905051574966");
});
