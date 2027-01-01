import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeDb } from "./helpers/fake-db.ts";
import { isSessionGone, phoneDigits, recordAfterJoin, rejoinSameNumber, removeNumber, stillLinked, type JoinTools } from "../src/modules/channels/whatsapp/same-number.ts";

const PHONE = "900000000001";
const row = (id: string, o: any = {}) => ({ id, organization_id: "o1", status: "disconnected", meta: {}, owner_user_id: "u1", created_at: "2026-11-01T00:00:00Z", ...o });
const fresh = (o: any = {}) => row("new", { status: "connected", created_at: "2027-01-01T00:00:00Z", ...o });

function world(rows: any[], answer: (args: any) => any = () => ({ data: { chats_moved: 1 }, error: null })) {
  const db = fakeDb({ msg_channel_accounts: rows, msg_sessions: [] }) as any;
  const joins: any[] = [];
  db.rpc = async (name: string, args: any) => {
    joins.push([name, args.p_keep, args.p_drop, args.p_take_link, args.p_owner]);
    return answer(args);
  };
  return { db, joins };
}
const tools = (o: Partial<JoinTools> = {}): JoinTools & { forgot: string[] } => {
  const forgot: string[] = [];
  return { isAlive: async () => true, isAgent: async () => false, forget: (id) => forgot.push(id), forgot, ...o };
};

test("the phone is read from any of the engine's forms", () => {
  assert.equal(phoneDigits("900000000001@s.whatsapp.net"), PHONE);
  assert.equal(phoneDigits("900000000001:12@s.whatsapp.net"), PHONE);
  assert.equal(phoneDigits("+900 000 000 001"), PHONE);
  for (const bad of [null, undefined, "", "abc", "123", 5]) assert.equal(phoneDigits(bad), null);
});

test("an unlinked number that comes back through a new session goes back to its old record", async () => {
  const { db, joins } = world([row("old", { meta: { phone: PHONE } }), fresh()]);
  const t = tools();
  assert.deepEqual(await rejoinSameNumber(db, "o1", "new", PHONE, t), { accountId: "old", rejoined: true });
  assert.deepEqual(joins, [["wa_join_numbers", "old", "new", true, null]]);
  assert.deepEqual(t.forgot.sort(), ["new", "old"]);
});

test("so does a deleted one", async () => {
  const { db, joins } = world([row("old", { status: "removed", meta: { phone: PHONE } }), fresh()]);
  assert.equal((await rejoinSameNumber(db, "o1", "new", PHONE, tools())).accountId, "old");
  assert.equal(joins.length, 1);
});

test("the phone is kept on the record the first time it connects", async () => {
  const { db, joins } = world([fresh({ meta: { other: 1 } })]);
  assert.deepEqual(await rejoinSameNumber(db, "o1", "new", PHONE, tools()), { accountId: "new", rejoined: false });
  assert.deepEqual(db.tables.msg_channel_accounts[0].meta, { other: 1, phone: PHONE });
  assert.equal(joins.length, 0);
});

test("another number, another organization, or an unknown phone joins nothing", async () => {
  for (const [other, phone] of [
    [row("x", { meta: { phone: "900000000002" } }), PHONE],
    [row("x", { organization_id: "o2", meta: { phone: PHONE } }), PHONE],
    [row("x", { meta: {} }), PHONE],
    [row("x", { meta: {} }), null],
  ] as const) {
    const { db, joins } = world([other, fresh()]);
    assert.deepEqual(await rejoinSameNumber(db, "o1", "new", phone, tools()), { accountId: "new", rejoined: false });
    assert.equal(joins.length, 0);
  }
});

test("a number linked twice and really live on both is left alone; one that only says «connected» is not", async () => {
  const rows = () => [row("old", { status: "connected", meta: { phone: PHONE } }), fresh()];
  const live = world(rows());
  assert.equal((await rejoinSameNumber(live.db, "o1", "new", PHONE, tools())).rejoined, false);
  const moment = world([row("old", { status: "connecting", meta: { phone: PHONE } }), fresh()]);
  assert.equal((await rejoinSameNumber(moment.db, "o1", "new", PHONE, tools())).rejoined, false, "a short drop of a live session is not an unlink");
  const dead = world(rows());
  assert.equal((await rejoinSameNumber(dead.db, "o1", "new", PHONE, tools({ isAlive: async () => false }))).accountId, "old");
});

