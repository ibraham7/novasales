import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeDb } from "./helpers/fake-db.ts";
import { MAX_AVATAR_BYTES, avatarPath, isAllowedAvatarUrl, refreshDueAvatars, signedAvatarMap, storeAvatar } from "../src/modules/messaging/avatar-core.ts";

const NOW = new Date("2026-12-04T12:00:00Z");
const PIC = "https://pps.whatsapp.net/v/t61/abc.jpg?oe=1";
const image = (n = 100) => async () => ({ ok: true, contentType: "image/jpeg", bytes: new Uint8Array(n) });
const mkStorage = (uploads: any[] = [], fail = false) => ({
  upload: async (path: string, bytes: Uint8Array, contentType: string) => { uploads.push({ path, n: bytes.length, contentType }); return { error: fail ? { message: "x" } : null }; },
  signed: async (paths: string[]) => paths.map((p) => ({ path: p, url: `https://signed/${p}` })),
});

test("only https pictures from WhatsApp/Meta hosts are ever fetched", () => {
  assert.equal(isAllowedAvatarUrl(PIC), true);
  assert.equal(isAllowedAvatarUrl("https://scontent.xx.fbcdn.net/v/p.jpg"), true);
  for (const bad of ["http://pps.whatsapp.net/a.jpg", "https://evil.com/a.jpg", "https://pps.whatsapp.net.evil.com/a.jpg", "https://u:p@pps.whatsapp.net/a.jpg", "file:///etc/passwd", "", null, "not a url"]) assert.equal(isAllowedAvatarUrl(bad as any), false, String(bad));
});

test("a usable picture is copied to our storage under the customer's own path and recorded", async () => {
  const db: any = fakeDb({ crm_contacts: [{ id: "c1", organization_id: "o1", avatar_path: null }] });
  const uploads: any[] = [];
  const path = await storeAvatar(db, mkStorage(uploads), image(500), { organizationId: "o1", contactId: "c1", sourceUrl: PIC, now: NOW });
  assert.equal(path, avatarPath("o1", "c1"));
  assert.deepEqual(uploads, [{ path: "avatars/o1/c1.jpg", n: 500, contentType: "image/jpeg" }]);
  assert.deepEqual([db.tables.crm_contacts[0].avatar_path, db.tables.crm_contacts[0].avatar_checked_at], ["avatars/o1/c1.jpg", NOW.toISOString()]);
});

test("not saved: other host, not an image, too big, empty, a failed download or a failed upload", async () => {
  const db: any = fakeDb({ crm_contacts: [{ id: "c1", organization_id: "o1" }] });
  const run = (fetchBytes: any, sourceUrl = PIC, storage = mkStorage()) => storeAvatar(db, storage, fetchBytes, { organizationId: "o1", contactId: "c1", sourceUrl });
  assert.equal(await run(image(), "https://evil.com/a.jpg"), null);
  assert.equal(await run(async () => ({ ok: true, contentType: "text/html", bytes: new Uint8Array(10) })), null);
  assert.equal(await run(image(MAX_AVATAR_BYTES + 1)), null);
  assert.equal(await run(image(0)), null);
  assert.equal(await run(async () => { throw new Error("net"); }), null);
  assert.equal(await run(image(), PIC, mkStorage([], true)), null);
  assert.equal(db.tables.crm_contacts[0].avatar_path ?? null, null);
});

test("stored pictures become short-lived links in one call; nothing to sign gives an empty map", async () => {
  const map = await signedAvatarMap(mkStorage(), ["avatars/o1/c1.jpg", null, "avatars/o1/c1.jpg", "avatars/o1/c2.jpg"]);
  assert.deepEqual([...map.entries()], [["avatars/o1/c1.jpg", "https://signed/avatars/o1/c1.jpg"], ["avatars/o1/c2.jpg", "https://signed/avatars/o1/c2.jpg"]]);
  assert.equal((await signedAvatarMap(mkStorage(), [null])).size, 0);
});

