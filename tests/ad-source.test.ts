import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { addAds, adName, asAd, asAds, readLinkedAd, readReferral } from "../src/modules/messaging/ad-source.ts";
import { normalizeEvolutionWebhook } from "../src/modules/channels/whatsapp/evolution.webhook.ts";
import { normalizeCloudWebhook } from "../src/modules/channels/whatsapp/cloud.webhook.ts";
import { addChatAd, addTicketAds } from "../src/modules/crm/ticket-ads.server.ts";
import { fakeDb } from "./helpers/fake-db.ts";

// What Evolution 2.3.8 really sends for an ad message once the phone has given its content (made-up customer).
const fixture = () => JSON.parse(readFileSync(new URL("./fixtures/evolution-ad-message.json", import.meta.url), "utf8"));

test("Evolution: the first message from an ad comes with its text, the customer's number and the ad", () => {
  const m = (normalizeEvolutionWebhook(fixture()).events[0] as any).message;
  assert.equal(m.text, "مرحبا، بدي أعرف أكتر عن العرض");
  assert.equal(m.identifier, "905000000001");
  assert.deepEqual(m.ad, { title: "عرض نهاية العام", body: "خصم 40٪", id: "120212345678900", url: "https://fb.me/abc", app: "facebook", clid: "CLID1" });
});

test("the ad is also found inside the message, and never on a message we sent", () => {
  const f = fixture();
  const { contextInfo } = f.data;
  delete f.data.contextInfo;
  f.data.message = { imageMessage: { mimetype: "image/jpeg", contextInfo } };
  assert.equal((normalizeEvolutionWebhook(f).events[0] as any).message.ad.id, "120212345678900");
  f.data.key.fromMe = true;
  assert.equal((normalizeEvolutionWebhook(f).events[0] as any).message.ad, undefined);
});

test("a reply to a message says which one, beside the message, inside it, and on the official API", () => {
  const f = fixture();
  const quote = { stanzaId: "ORIG", participant: "905000000009@s.whatsapp.net", quotedMessage: { imageMessage: { caption: "عطر المسك 500" } } };
  f.data.contextInfo = quote;
  f.data.message = { conversation: "بدي هاد" };
  assert.deepEqual((normalizeEvolutionWebhook(f).events[0] as any).message.quoted, { externalId: "ORIG", text: "عطر المسك 500" });
  delete f.data.contextInfo;
  f.data.message = { extendedTextMessage: { text: "بدي هاد", contextInfo: quote } };
  assert.equal((normalizeEvolutionWebhook(f).events[0] as any).message.quoted.externalId, "ORIG");
  assert.equal((normalizeEvolutionWebhook(fixture()).events[0] as any).message.quoted, undefined);
  const cloud = normalizeCloudWebhook({ entry: [{ changes: [{ value: { metadata: { phone_number_id: "1", display_phone_number: "905550000001" }, messages: [{ from: "905321112233", id: "w2", timestamp: "1798400000", type: "text", text: { body: "هاد" }, context: { from: "905550000001", id: "ORIG" } }] } }] }] });
  assert.equal((cloud.events[0] as any).message.quoted.externalId, "ORIG");
});

test("an ordinary link preview or a reply is not an ad", () => {
  assert.equal(readLinkedAd({ contextInfo: { externalAdReply: { title: "موقعنا", sourceUrl: "https://example.com" } } }), null);
  assert.equal(readLinkedAd({ contextInfo: { quotedMessage: { conversation: "x" } } }), null);
  for (const nothing of [null, undefined, {}, { message: null, contextInfo: null }]) assert.equal(readLinkedAd(nothing), null);
});

test("official API: the ad comes in `referral`", () => {
  const hook = (message: any) => (normalizeCloudWebhook({ entry: [{ changes: [{ value: { metadata: { phone_number_id: "1", display_phone_number: "905550000001" }, messages: [message] } }] }] }).events[0] as any).message;
  const base = { from: "905321112233", id: "w1", timestamp: "1798400000", type: "text", text: { body: "مرحبا" } };
  assert.deepEqual(hook({ ...base, referral: { source_url: "https://fb.me/x", source_id: "77", source_type: "ad", headline: "عرض", body: "نص", ctwa_clid: "c" } }).ad, { title: "عرض", body: "نص", id: "77", url: "https://fb.me/x", app: "facebook", clid: "c" });
  assert.equal(hook(base).ad, undefined);
  assert.equal(readReferral("x"), null);
});

test("a stored value is read back safely: only https links, no empty ads", () => {
  assert.deepEqual(asAd({ title: "x", url: "javascript:alert(1)", app: "tiktok" }), { title: "x" });
  assert.equal(asAd({ title: "  " }), null);
  assert.equal(asAd({ app: "facebook" }), null);
  assert.deepEqual(asAds("x"), []);
  assert.equal(adName({ id: "9" }), "إعلان رقم 9");
  assert.equal(adName({ url: "https://fb.me/x" }), "إعلان ميتا");
});

test("a ticket keeps each ad once, the first one first", () => {
  const a = { title: "أول", id: "1" }, b = { title: "تاني", id: "2" };
  assert.deepEqual(addAds([a], [b, { ...a, title: "أول بعد التعديل" }]), [a, b]);
  assert.deepEqual(addAds(undefined, [a]), [a]);
});

test("the ad is saved on the chat's ticket, other fields stay, and another organization's ticket is not touched", async () => {
  const db = fakeDb({
    crm_opportunity_sessions: [{ organization_id: "o1", session_ref: "s1", opportunity_id: "t1" }],
    opp_opportunities: [{ id: "t1", organization_id: "o1", custom_fields: { city: "x" } }, { id: "t2", organization_id: "o2", custom_fields: {} }],
  }) as any;
  await addChatAd(db, "o1", "s1", { title: "عرض", id: "1" });
  await addChatAd(db, "o1", "s1", { title: "عرض", id: "1" });
  assert.deepEqual(db.tables.opp_opportunities[0].custom_fields, { city: "x", ads: [{ title: "عرض", id: "1" }] });
  await addTicketAds(db, "o1", "t2", [{ title: "عرض", id: "1" }]);
  assert.deepEqual(db.tables.opp_opportunities[1].custom_fields, {});
});
