import { test } from "node:test";
import assert from "node:assert/strict";
import { chooseSenders, senderIds, takeTurns } from "../src/modules/campaigns/senders-core.ts";

const numbers = [{ id: "dina", ownerUserId: "u-dina" }, { id: "siham", ownerUserId: "u-siham" }];
const chat = (contactId: string, accountId: string, at: string) => ({ contactId, accountId, at });

test("everyone is written to by the number they already talk to", () => {
  const got = chooseSenders(["a", "b", "c", "d"], numbers, [chat("a", "siham", "2026-01-01"), chat("b", "dina", "2026-01-01"), chat("c", "dina", "2026-02-01"), chat("c", "siham", "2026-01-01"), chat("d", "dina", "2026-02-01"), chat("d", "siham", "2026-01-01")], new Map([["d", "u-siham"]]));
  assert.equal(got.get("a")!.accountId, "siham");
  assert.equal(got.get("b")!.accountId, "dina");
  assert.equal(got.get("c")!.accountId, "dina", "two chats, no ticket: the latest");
  assert.equal(got.get("d")!.accountId, "siham", "two chats: the agent who has the ticket");
});

test("without a chat: the ticket's agent, and the rest are shared equally", () => {
  const got = chooseSenders(["t", "1", "2", "3", "4"], numbers, [chat("1", "another number", "2026-01-01")], new Map([["t", "u-siham"], ["2", "someone else"]]));
  assert.deepEqual(got.get("t"), { accountId: "siham", why: "agent" });
  assert.deepEqual(["1", "2", "3", "4"].map((id) => got.get(id)!.accountId), ["dina", "siham", "dina", "siham"]);
  assert.equal(got.size, 5);
  assert.equal(chooseSenders(["1"], [], [], new Map()).size, 0);
});

test("a campaign of one number stays as it was", () => {
  assert.deepEqual(senderIds({ channel_account_id: "x", audience_filter: { contact_ids: ["c"] } }), ["x"]);
  assert.deepEqual(senderIds({ channel_account_id: "x", audience_filter: null }), ["x"]);
  assert.deepEqual(senderIds({ channel_account_id: "x", audience_filter: { send_from: ["x", "y"] } }), ["x", "y"]);
});

test("the messages of a minute alternate between the numbers", () => {
  assert.deepEqual(takeTurns([[1, 2, 3, 4], [10]], 4), [1, 10, 2, 3]);
  assert.deepEqual(takeTurns([[], []], 4), []);
});
