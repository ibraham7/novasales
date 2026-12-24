// The calling service. The employee's page opens a WebSocket with a ticket signed by the app; the service places one voice call
// from the company's WhatsApp and carries the sound both ways (16 kHz, 16-bit, mono). Nothing said in a call is stored.
import http from "node:http";
import { spawn } from "node:child_process";
import { WebSocketServer } from "ws";
import { openWhatsApp } from "./whatsapp.mjs";
import { Pacer, mayCall, outcome, readTicket, sign } from "./rules.mjs";

const env = process.env;
const SECRET = env.CALL_LINE_SECRET || "";
const RING_MS = Number(env.LINE_RING_MS) || 60_000;
const MAX_CALL_MS = Number(env.LINE_MAX_CALL_MS) || 30 * 60_000;
const log = (...a) => console.log(`[line ${new Date().toISOString().slice(0, 19)}]`, ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (SECRET.length < 32) { log("CALL_LINE_SECRET is missing or too short"); process.exit(2); }

const wa = await openWhatsApp({ base: env.LINE_BASE || "https://web.whatsapp.com", data: env.LINE_DATA || "/data", log });
let stopping = false;
// Docker starts a fresh one.
wa.onClosed(() => { if (!stopping) { log("the browser closed"); process.exit(1); } });

let ready = false;
let call = null;
const used = new Map();
(async function watch() {
  for (;;) {
    if (!call) {
      const now = await wa.loggedIn();
      if (now !== ready) log(now ? "WhatsApp is logged in" : "WhatsApp is not logged in");
      ready = now;
      if (!now) await wa.showQr();
    }
    await sleep(ready ? 15_000 : 2_000);
  }
})();

/** Tells the app how the call is going. Tried again for about a minute, so a short restart of the site loses nothing. */
async function report(body) {
  const text = JSON.stringify({ ...body, at: Date.now() });
  for (let i = 0; i < 6; i++) {
    try {
      const r = await fetch(env.CALL_LINE_CALLBACK, { method: "POST", headers: { "content-type": "application/json", "x-call-signature": sign(text, SECRET) }, body: text, signal: AbortSignal.timeout(8000) });
      if (r.ok) return;
      if (r.status < 500) return log("the app refused a report:", r.status);
    } catch {}
    await sleep(2000 * (i + 1));
  }
  log("a report could not be delivered for call", body.callId);
}

async function place(ws, ticket) {
  const say = (m) => ws.readyState === 1 && ws.send(JSON.stringify(m));
  let by = null; // who ended it: agent, customer, timeout, error
  let answeredAt = null, busyText = false, reason = null, ear = null, mouth = null, timer = null;
  const pacer = new Pacer();
  // Reports go out in order.
  let reports = Promise.resolve();
  const tell = (status, more = {}) => {
    say({ type: "status", status, ...more });
    reports = reports.then(() => report({ callId: ticket.callId, status, ...more }));
  };
  ws.on("message", (d, binary) => {
    if (binary) { if (answeredAt) pacer.push(d); return; }
    try { if (JSON.parse(d.toString()).type === "hangup") by ??= "agent"; } catch {}
  });
  ws.on("close", () => { by ??= "agent"; });
  const audio = (cmd, args) => {
    const p = spawn(cmd, [...args, "--raw", "--format=s16le", "--rate=16000", "--channels=1", "--latency-msec=60"]);
    p.on("error", (e) => { log(cmd, "failed:", e.message); by ??= "error"; });
    p.stdin?.on("error", () => {});
    return p;
  };
  const startedAt = Date.now();
  log("call", ticket.callId, "starts");
  try {
    if (!(await wa.openChat(ticket.phone, () => by))) {
      if (!by) { by = "error"; reason = "لا يمكن الاتصال بهذا الرقم عبر واتساب"; await wa.shot("no-call-button"); }
    }
    if (!by) {
      log("chat open after", ((Date.now() - startedAt) / 1000).toFixed(1) + "s");
      await wa.dial();
      tell("ringing");
      ear = audio("parec", ["-d", "call.monitor"]);
      ear.stdout.on("data", (d) => { if (ws.readyState === 1 && ws.bufferedAmount < 64_000) ws.send(d); });
      mouth = audio("pacat", ["-d", "agent"]);
      timer = setInterval(() => { if (mouth.stdin.writable) mouth.stdin.write(pacer.take(performance.now())); }, 20);
      const dialledAt = Date.now();
      let seen = false, missing = 0;
      while (!by) {
        await sleep(400);
        const s = await Promise.race([wa.readCall().catch(() => null), sleep(4000).then(() => null)]);
        if (s?.open) {
          seen = true; missing = 0; busyText ||= s.busyText;
          if (s.seconds !== null && !answeredAt) { answeredAt = Date.now() - s.seconds * 1000; tell("in_call"); }
        } else if (s && seen && ++missing >= 3) by ??= "customer";
        if (!seen && Date.now() - dialledAt > 15_000) { by ??= "error"; reason = "لم تبدأ المكالمة في واتساب"; await wa.shot("call-not-started"); }
        if (!answeredAt && Date.now() - dialledAt > RING_MS) by ??= "timeout";
        if (answeredAt && Date.now() - answeredAt > MAX_CALL_MS) by ??= "timeout";
      }
    }
  } catch (e) {
    log("call error:", e.message.split("\n")[0]);
    by ??= "error";
    reason ??= "تعذر إجراء المكالمة";
  }
  const seconds = answeredAt ? Math.max(0, Math.round((Date.now() - answeredAt) / 1000)) : null;
  clearInterval(timer);
  ear?.kill();
  mouth?.kill();
  const status = outcome({ answered: !!answeredAt, by, busyText });
  tell(status, { seconds, reason, final: true });
  log("call", ticket.callId, "ended:", status, "by", by, seconds === null ? "" : `${seconds}s`);
  ws.close(1000);
  // The line stays taken until WhatsApp has really let go. If it cannot, a restart ends whatever is left of the call.
  await wa.hangUp().catch(async (e) => {
    log("could not hang up cleanly, restarting:", e.message.split("\n")[0]);
    await Promise.race([reports, sleep(10_000)]);
    process.exit(1);
  });
}

const server = http.createServer((_req, res) => {
  res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ready, busy: !!call }));
});
const wss = new WebSocketServer({ server, maxPayload: 32_000 });
wss.on("connection", (ws, req) => {
  ws.on("error", () => {});
  const refuse = (code, message) => { ws.send(JSON.stringify({ type: "refused", code, message })); ws.close(1008); };
  if (env.CALL_LINE_ORIGIN && req.headers.origin !== env.CALL_LINE_ORIGIN) return refuse("origin", "غير مسموح");
  const late = setTimeout(() => ws.terminate(), 10_000);
  ws.once("message", (d, binary) => {
    clearTimeout(late);
    let ticket = null;
    try { if (!binary) ticket = readTicket(JSON.parse(d.toString()).ticket, SECRET); } catch {}
    for (const [id, at] of used) if (Date.now() - at > 10 * 60_000) used.delete(id);
    if (!ticket || used.has(ticket.callId)) return refuse("ticket", "انتهت صلاحية الطلب، اضغط «اتصال» من جديد");
    used.set(ticket.callId, Date.now());
    const no = (code, status, message) => { refuse(code, message); void report({ callId: ticket.callId, status, reason: message, seconds: null, final: true }); };
    if (!mayCall(ticket.phone, env.CALL_LINE_NUMBERS)) return no("number", "failed", "الاتصال متاح حالياً لأرقام التجربة فقط");
    if (call) return no("busy", "busy", "الخط مشغول بمكالمة أخرى");
    if (!ready) return no("offline", "failed", "رقم الشركة غير متصل بواتساب");
    call = ticket.callId;
    place(ws, ticket).catch((e) => log("unexpected:", e.message)).finally(() => { call = null; });
  });
  // A page that vanished without closing (laptop lid, lost network) must not leave the customer on the line.
  let alive = true;
  ws.on("pong", () => { alive = true; });
  const beat = setInterval(() => { if (!alive) return ws.terminate(); alive = false; ws.ping(); }, 5000);
  ws.on("close", () => { clearInterval(beat); clearTimeout(late); });
});
server.listen(8095, () => log("ready on port 8095"));

for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, async () => {
  stopping = true;
  for (const c of wss.clients) c.close(1001);
  for (let i = 0; call && i < 20; i++) await sleep(500);
  await wa.close().catch(() => {});
  process.exit(0);
});
