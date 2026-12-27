import { test } from "node:test";
import assert from "node:assert/strict";
import { attachmentMime, attachmentProblem, encodeAttachment, encodedVideoPath, isOwnAttachmentPath, messageParts, parseAttachment, sendParts, videoNeedsEncoding, type Attachment, type Part } from "../src/modules/campaigns/attachment.ts";
import * as evo from "../src/modules/channels/whatsapp/evolution-http.ts";

const MB = 1024 * 1024;
const file = (kind: Attachment["kind"], path: string): Attachment => ({ kind, path, name: "عرض الشتاء #1 & أسعار.pdf", size: 1234 });

test("an attachment survives being saved, with any file name; anything else is not one", () => {
  const a = file("document", "campaign-media/org/a-1.pdf");
  assert.deepEqual(parseAttachment(encodeAttachment(a)), a);
  for (const bad of [null, "", "https://x.test/a.png", "crm-files/a.png", "crm-files/a.png#kind=exe&name=a", "crm-files/a.png#kind=constructor"]) assert.equal(parseAttachment(bad), null);
});
test("only the allowed types and sizes pass", () => {
  assert.equal(attachmentProblem("image", "a.JPG", MB), null);
  assert.equal(attachmentProblem("document", "a.pdf", 20 * MB), null);
  assert.match(attachmentProblem("document", "a.pdf", 20 * MB + 1)!, /20MB/);
  assert.match(attachmentProblem("document", "a.exe", 10)!, /غير مدعوم/);
  assert.match(attachmentProblem("image", "a.gif", 10)!, /غير مدعوم/);
  assert.match(attachmentProblem("image", "a.png", 0)!, /فارغ/);
  assert.equal(attachmentMime("video", "x/y.mov"), "video/quicktime");
});
test("a file outside the organization's own folder is refused", () => {
  assert.ok(isOwnAttachmentPath("campaign-media/org/a-1-wa.mp4", "org"));
  for (const p of ["campaign-media/other/a.png", "campaign-media/org/../other/a.png", "chat-media/org/a.png", "campaign-media/org/sub/a.png", "campaign-media/org/"]) assert.equal(isOwnAttachmentPath(p, "org"), false);
});
test("a big or non-MP4 video is encoded first, and the result is not encoded again", () => {
  assert.equal(videoNeedsEncoding("a.mp4", 16 * MB), false);
  assert.equal(videoNeedsEncoding("a.mp4", 16 * MB + 1), true);
  assert.equal(videoNeedsEncoding("a.mov", MB), true);
  assert.equal(videoNeedsEncoding(encodedVideoPath("campaign-media/org/a.mov"), 13 * MB), false);
});
test("a photo carries the text; a sticker goes alone and the text follows", () => {
  assert.deepEqual(messageParts("hi", null), [{ type: "text", text: "hi" }]);
  const photo = file("image", "p.png"), sticker = file("sticker", "s.webp");
  assert.deepEqual(messageParts("hi", photo), [{ type: "media", attachment: photo, caption: "hi" }]);
  assert.deepEqual(messageParts("hi", sticker), [{ type: "media", attachment: sticker, caption: null }, { type: "text", text: "hi" }]);
});

const run = async (failAt: number, saveFails = false) => {
  const sent: string[] = [], saved: string[] = [];
  let pauses = 0, tries = 0;
  const result = await sendParts(messageParts("hi", file("sticker", "s.webp")), {
    send: async (p: Part) => { if (tries++ === failAt) throw new Error("انقطع"); sent.push(p.type); return `id-${p.type}`; },
    onSent: async (p, id) => { if (saveFails) throw new Error("db"); saved.push(`${p.type}:${id}`); },
    pause: async () => { pauses++; },
  });
  return { result, sent, saved, pauses, tries };
};
test("the campaign follows the text of a sticker; each part is saved as it goes", async () => {
  const r = await run(-1);
  assert.deepEqual(r.result, { externalId: "id-text", error: null });
  assert.deepEqual(r.saved, ["media:id-media", "text:id-text"]);
  assert.equal(r.pauses, 1);
});
test("a failure stops there, is never retried, and says when the sticker had arrived", async () => {
  const first = await run(0);
  assert.deepEqual([first.result.error, first.tries, first.saved.length], ["انقطع", 1, 0]);
  const second = await run(1);
  assert.match(second.result.error!, /وصل الستكر ولم يصل النص/);
  assert.deepEqual([second.tries, second.saved], [2, ["media:id-media"]]);
});
test("a message WhatsApp accepted stays sent even when saving it fails", async (t) => {
  t.mock.method(console, "error", () => {});
  assert.equal((await run(-1, true)).result.error, null);
});

test("Evolution: a file is asked for once even on a server error, a text may be retried", async (t) => {
  process.env.EVOLUTION_API_URL = "http://evo.test";
  process.env.EVOLUTION_API_KEY = "test";
  const calls: { url: string; body: any }[] = [];
  t.mock.method(globalThis, "fetch", async (url: any, init: any) => { calls.push({ url: String(url), body: JSON.parse(init.body) }); return new Response("{}", { status: 500 }); });
  await assert.rejects(evo.sendSticker("num", "90555", "QUJD"));
  assert.deepEqual(calls, [{ url: "http://evo.test/message/sendSticker/num", body: { number: "90555", sticker: "QUJD" } }]);
  await assert.rejects(evo.sendMedia("num", "90555", { mediatype: "image", media: "QUJD" }));
  assert.equal(calls.length, 2);
  await assert.rejects(evo.sendText("num", "90555", "hi"));
  assert.equal(calls.length, 4);
});
