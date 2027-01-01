// Phase 0 of WhatsApp calls (feasibility only). Answers these questions with evidence (log lines, result.json and screenshots in ./data):
//   1. Can a browser on the server log in to WhatsApp Web with a TEST number (QR printed in the log)?
//   2. Does WhatsApp Web show a call button in a chat there?
//   3. (DIAL=1) Does clicking it start a call to our own second phone, and what does the screen show (also a separate call window)?
//   4. (DIAL=1) Does the phone hear the test tone (the browser's fake microphone plays a beep)?
//   5. (DIAL=1) Does the call go through the browser's WebRTC (RTCPeerConnection / getUserMedia)? Phase 3 (the voice bridge) depends
//      on this: if the call audio passes through WebRTC in the page, we can reach it; if not, only virtual sound devices are left.
//   6. How long does the session stay logged in?
// It never sends a message and never opens any chat but TARGET.
import { chromium } from "playwright";
import qrcode from "qrcode-terminal";
import fs from "node:fs";
import { spawn } from "node:child_process";

const DATA = process.env.SPIKE_DATA || "/data";
// Only for checking this script against the fake page in test/; on the server it is always WhatsApp Web.
const BASE = process.env.SPIKE_BASE || "https://web.whatsapp.com";
const TARGET = String(process.env.TARGET ?? "").replace(/\D/g, "");
const DIAL = process.env.DIAL === "1";
// "chrome" = Google Chrome (installed only when the image is built with WITH_CHROME=1); empty = the Chromium that comes with Playwright.
const CHANNEL = process.env.BROWSER_CHANNEL || undefined;
const CALL_SECONDS = Math.min(120, Math.max(15, Number(process.env.CALL_SECONDS) || 45));
const WATCH_MS = Number(process.env.SPIKE_WATCH_MS) || 10 * 60_000;
// Only for the self-test: stop after this many health checks (0 = watch until stopped).
const WATCH_LIMIT = Number(process.env.SPIKE_WATCH_LIMIT) || 0;

const started = Date.now();
const result = {
  started: new Date().toISOString(),
  browser: null,
  userAgent: null,
  loggedIn: false,
  callButton: null,
  headerButtons: [],
  dial: null,
  webrtc: { getUserMedia: [], peerConnections: 0, events: [] },
  windows: [],
  health: [],
};

if (TARGET && TARGET.length < 8) {
  console.error("TARGET looks wrong: digits only with the country code, e.g. 905551112233");
  process.exit(2);
}
fs.mkdirSync(DATA, { recursive: true });
const log = (...a) => console.log(`[spike ${new Date().toISOString().slice(11, 19)}]`, ...a);
const save = () => fs.writeFileSync(`${DATA}/result.json`, JSON.stringify(result, null, 2));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// A screenshot may hang while a call is on screen: it gets a few seconds, never more, so the call always ends on time.
const shot = (p, name) => p.screenshot({ path: `${DATA}/${name}.png`, timeout: 4000 }).catch(() => {});

const LOGGED_IN = '#pane-side, [aria-label="Chat list"], [data-icon="new-chat-outline"], [data-icon="chat"]';
const CALL_BUTTON =
  '#main header [aria-label*="voice call" i], #main header [aria-label*="audio call" i], #main header [aria-label="Call" i], #main header [data-icon*="voice-call"], #main header [data-icon*="audio-call"], #main header [aria-label="مكالمة صوتية"], #main header [aria-label*="مكالمة صوتية"]';
// Never the video button: in Arabic both labels start with «مكالمة», and a loose match picked the video call first.
const END_BUTTON = '[aria-label*="End call" i], [aria-label*="Leave call" i], [data-icon*="end-call"], [aria-label*="إنهاء"]';

