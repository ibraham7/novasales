import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeDb } from "./helpers/fake-db.ts";
import { findChat, findCustomer, identityOf, idsFromHistoryRecord, joinChats, joinCustomers, pickKeeper, rememberIds } from "../src/modules/channels/whatsapp/conversation-identity.ts";

const ORG = "o1";
const ACC = "acc1";
const PHONE = "905558899445";
const LID = "150706174582835";
const point = (contact: string, identifier: string, primary = true) => ({ organization_id: ORG, contact_id: contact, channel_type: "whatsapp", identifier, is_primary: primary });
const chat = (id: string, peer: string, created: string, extra: any = {}) => ({ id, organization_id: ORG, channel_account_id: ACC, peer_identifier: peer, created_at: created, last_message_at: created, unread_count: 0, ...extra });
const msg = (id: string, session: string, direction: string) => ({ id, organization_id: ORG, session_id: session, direction });

/** The «merge tickets» database routine, as far as these tests need it: numbers move, the dropped card goes, its ticket is archived. */
function withMergeRoutine(db: any) {
  db.rpc = async (name: string, a: any) => {
    if (name !== "crm_merge_tickets") return { error: { message: "unknown" } };
    const keep = db.tables.opp_opportunities.find((o: any) => o.id === a.p_keep);
    const drop = db.tables.opp_opportunities.find((o: any) => o.id === a.p_drop);
    for (const p of db.tables.crm_contact_points) if (p.contact_id === drop.contact_id) Object.assign(p, { contact_id: keep.contact_id, is_primary: false });
    db.tables.crm_contacts = db.tables.crm_contacts.filter((c: any) => c.id !== drop.contact_id);
    for (const l of db.tables.crm_opportunity_sessions) if (l.opportunity_id === drop.id) l.opportunity_id = keep.id;
    drop.deleted_at = "now";
    return { data: {}, error: null };
  };
  return db;
}

test("the ids a message carries: hidden id with the number next to it, or the number with the hidden id next to it", () => {
  assert.deepEqual(identityOf({ peer: `${LID}@lid`, identifier: LID, altIdentifier: PHONE }), { lid: LID, phone: PHONE, own: LID });
  assert.deepEqual(identityOf({ peer: `${PHONE}@s.whatsapp.net`, identifier: PHONE, lidPeer: `${LID}@lid` }), { phone: PHONE, lid: LID, own: PHONE });
  assert.deepEqual(identityOf({ peer: `${PHONE}@s.whatsapp.net`, identifier: PHONE }), { phone: PHONE, lid: null, own: PHONE });
  assert.deepEqual(identityOf({ peer: `${LID}@lid`, identifier: LID }), { lid: LID, phone: null, own: LID });
});

test("the reported case: our agent wrote to the number, the doctor answered under a hidden id → ONE customer, ONE chat, in order", async () => {
  // Before the fix: two cards, two tickets, two chats (ours: only our messages; theirs: only the doctor's).
  const db = withMergeRoutine(fakeDb({
    crm_contacts: [{ id: "cPhone", organization_id: ORG }, { id: "cLid", organization_id: ORG, display_name: "Taha Yahya" }],
    crm_contact_points: [point("cPhone", PHONE), point("cLid", LID)],
    opp_opportunities: [
      { id: "oPhone", organization_id: ORG, contact_id: "cPhone", stage_id: "s1", opened_at: "2026-12-10T19:43:00Z", deleted_at: null, outcome: null },
      { id: "oLid", organization_id: ORG, contact_id: "cLid", stage_id: "s4", opened_at: "2026-12-13T12:00:00Z", deleted_at: null, outcome: null },
    ],
    crm_pipeline_stages: [{ id: "s1", ord: 0 }, { id: "s4", ord: 3 }],
    crm_opportunity_sessions: [{ organization_id: ORG, opportunity_id: "oPhone", session_ref: "chatPhone" }, { organization_id: ORG, opportunity_id: "oLid", session_ref: "chatLid" }],
    msg_sessions: [chat("chatPhone", `${PHONE}@s.whatsapp.net`, "2026-12-10T19:43:00Z"), chat("chatLid", `${LID}@lid`, "2026-12-13T12:00:00Z", { unread_count: 2 })],
    msg_messages: [msg("m1", "chatPhone", "outbound"), msg("m2", "chatLid", "inbound"), msg("m3", "chatPhone", "outbound")],
  }));
  // The doctor writes again; WhatsApp puts his number next to the hidden id.
  const ids = identityOf({ peer: `${LID}@lid`, identifier: LID, altIdentifier: PHONE });
  const found = await findCustomer(db, ORG, ids);
  assert.equal(found.contactId, "cPhone");
  assert.deepEqual(found.duplicates, ["cLid"]);
  const kept = await joinCustomers(db, ORG, found.contactId!, found.duplicates[0]!);
  assert.equal(kept, "cLid", "the ticket further along the pipeline stays");
  assert.deepEqual(db.tables.crm_contacts.map((c: any) => c.id), ["cLid"]);
  assert.equal(db.tables.opp_opportunities.find((o: any) => o.id === "oPhone").deleted_at, "now");
  await rememberIds(db, ORG, kept, ids);
  const remaining = await joinChats(db, ORG, ACC, kept);
  assert.equal(remaining, "chatPhone", "the older chat stays");
  assert.deepEqual(db.tables.msg_sessions.map((s: any) => s.id), ["chatPhone"]);
  assert.ok(db.tables.msg_messages.every((m: any) => m.session_id === "chatPhone"), "both sides of the conversation are in one chat");
  assert.equal(db.tables.msg_sessions[0].unread_count, 2);
  assert.deepEqual(db.tables.crm_opportunity_sessions.filter((l: any) => l.opportunity_id === "oLid").map((l: any) => l.session_ref).sort(), ["chatPhone"]);
  // The next message under the hidden id goes straight into that chat.
  assert.equal((await findChat(db, ORG, ACC, `${LID}@lid`, kept))?.id, "chatPhone");
});