test("several old records of the number: the oldest takes the link, the others hand over their chats", async () => {
  const { db, joins } = world([row("mid", { meta: { phone: PHONE }, created_at: "2026-12-01T00:00:00Z" }), row("old", { meta: { phone: PHONE } }), fresh()]);
  assert.equal((await rejoinSameNumber(db, "o1", "new", PHONE, tools())).accountId, "old");
  assert.deepEqual(joins.map((j) => j.slice(1, 4)), [["old", "new", true], ["old", "mid", false]]);
});

test("a sales agent who links the number becomes its owner; a manager does not", async () => {
  const rows = () => [row("old", { meta: { phone: PHONE } }), fresh({ owner_user_id: "u2" })];
  const agent = world(rows());
  await rejoinSameNumber(agent.db, "o1", "new", PHONE, tools({ isAgent: async () => true }));
  assert.equal(agent.joins[0][4], "u2");
  const manager = world(rows());
  await rejoinSameNumber(manager.db, "o1", "new", PHONE, tools());
  assert.equal(manager.joins[0][4], null);
});

test("when the join fails (SQL file not run yet) the number keeps working as a separate record", async () => {
  const { db } = world([row("old", { meta: { phone: PHONE } }), fresh()], () => ({ data: null, error: { message: "no such function" } }));
  const t = tools();
  assert.deepEqual(await rejoinSameNumber(db, "o1", "new", PHONE, t), { accountId: "new", rejoined: false });
  assert.deepEqual(t.forgot, []);
});

test("only a clear «no such session» counts as gone", () => {
  assert.equal(isSessionGone(new Error("Evolution API خطأ 404: The \"x\" instance does not exist")), true);
  assert.equal(isSessionGone(new Error("Evolution API لم يستجب في الوقت المحدد")), false);
  assert.equal(isSessionGone(new Error("Evolution API خطأ 500")), false);
});

test("a session waiting for its QR code is not linked any more; a short drop is", () => {
  assert.equal(stillLinked("connecting", true), false);
  assert.equal(stillLinked("connecting", false), true);
  assert.equal(stillLinked("connected", true), true);
  assert.equal(stillLinked("unknown", false), true);
  assert.equal(stillLinked("disconnected", false), false);
});

test("a screen that still asks about the new session finds the record that took it over", async () => {
  const rows = [row("old", { meta: { phone: PHONE, joined: ["new"] } })];
  assert.equal(recordAfterJoin(rows, "new"), "old");
  assert.equal(recordAfterJoin(rows, "else"), null);
  const { db, joins } = world(rows);
  assert.deepEqual(await rejoinSameNumber(db, "o1", "new", PHONE, tools()), { accountId: "old", rejoined: true });
  assert.equal(joins.length, 0);
});

test("deleting a number never deletes its chats", async () => {
  const withChats = fakeDb({ msg_channel_accounts: [row("a")], msg_sessions: [{ id: "s", channel_account_id: "a" }] }) as any;
  assert.deepEqual(await removeNumber(withChats, "o1", "a"), { kept: true });
  assert.equal(withChats.tables.msg_channel_accounts[0].status, "removed");
  assert.equal(withChats.tables.msg_sessions.length, 1);

  const linkedBefore = fakeDb({ msg_channel_accounts: [row("a", { meta: { phone: PHONE } })], msg_sessions: [] }) as any;
  assert.deepEqual(await removeNumber(linkedBefore, "o1", "a"), { kept: true }, "its first message may be arriving right now");

  const empty = fakeDb({ msg_channel_accounts: [row("a"), row("b", { organization_id: "o2" })], msg_sessions: [] }) as any;
  assert.deepEqual(await removeNumber(empty, "o1", "a"), { kept: false });
  await assert.rejects(removeNumber(empty, "o1", "b"));
  assert.deepEqual(empty.tables.msg_channel_accounts.map((r: any) => [r.id, r.status]), [["b", "disconnected"]], "another organization's number is not touched");
});