// Watches, inside every page, whether the microphone is asked for and whether WebRTC connections are made, and how much audio
// goes each way. Nothing is changed: the original functions are called as they are.
const WEBRTC_PROBE = () => {
  const report = (e) => {
    try {
      window.__spikeReport?.(e);
    } catch {}
  };
  const md = navigator.mediaDevices;
  if (md?.getUserMedia) {
    const orig = md.getUserMedia.bind(md);
    md.getUserMedia = async (c) => {
      report({ kind: "getUserMedia", audio: !!c?.audio, video: !!c?.video });
      return orig(c);
    };
  }
  const Orig = window.RTCPeerConnection;
  if (!Orig) return;
  let n = 0;
  window.RTCPeerConnection = function (...args) {
    const pc = new Orig(...args);
    const id = ++n;
    report({ kind: "pc.created", id });
    pc.addEventListener("connectionstatechange", () => report({ kind: "pc.state", id, state: pc.connectionState }));
    pc.addEventListener("track", (ev) => report({ kind: "pc.remote_track", id, track: ev.track.kind }));
    const timer = setInterval(async () => {
      if (pc.connectionState === "closed") return clearInterval(timer);
      try {
        const stats = await pc.getStats();
        let inBytes = 0, outBytes = 0, level = null, netIn = 0, netOut = 0;
        const kinds = {};
        stats.forEach((s) => {
          kinds[s.type] = (kinds[s.type] || 0) + 1;
          const media = s.kind || s.mediaType;
          if (s.type === "inbound-rtp" && media !== "video") {
            inBytes += s.bytesReceived || 0;
            if (typeof s.audioLevel === "number") level = s.audioLevel;
          }
          if (s.type === "outbound-rtp" && media !== "video") outBytes += s.bytesSent || 0;
          // Everything on the wire, whatever carries the voice (RTP or a data channel).
          if (s.type === "transport" || s.type === "candidate-pair") {
            netIn = Math.max(netIn, s.bytesReceived || 0);
            netOut = Math.max(netOut, s.bytesSent || 0);
          }
        });
        if (inBytes || outBytes || netIn || netOut) report({ kind: "pc.audio", id, inBytes, outBytes, level, netIn, netOut, types: Object.keys(kinds).sort().join(",") });
      } catch {}
    }, 5000);
    return pc;
  };
  window.RTCPeerConnection.prototype = Orig.prototype;
  Object.setPrototypeOf(window.RTCPeerConnection, Orig);
};

// The other side's voice: everything the browser plays goes to a virtual sound card (see start.sh), recorded only during a test call.
const RATE = 16000;
function recordHeard() {
  const parts = [];
  const rec = spawn("parec", ["-d", "call.monitor", "--format=s16le", `--rate=${RATE}`, "--channels=1", "--latency-msec=50"]);
  rec.stdout.on("data", (d) => parts.push(d));
  rec.stderr.on("data", (d) => log("recorder:", String(d).trim().slice(0, 200)));
  rec.on("error", (e) => log("recorder failed:", e.message));
  return async () => {
    const closed = new Promise((ok) => rec.once("close", ok));
    rec.kill("SIGINT");
    await Promise.race([closed, sleep(3000)]);
    const raw = Buffer.concat(parts);
    const pcm = raw.subarray(0, raw.length - (raw.length % 2));
    const head = Buffer.alloc(44);
    head.write("RIFF", 0); head.writeUInt32LE(36 + pcm.length, 4); head.write("WAVEfmt ", 8); head.writeUInt32LE(16, 16);
    head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(RATE, 24); head.writeUInt32LE(RATE * 2, 28);
    head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write("data", 36); head.writeUInt32LE(pcm.length, 40);
    fs.writeFileSync(`${DATA}/heard.wav`, Buffer.concat([head, pcm]));
    // Loudness of each second (0 = silence, 32767 = full scale).
    const perSecond = [];
    for (let at = 0; at < pcm.length; at += RATE * 2) {
      const n = Math.min(RATE, (pcm.length - at) / 2);
      let sum = 0;
      for (let i = 0; i < n; i++) sum += pcm.readInt16LE(at + i * 2) ** 2;
      perSecond.push(Math.round(Math.sqrt(sum / n)));
    }
    return { seconds: +(pcm.length / 2 / RATE).toFixed(1), perSecond };
  };
}

log(`starting the browser${TARGET ? ` (test chat: ...${TARGET.slice(-2)})` : ""}${DIAL ? ", DIAL=1" : ""}`);
const context = await chromium.launchPersistentContext(`${DATA}/profile`, {
  channel: CHANNEL,
  headless: process.env.SPIKE_HEADLESS === "1",
  viewport: { width: 1280, height: 800 },
  locale: "en-US",
  permissions: ["microphone", "camera"],
  args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
});

const lastAudio = new Map();
await context.exposeBinding("__spikeReport", (_src, e) => {
  const at = new Date().toISOString();
  if (e.kind === "getUserMedia") {
    result.webrtc.getUserMedia.push({ at, audio: e.audio, video: e.video });
    log(`page asked for the microphone${e.video ? " and camera" : ""}`);
  } else if (e.kind === "pc.created") {
    result.webrtc.peerConnections++;
    log(`WebRTC connection #${e.id} created`);
  } else if (e.kind === "pc.audio") {
    lastAudio.set(e.id, e);
    return; // only the latest numbers are kept; they are written out at the end of the call
  } else {
    log(`WebRTC #${e.id}: ${e.kind === "pc.state" ? e.state : `remote ${e.track} track`}`);
  }
  if (result.webrtc.events.length < 200) result.webrtc.events.push({ at, ...e });
});
await context.addInitScript(WEBRTC_PROBE);

// A call may open in a window of its own: every new window is recorded and photographed.
context.on("page", async (p) => {
  const i = result.windows.length;
  result.windows.push({ at: new Date().toISOString(), url: p.url() });
  log(`a new window opened (#${i})`);
  await p.waitForLoadState("domcontentloaded").catch(() => {});
  result.windows[i].url = p.url();
  await shot(p, `window-${i}`);
  save();
});