const world = () => fakeDb({
  crm_contacts: [{ id: "c1", organization_id: "o1", avatar_checked_at: null }, { id: "c2", organization_id: "o1", avatar_checked_at: null }, { id: "c3", organization_id: "o1", avatar_checked_at: null }, { id: "recent", organization_id: "o1", avatar_checked_at: NOW.toISOString() }],
  crm_contact_points: [{ organization_id: "o1", contact_id: "c1", channel_type: "whatsapp", identifier: "905321234567" }, { organization_id: "o1", contact_id: "c2", channel_type: "whatsapp", identifier: "905320000002" }, { organization_id: "o1", contact_id: "recent", channel_type: "whatsapp", identifier: "905320000009" }],
}) as any;

test("a round saves the pictures it gets, marks the hidden ones and the numberless as checked (not asked again soon), and skips recent ones", async () => {
  const db = world();
  const asked: string[] = [];
  const r = await refreshDueAvatars(db, { now: NOW, storage: mkStorage(), fetchBytes: image(), pictureUrl: async ({ phone }) => { asked.push(phone); return phone.endsWith("567") ? PIC : null; } });
  assert.deepEqual([r.checked, r.saved], [3, 1]);
  assert.deepEqual(asked.sort(), ["905320000002", "905321234567"], "the contact without a number is not asked, and the recent one is skipped");
  const by = (id: string) => db.tables.crm_contacts.find((c: any) => c.id === id);
  assert.equal(by("c1").avatar_path, "avatars/o1/c1.jpg");
  assert.ok(by("c2").avatar_checked_at && !by("c2").avatar_path && by("c3").avatar_checked_at);
  const again = await refreshDueAvatars(db, { now: NOW, storage: mkStorage(), fetchBytes: image(), pictureUrl: async () => PIC });
  assert.equal(again.checked, 0, "everyone was checked just now");
});

test("a picture hidden by the customer's privacy does not stop the round from reaching the next customer", async () => {
  const db = world();
  const r = await refreshDueAvatars(db, { now: NOW, limit: 2, storage: mkStorage(), fetchBytes: image(), pictureUrl: async ({ phone }) => { if (phone.endsWith("567")) throw new Error("privacy"); return PIC; } });
  assert.deepEqual([r.checked, r.saved], [2, 1]);
});

test("a miss is asked again after a day, not after two weeks", async () => {
  const db = world();
  await refreshDueAvatars(db, { now: NOW, storage: mkStorage(), fetchBytes: image(), pictureUrl: async () => null });
  const day = 86_400_000;
  const later = (d: number) => new Date(NOW.getTime() + d * day);
  const soon = await refreshDueAvatars(db, { now: later(0.5), storage: mkStorage(), fetchBytes: image(), pictureUrl: async () => null });
  assert.equal(soon.checked, 0);
  const next = await refreshDueAvatars(db, { now: later(1.5), storage: mkStorage(), fetchBytes: image(), pictureUrl: async () => null });
  assert.ok(next.checked > 0);
});

test("the picture is asked for the customer's real number, never a hidden id's bare digits", async () => {
  const { pictureAddress } = await import("../src/modules/messaging/avatar-core.ts");
  // Since hidden ids are kept on the card next to the number, the hidden id can come first: the number still wins.
  assert.equal(pictureAddress([{ identifier: "150706174582835", is_primary: false }, { identifier: "905558899445", is_primary: true }]), "905558899445");
  assert.equal(pictureAddress([{ identifier: "150706174582835", is_primary: true }, { identifier: "905558899445", is_primary: false }]), "905558899445");
  // Only a hidden id: asked as a full hidden-id address.
  assert.equal(pictureAddress([{ identifier: "150706174582835", is_primary: true }]), "150706174582835@lid");
  assert.equal(pictureAddress([{ identifier: "905321234567@s.whatsapp.net" }]), "905321234567");
  assert.equal(pictureAddress([{ identifier: "someone@instagram" }]), null);
  assert.equal(pictureAddress([]), null);
});
