// Phase 0 of WhatsApp calls (feasibility only). Answers four questions with evidence (log lines + screenshots in ./data):
//   1. Can a browser on the server stay logged in to WhatsApp Web with a TEST number?
//   2. Does WhatsApp Web show a call button in a chat there?
//   3. (DIAL=1) Does clicking it start a call to our own second phone, and what does the screen show?
//   4. (DIAL=1) Does the phone hear the test tone (the browser's fake microphone plays a beep)?
// It never sends a message and never opens any chat but TARGET.
import { chromium } from "playwright";
import qrcode from "qrcode-terminal";
import fs from "node:fs";

const DATA = process.env.SPIKE_DATA || "/data";
// Only for checking this script against a fake page; on the server it is always WhatsApp Web.
const BASE = process.env.SPIKE_BASE || "https://web.whatsapp.com";
const TARGET = String(process.env.TARGET ?? "").replace(/\D/g, "");
const DIAL = process.env.DIAL === "1";
const started = Date.now();
const result = { started: new Date().toISOString(), loggedIn: false, callButton: null, headerButtons: [], dial: null, health: [] };

fs.mkdirSync(DATA, { recursive: true });
const log = (...a) => console.log(`[spike ${new Date().toISOString().slice(11, 19)}]`, ...a);
const save = () => fs.writeFileSync(`${DATA}/result.json`, JSON.stringify(result, null, 2));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const LOGGED_IN = '#pane-side, [aria-label="Chat list"], [data-icon="new-chat-outline"], [data-icon="chat"]';

const context = await chromium.launchPersistentContext(`${DATA}/profile`, {
  headless: process.env.SPIKE_HEADLESS === "1",
  viewport: { width: 1280, height: 800 },
  locale: "en-US",
  permissions: ["microphone", "camera"],
  args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
});
const page = context.pages()[0] ?? (await context.newPage());
await page.goto(BASE, { waitUntil: "domcontentloaded" });
log("opened WhatsApp Web");

// 1) Log in: the QR is printed here (scan it from the TEST phone: Linked devices → Link a device) and saved as data/qr.png.
let lastRef = "";
const loginDeadline = Date.now() + 5 * 60_000;
while (Date.now() < loginDeadline) {
  if (await page.locator(LOGGED_IN).first().isVisible().catch(() => false)) break;
  const ref = await page.locator("[data-ref]").first().getAttribute("data-ref").catch(() => null);
  if (ref && ref !== lastRef) {
    lastRef = ref;
    qrcode.generate(ref, { small: true }, (q) => console.log(q));
    await page.screenshot({ path: `${DATA}/qr.png` }).catch(() => {});
    log("scan this QR with the TEST phone (it changes every ~20s; a new one is printed)");
  }
  await sleep(2000);
}
result.loggedIn = await page.locator(LOGGED_IN).first().isVisible().catch(() => false);
await page.screenshot({ path: `${DATA}/after-login.png` }).catch(() => {});
save();
if (!result.loggedIn) {
  log("NOT logged in after 5 minutes. See data/after-login.png. Stopping.");
  await context.close();
  process.exit(1);
}
log("LOGGED IN");

// 2) The chat with our own second phone: which buttons does its header have?
if (TARGET) {
  await page.goto(`${BASE}/send?phone=${TARGET}`, { waitUntil: "domcontentloaded" });
  await page.locator("#main header").waitFor({ timeout: 60_000 }).catch(() => {});
  await sleep(3000);
  result.headerButtons = await page
    .locator("#main header [aria-label], #main header [data-icon]")
    .evaluateAll((els) => els.map((e) => `${e.getAttribute("aria-label") ?? ""}|${e.getAttribute("data-icon") ?? ""}`).filter((x) => x !== "|"))
    .catch(() => []);
  const call = page.locator(
    '#main header [aria-label*="voice call" i], #main header [aria-label*="Call" i], #main header [data-icon*="voice-call"], #main header [data-icon*="audio-call"], #main header [aria-label*="مكالمة"]',
  ).first();
  result.callButton = await call.isVisible().catch(() => false);
  await page.screenshot({ path: `${DATA}/chat-header.png` }).catch(() => {});
  log("header buttons:", JSON.stringify(result.headerButtons));
  log(result.callButton ? "CALL BUTTON FOUND" : "NO call button in this browser (see data/chat-header.png)");
  save();

  // 3+4) A real test call to our own phone, only when asked.
  if (DIAL && result.callButton) {
    log("DIALING the test phone for 45s. On the phone: answer, and listen for a beep tone.");
    await call.click().catch((e) => log("click failed", e.message));
    const seen = [];
    for (let i = 0; i < 15; i++) {
      await sleep(3000);
      await page.screenshot({ path: `${DATA}/call-${String(i).padStart(2, "0")}.png` }).catch(() => {});
      const text = await page.locator('[role="dialog"], [data-animate-modal-popup="true"]').allInnerTexts().catch(() => []);
      if (text.length) seen.push(text.join(" / ").slice(0, 300));
    }
    await page.locator('[aria-label*="End" i], [data-icon*="end-call"], [aria-label*="إنهاء"]').first().click().catch(() => {});
    result.dial = { clicked: true, dialogs: [...new Set(seen)] };
    log("call attempt done. Dialogs seen:", JSON.stringify(result.dial.dialogs));
    save();
  } else if (DIAL) {
    log("DIAL=1 but no call button: nothing dialled.");
  }
}

// 5) How long does the session stay logged in? A line every 10 minutes until stopped.
log("watching the session (every 10 min). Stop with Ctrl+C when enough.");
for (;;) {
  await sleep(Number(process.env.SPIKE_WATCH_MS) || 10 * 60_000);
  const ok = await page.locator(LOGGED_IN).first().isVisible().catch(() => false);
  const hours = ((Date.now() - started) / 3_600_000).toFixed(1);
  result.health.push({ at: new Date().toISOString(), hours, loggedIn: ok });
  save();
  log(`after ${hours}h: ${ok ? "still logged in" : "LOGGED OUT"}`);
  if (!ok) {
    await page.screenshot({ path: `${DATA}/logged-out.png` }).catch(() => {});
    break;
  }
}
await context.close();