const page = context.pages()[0] ?? (await context.newPage());
result.browser = `${CHANNEL ?? "chromium"} ${context.browser()?.version() ?? ""}`.trim();
await page.goto(BASE, { waitUntil: "domcontentloaded" });
result.userAgent = await page.evaluate(() => navigator.userAgent).catch(() => null);
log(`opened WhatsApp Web with ${result.browser}`);

// 1) Log in: the QR is printed here (scan it from the TEST phone: Linked devices → Link a device) and saved as data/qr.png.
let lastRef = "";
const loginDeadline = Date.now() + 5 * 60_000;
while (Date.now() < loginDeadline) {
  if (await page.locator(LOGGED_IN).first().isVisible().catch(() => false)) break;
  const ref = await page.locator("[data-ref]").first().getAttribute("data-ref").catch(() => null);
  if (ref && ref !== lastRef) {
    lastRef = ref;
    qrcode.generate(ref, { small: true }, (q) => console.log(q));
    await shot(page, "qr");
    log("scan this QR with the TEST phone (it changes every ~20s; a new one is printed)");
  }
  await sleep(2000);
}
result.loggedIn = await page.locator(LOGGED_IN).first().isVisible().catch(() => false);
await shot(page, "after-login");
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
  const call = page.locator(CALL_BUTTON).first();
  result.callButton = await call.isVisible().catch(() => false);
  await shot(page, "chat-header");
  log("header buttons:", JSON.stringify(result.headerButtons));
  log(result.callButton ? "CALL BUTTON FOUND" : "NO call button in this browser (see data/chat-header.png)");
  save();

  // 3+4+5) A real test call to our own phone, only when asked.
  if (DIAL && result.callButton) {
    log(`DIALING the test phone for ${CALL_SECONDS}s. On the phone: answer, and listen for a beep tone.`);
    const stopRecording = recordHeard();
    await call.click().catch((e) => log("click failed", e.message));
    // Some versions ask "Voice call?" first: confirm only a button that says so.
    await sleep(1500);
    await page.locator('[role="dialog"] button:has-text("Call"), [role="dialog"] button:has-text("Voice call")').first().click({ timeout: 2000 }).catch(() => {});
    const seen = [];
    // The call ends at this time whatever happens on screen (a hang must never keep the other phone ringing).
    const hangUpAt = Date.now() + CALL_SECONDS * 1000;
    for (let i = 0; Date.now() < hangUpAt; i++) {
      await sleep(3000);
      for (const [n, p] of context.pages().entries()) if (Date.now() < hangUpAt) await shot(p, `call-${String(i).padStart(2, "0")}-w${n}`);
      for (const p of context.pages()) {
        const text = await Promise.race([
          p.locator('[role="dialog"], [data-animate-modal-popup="true"], [role="alert"]').allInnerTexts().catch(() => []),
          sleep(2000).then(() => []),
        ]);
        if (text.length) seen.push(text.join(" / ").slice(0, 300));
      }
      if (lastAudio.size) log("audio so far:", JSON.stringify([...lastAudio.values()].map((a) => ({ id: a.id, in: a.inBytes, out: a.outBytes, level: a.level, netIn: a.netIn, netOut: a.netOut, types: a.types }))));
    }
    for (const p of context.pages()) await p.locator(END_BUTTON).first().click({ timeout: 2000 }).catch(() => {});
    log("hung up");
    const heard = await stopRecording().catch((e) => ({ error: e.message }));
    log("recorded the other side to data/heard.wav; loudness per second:", JSON.stringify(heard));
    await sleep(2000);
    result.dial = { clicked: true, dialogs: [...new Set(seen)], audio: [...lastAudio.values()], heard };
    log("call attempt done. Dialogs seen:", JSON.stringify(result.dial.dialogs));
    log(
      result.webrtc.peerConnections
        ? `the call used WebRTC in the page (${result.webrtc.peerConnections} connection(s)); audio: ${JSON.stringify(result.dial.audio)}`
        : "NO WebRTC connection was seen in the page: the call audio does not pass through the page's WebRTC",
    );
    save();
  } else if (DIAL) {
    log("DIAL=1 but no call button: nothing dialled.");
  }
}

// 6) How long does the session stay logged in? A line at every check until stopped.
log(`watching the session (a check every ${Math.round(WATCH_MS / 1000)}s). Stop with: docker compose down`);
for (let i = 1; !WATCH_LIMIT || i <= WATCH_LIMIT; i++) {
  await sleep(WATCH_MS);
  const ok = await page.locator(LOGGED_IN).first().isVisible().catch(() => false);
  const hours = ((Date.now() - started) / 3_600_000).toFixed(1);
  result.health.push({ at: new Date().toISOString(), hours, loggedIn: ok });
  save();
  log(`after ${hours}h: ${ok ? "still logged in" : "LOGGED OUT"}`);
  if (!ok) {
    await shot(page, "logged-out");
    break;
  }
}
await context.close();