test("agent writes first to the number, the reply comes under a hidden id: no second card, no second chat", async () => {
  const db: any = fakeDb({
    crm_contacts: [{ id: "c1", organization_id: ORG }],
    crm_contact_points: [point("c1", PHONE)],
    msg_sessions: [chat("chatPhone", `${PHONE}@s.whatsapp.net`, "2026-12-10T00:00:00Z")],
  });
  const ids = identityOf({ peer: `${LID}@lid`, identifier: LID, altIdentifier: PHONE });
  const found = await findCustomer(db, ORG, ids);
  assert.deepEqual(found, { contactId: "c1", duplicates: [] });
  assert.equal(await rememberIds(db, ORG, "c1", ids), true);
  assert.deepEqual(db.tables.crm_contact_points.map((p: any) => [p.identifier, p.is_primary]).sort(), [[LID, false], [PHONE, true]], "the number stays the main one");
  assert.equal((await findChat(db, ORG, ACC, `${LID}@lid`, "c1"))?.id, "chatPhone");
});

test("customer wrote first under a hidden id, then our agent writes from the phone to the number: the message joins their chat", async () => {
  const db: any = fakeDb({
    crm_contacts: [{ id: "c1", organization_id: ORG }],
    crm_contact_points: [point("c1", LID)],
    msg_sessions: [chat("chatLid", `${LID}@lid`, "2026-12-10T00:00:00Z")],
  });
  const ids = identityOf({ peer: `${PHONE}@s.whatsapp.net`, identifier: PHONE, lidPeer: `${LID}@lid` });
  assert.equal((await findCustomer(db, ORG, ids)).contactId, "c1");
  await rememberIds(db, ORG, "c1", ids);
  assert.deepEqual(db.tables.crm_contact_points.map((p: any) => [p.identifier, p.is_primary]).sort(), [[LID, false], [PHONE, true]], "the real number becomes the main one");
  assert.equal((await findChat(db, ORG, ACC, `${PHONE}@s.whatsapp.net`, "c1"))?.id, "chatLid");
});

test("nothing is joined on a guess: without WhatsApp sending both ids together, a number and a hidden id stay apart", async () => {
  const db: any = fakeDb({ crm_contact_points: [point("cPhone", PHONE), point("cLid", LID)] });
  assert.deepEqual(await findCustomer(db, ORG, identityOf({ peer: `${LID}@lid`, identifier: LID })), { contactId: "cLid", duplicates: [] });
  assert.deepEqual(await findCustomer(db, ORG, identityOf({ peer: `${PHONE}@s.whatsapp.net`, identifier: PHONE })), { contactId: "cPhone", duplicates: [] });
});

test("another WhatsApp account's chat, or another organization's customer, is never used", async () => {
  const db: any = fakeDb({
    crm_contact_points: [point("c1", PHONE), { ...point("x", LID), organization_id: "o2" }],
    msg_sessions: [{ ...chat("otherAcc", `${LID}@lid`, "2026-12-01T00:00:00Z"), channel_account_id: "acc2" }],
  });
  const found = await findCustomer(db, ORG, identityOf({ peer: `${LID}@lid`, identifier: LID, altIdentifier: PHONE }));
  assert.deepEqual(found, { contactId: "c1", duplicates: [] });
  assert.equal(await findChat(db, ORG, ACC, `${LID}@lid`, "c1"), null);
});

