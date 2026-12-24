// WhatsApp Web in a real browser: opens the customer's chat, presses the voice call button and reads the state from the screen.
// It never sends a message.
import { chromium } from "playwright";
import qrcode from "qrcode-terminal";

const LOGGED_IN = '#pane-side, [aria-label="Chat list"], [data-icon="new-chat-outline"]';
// Never the video button: in Arabic both labels start with «مكالمة», so the whole phrase is needed.
const CALL_BUTTON =
  '#main header [aria-label*="voice call" i], #main header [aria-label*="audio call" i], #main header [data-icon*="voice-call"], #main header [data-icon*="audio-call"], #main header [aria-label*="مكالمة صوتية"]';
const END_BUTTON = '[aria-label*="End call" i], [aria-label*="Leave call" i], [data-icon*="end-call"], [aria-label*="إنهاء"]';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function openWhatsApp({ base, data, log }) {
  const context = await chromium.launchPersistentContext(`${data}/profile`, {
    headless: false,
    viewport: { width: 1280, height: 800 },
    locale: "en-US",
    permissions: ["microphone"],
    args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
  });
  // The employee's browser already cleaned the voice (echo, noise, loudness). Cleaning it a second time here makes it dull and choppy.
  await context.addInitScript(() => {
    const md = navigator.mediaDevices;
    if (!md?.getUserMedia) return;
    const original = md.getUserMedia.bind(md);
    md.getUserMedia = (c) => original(c?.audio ? { ...c, audio: { ...(typeof c.audio === "object" ? c.audio : {}), echoCancellation: false, noiseSuppression: false, autoGainControl: false } } : c);
  });
  const page = context.pages()[0] ?? (await context.newPage());
  await page.goto(base, { waitUntil: "domcontentloaded", timeout: 60_000 });

  const loggedIn = () => page.locator(LOGGED_IN).first().isVisible().catch(() => false);
  let lastRef = "";
  /** Shows a new QR in the log while logged out. */
  const showQr = async () => {
    const ref = await page.locator("[data-ref]").first().getAttribute("data-ref", { timeout: 1000 }).catch(() => null);
    if (!ref || ref === lastRef) return;
    lastRef = ref;
    qrcode.generate(ref, { small: true }, (q) => console.log(q));
    await page.screenshot({ path: `${data}/qr.png`, timeout: 4000 }).catch(() => {});
    log("logged out: scan this QR from the calling phone (Linked devices)");
  };

  const chatOpen = async () => (await page.locator("#main").count()) > 0;
  /** True once no chat is on screen. */
  const closeChat = async () => {
    for (let i = 0; i < 4; i++) {
      if (!(await chatOpen())) return true;
      await page.locator('#main footer [contenteditable="true"]').first().focus({ timeout: 500 }).catch(() => {});
      await page.keyboard.press("Escape");
      await sleep(300);
    }
    return !(await chatOpen());
  };
  /** Waits for the voice call button. «no» = the chat is open and has none; «nothing» = no chat opened. */
  const waitForButton = async (ms, stopped) => {
    const until = Date.now() + ms;
    let openedAt = null;
    while (Date.now() < until && !stopped()) {
      const button = page.locator(CALL_BUTTON).first();
      if ((await button.isVisible().catch(() => false)) && (await button.isEnabled().catch(() => false))) return "yes";
      if (!openedAt && (await chatOpen())) openedAt = Date.now();
      if (openedAt && Date.now() - openedAt > 8000) return "no";
      await sleep(150);
    }
    return openedAt ? "no" : "nothing";
  };
  /**
   * Opens the chat and returns once the voice call button can be pressed; false when this number cannot be called.
   * The quick way is a link WhatsApp opens by itself without loading the page again. It is used only when no other chat is on
   * screen: a button left from the chat before would call the wrong person. Otherwise the whole page is loaded with the number.
   */
  const openChat = async (phone, stopped) => {
    if (await closeChat()) {
      await page.evaluate((href) => {
        const a = document.createElement("a");
        a.href = href;
        document.body.append(a);
        a.click();
        a.remove();
      }, `https://wa.me/${phone}`);
      const found = await waitForButton(10_000, stopped);
      if (found !== "nothing" || stopped()) return found === "yes";
    }
    await page.goto(`${base}/send?phone=${phone}`, { waitUntil: "domcontentloaded", timeout: 30_000 });
    return (await waitForButton(25_000, stopped)) === "yes";
  };
  const dial = async () => {
    await page.locator(CALL_BUTTON).first().click({ timeout: 5000 });
    // Some versions ask first; only a button that says «voice call» is pressed.
    await page.locator('[role="dialog"] button:has-text("Voice call"), [role="dialog"] button:has-text("مكالمة صوتية")').first().click({ timeout: 1000 }).catch(() => {});
  };

  /** { open: the call is on screen, seconds: the call's clock (null until it is answered), busyText } */
  const readCall = () =>
    page.evaluate((endSelector) => {
      const end = [...document.querySelectorAll(endSelector)].find((e) => e.getClientRects().length);
      if (!end) return { open: false, seconds: null, busyText: false };
      // The call box: the widest part around the red button that is still not the chat list or the chat.
      let box = end;
      while (box.parentElement && box.parentElement !== document.body && !box.parentElement.querySelector("#pane-side, #main")) box = box.parentElement;
      let seconds = null;
      for (const el of box.querySelectorAll("*")) {
        if (el.children.length) continue;
        const text = (el.textContent || "").trim().replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d));
        if (/^\d{1,2}(:\d{2}){1,2}$/.test(text)) seconds = text.split(":").reduce((a, b) => a * 60 + Number(b), 0);
      }
      return { open: true, seconds, busyText: /busy|on another call|مشغول|مكالمة أخرى/i.test(box.innerText || "") };
    }, END_BUTTON);

  /**
   * Ends the call, and makes sure: a page that does not let go is loaded again. Leaves no chat open, so nothing is marked as read
   * and the next call starts clean. A chat that was asked for and has not appeared could still pop up later: that also reloads.
   */
  const hangUp = async () => {
    await page.locator(END_BUTTON).first().click({ timeout: 2000 }).catch(() => {});
    let over = false;
    for (let i = 0; i < 6 && !over; i++) {
      over = !(await readCall().catch(() => ({ open: true }))).open;
      if (!over) await sleep(500);
    }
    if (over && (await chatOpen()) && (await closeChat())) return;
    await page.goto(base, { waitUntil: "domcontentloaded", timeout: 30_000 });
  };
  const shot = (name) => page.screenshot({ path: `${data}/${name}.png`, timeout: 4000 }).catch(() => {});
  return { loggedIn, showQr, openChat, dial, readCall, hangUp, shot, close: () => context.close(), onClosed: (f) => { context.on("close", f); page.on("crash", f); } };
}