test("a card without a ticket is folded into the card that has one; the merge routine missing leaves both cards untouched", async () => {
  const db: any = fakeDb({
    crm_contacts: [{ id: "a", organization_id: ORG }, { id: "b", organization_id: ORG }],
    crm_contact_points: [point("a", PHONE), point("b", LID)],
    opp_opportunities: [{ id: "ob", organization_id: ORG, contact_id: "b", stage_id: null, opened_at: "2026-12-01", deleted_at: null, outcome: null }],
  });
  assert.equal(await joinCustomers(db, ORG, "a", "b"), "b");
  assert.deepEqual(db.tables.crm_contacts.map((c: any) => c.id), ["b"]);
  assert.deepEqual(db.tables.crm_contact_points.map((p: any) => p.contact_id), ["b", "b"]);

  const both: any = fakeDb({
    crm_contacts: [{ id: "a", organization_id: ORG }, { id: "b", organization_id: ORG }],
    opp_opportunities: [
      { id: "oa", organization_id: ORG, contact_id: "a", opened_at: "2026-12-01", deleted_at: null, outcome: null },
      { id: "ob", organization_id: ORG, contact_id: "b", opened_at: "2026-12-02", deleted_at: null, outcome: null },
    ],
  });
  both.rpc = async () => ({ error: { message: "function crm_merge_tickets does not exist" } });
  assert.equal(await joinCustomers(both, ORG, "a", "b"), "a");
  assert.equal(both.tables.crm_contacts.length, 2);
});

test("which ticket stays: further along the pipeline, else the older one", () => {
  const t = (id: string, stage_ord: number, opened_at: string) => ({ id, stage_ord, opened_at });
  assert.equal(pickKeeper(t("a", 0, "2026-12-01"), t("b", 3, "2026-12-05"))[0].id, "b");
  assert.equal(pickKeeper(t("a", 1, "2026-12-05"), t("b", 1, "2026-12-01"))[0].id, "b");
});

test("WhatsApp's stored messages: the number and the hidden id side by side are read from any of the known fields", () => {
  assert.deepEqual(idsFromHistoryRecord({ key: { remoteJid: `${LID}@lid`, remoteJidAlt: `${PHONE}@s.whatsapp.net` } }), { phone: PHONE, lid: LID });
  assert.deepEqual(idsFromHistoryRecord({ key: { remoteJid: `${PHONE}@s.whatsapp.net`, senderLid: `${LID}@lid` } }), { phone: PHONE, lid: LID });
  assert.deepEqual(idsFromHistoryRecord({ key: { remoteJid: `${LID}@lid` } }), { phone: null, lid: LID });
  assert.deepEqual(idsFromHistoryRecord(null), { phone: null, lid: null });
});

test("a join never loses the customer's name: the card that stays takes it from the card that goes", async () => {
  const db = withMergeRoutine(fakeDb({
    crm_contacts: [{ id: "cPhone", organization_id: ORG, display_name: null, full_name: null }, { id: "cLid", organization_id: ORG, display_name: "Taha Yahya", full_name: "Taha Yahya" }],
    crm_contact_points: [point("cPhone", PHONE), point("cLid", LID)],
    opp_opportunities: [
      { id: "oPhone", organization_id: ORG, contact_id: "cPhone", stage_id: "s4", opened_at: "2026-12-10T19:43:00Z", deleted_at: null, outcome: null },
      { id: "oLid", organization_id: ORG, contact_id: "cLid", stage_id: "s1", opened_at: "2026-12-13T12:00:00Z", deleted_at: null, outcome: null },
    ],
    crm_pipeline_stages: [{ id: "s1", ord: 0 }, { id: "s4", ord: 3 }],
    crm_opportunity_sessions: [],
  }));
  const kept = await joinCustomers(db, ORG, "cPhone", "cLid");
  assert.equal(kept, "cPhone", "the ticket further along stays");
  const card = db.tables.crm_contacts.find((c: any) => c.id === "cPhone");
  assert.equal(card.display_name, "Taha Yahya");
  assert.equal(card.full_name, "Taha Yahya");
});

test("joining two chats gives a nameless card the customer's WhatsApp name", async () => {
  const db: any = fakeDb({
    crm_contacts: [{ id: "c1", organization_id: ORG, display_name: null, full_name: null }],
    crm_contact_points: [point("c1", PHONE), point("c1", LID, false)],
    msg_sessions: [chat("chatPhone", `${PHONE}@s.whatsapp.net`, "2026-12-10T00:00:00Z"), chat("chatLid", `${LID}@lid`, "2026-12-13T00:00:00Z", { push_name: "Taha Yahya" })],
  });
  await joinChats(db, ORG, ACC, "c1");
  assert.equal(db.tables.crm_contacts[0].display_name, "Taha Yahya");
  assert.equal(db.tables.msg_sessions[0].push_name, "Taha Yahya");
});
