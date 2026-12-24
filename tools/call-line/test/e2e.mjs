// The whole service against a fake WhatsApp page: no WhatsApp, no real call. Run inside the image (see README).
// The voice is sent unevenly, like a weak connection; the page counts holes in it.
// The «customer» plays 700 Hz; the «employee» sends 1100 Hz. Each side must hear the other's tone and not its own.
import http from "node:http";
import { spawn } from "node:child_process";
import fs from "node:fs";
import { createHmac, randomUUID } from "node:crypto";
import WebSocket from "ws";

const SECRET = "test-secret-".repeat(4), ORIGIN = "http://app.test";
const PHONE = { answers: "900000000001", silent: "900000000002", leaves: "900000000003", none: "900000000004", forbidden: "900000000009" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const reports = [], events = [];

const page = `<!doctype html><meta charset=utf-8><div id=pane-side>chats</div><script>
let phone = new URL(location).searchParams.get("phone"); const tell = (e) => fetch("/event", { method: "POST", body: JSON.stringify(e) });
tell({ load: true });
document.addEventListener("click", (e) => { const a = e.target.closest?.("a[href^='https://wa.me/']"); if (a) { e.preventDefault(); phone = a.href.split("/").pop(); open(); } });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") document.getElementById("main")?.remove(); });
const open = () => setTimeout(() => {
  const phone = currentPhone(); document.getElementById("main")?.remove();
  const m = document.createElement("div"); m.id = "main";
  m.innerHTML = '<header><button aria-label="مكالمة فيديو" id=v>v</button>' + (phone.endsWith("4") ? "" : '<button aria-label="مكالمة صوتية" id=c>c</button>') + "</header><p>12:30</p>";
  document.body.append(m);
  v.onclick = () => tell({ video: true });
  if (window.c) c.onclick = async () => {
    tell({ dialled: phone });
    const box = document.createElement("div");
    box.innerHTML = '<div><span>Customer</span><span id=s>جارٍ الرنين</span></div><button aria-label="إنهاء المكالمة">x</button>';
    document.body.append(box);
    const mic = await navigator.mediaDevices.getUserMedia({ audio: true }), ctx = new AudioContext();
    const an = ctx.createAnalyser(); an.fftSize = 8192; const src = ctx.createMediaStreamSource(mic); src.connect(an);
    await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob(['registerProcessor("holes",class extends AudioWorkletProcessor{constructor(){super();this.run=0;this.on=0;this.holes=0;this.t=0;this.port.onmessage=()=>this.port.postMessage([this.holes,this.t/sampleRate])}process(i){const c=i[0][0];if(c)for(const x of c){if(this.on)this.t++;if(Math.abs(x)<0.002){if(++this.run===240&&this.on)this.holes++}else{this.run=0;this.on=1}}return true}})'], { type: "text/javascript" })));
    const holes = new AudioWorkletNode(ctx, "holes"); src.connect(holes); let count = [0, 0]; holes.port.onmessage = (e) => (count = e.data);
    let timer; const end = (by) => { clearInterval(timer); ctx.close(); mic.getTracks().forEach((t) => t.stop()); box.remove(); tell({ ended: by, phone }); };
    box.querySelector("button").onclick = () => end("button");
    if (phone.endsWith("2")) return;
    setTimeout(() => {
      if (!box.isConnected) return;
      const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = 700; g.gain.value = 0.3; o.connect(g).connect(ctx.destination); o.start();
      let n = 0; s.textContent = "0:00";
      timer = setInterval(() => {
        s.textContent = "٠:٠" + (++n % 10);
        const f = new Float32Array(an.frequencyBinCount); an.getFloatFrequencyData(f);
        const top = f.indexOf(Math.max(...f)) * ctx.sampleRate / an.fftSize, at = (hz) => f[Math.round(hz * an.fftSize / ctx.sampleRate)];
        holes.port.postMessage(0); tell({ phone, holes: count[0], secs: +count[1].toFixed(1), heardHz: Math.round(top), db1100: Math.round(at(1100)), db700: Math.round(at(700)) });
        if (phone.endsWith("3") && n === 3) end("customer");
      }, 1000);
    }, 2000);
  };
}, 500);
function currentPhone() { return phone; }
if (phone) open();
</script>`;
http.createServer((req, res) => {
  let b = ""; req.on("data", (d) => (b += d)).on("end", () => {
    if (req.url === "/event") events.push(JSON.parse(b));
    else if (req.url === "/report") {
      if (req.headers["x-call-signature"] !== createHmac("sha256", SECRET).update(b).digest("base64url")) reports.push({ BAD: true });
      else reports.push(JSON.parse(b));
    } else return res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page);
    res.end("ok");
  });
}).listen(8099);

fs.mkdirSync("/tmp/line", { recursive: true });
const svc = spawn("sh", ["start.sh"], { stdio: "inherit", env: { ...process.env, CALL_LINE_SECRET: SECRET, CALL_LINE_CALLBACK: "http://127.0.0.1:8099/report", CALL_LINE_ORIGIN: ORIGIN, CALL_LINE_NUMBERS: [PHONE.answers, PHONE.silent, PHONE.leaves, PHONE.none].join(","), LINE_BASE: "http://127.0.0.1:8099", LINE_DATA: "/tmp/line", LINE_RING_MS: "5000" } });
for (let i = 0; i < 60; i++) { if ((await fetch("http://127.0.0.1:8095").then((r) => r.json()).catch(() => ({}))).ready) break; await sleep(500); }

const ticket = (phone, callId = randomUUID(), secret = SECRET) => { const b = Buffer.from(JSON.stringify({ callId, phone, exp: Date.now() + 60_000 })).toString("base64url"); return `${b}.${createHmac("sha256", secret).update(b).digest("base64url")}`; };
/** One call as the employee's page makes it; `during` may hang up. */
function agent(t, { origin = ORIGIN, during } = {}) {
  return new Promise((done) => {
    const ws = new WebSocket("ws://127.0.0.1:8095", { origin }), got = [], sound = [];
    let n = 0, timer;
    ws.on("open", () => {
      ws.send(JSON.stringify({ ticket: t }));
      const t0 = Date.now(); let k = 0;
      timer = setInterval(() => { while (k * 40 + Math.abs(Math.sin(k * 7)) * 50 <= Date.now() - t0) { k++; const a = new Int16Array(640); for (let i = 0; i < 640; i++) a[i] = 9000 * Math.sin((2 * Math.PI * 1100 * n++) / 16000); if (ws.readyState === 1) ws.send(Buffer.from(a.buffer)); } }, 5);
    });
    ws.on("message", (d, bin) => { if (bin) return sound.push(d); const m = JSON.parse(d); got.push(m); during?.(m, ws); });
    ws.on("close", () => { clearInterval(timer); done({ got, last: got.at(-1), sound: Buffer.concat(sound) }); });
  });
}
const strength = (pcm, hz) => { const d = new Int16Array(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.length - (pcm.length % 2))).slice(-32000, -8000); let a = 0, b = 0; d.forEach((x, i) => { a += x * Math.cos((2 * Math.PI * hz * i) / 16000); b += x * Math.sin((2 * Math.PI * hz * i) / 16000); }); return Math.round((2 * Math.hypot(a, b)) / d.length); };
const free = async () => { for (let i = 0; i < 40; i++) { if (!(await fetch("http://127.0.0.1:8095").then((r) => r.json())).busy) return; await sleep(250); } };
let bad = 0;
const check = (name, ok, info = "") => { if (!ok) bad++; console.log(ok ? "PASS" : "FAIL", name, info); };

let r = await agent(ticket(PHONE.answers), { origin: "http://evil.test" });
check("another site is refused", r.last.code === "origin");
r = await agent(ticket(PHONE.answers, randomUUID(), "wrong".repeat(10)));
check("a forged ticket is refused", r.last.code === "ticket");
r = await agent(ticket(PHONE.forbidden));
check("a number not on the list is refused", r.last.code === "number");
check("nothing was dialled so far", !events.some((e) => e.dialled));

let second = null;
const id = randomUUID(), t1 = ticket(PHONE.answers, id);
r = await agent(t1, { during: (m, ws) => { if (m.status === "in_call") { second = agent(ticket(PHONE.answers)); setTimeout(() => ws.send('{"type":"hangup"}'), 6000); } } });
check("answered call: ringing, in_call, answered", r.got.map((m) => m.status).join() === "ringing,in_call,answered", JSON.stringify(r.last));
check("its length is right", r.last.seconds >= 5 && r.last.seconds <= 8);
check("the employee hears the customer", strength(r.sound, 700) > 2000 && strength(r.sound, 1100) < 200, `700Hz=${strength(r.sound, 700)} 1100Hz=${strength(r.sound, 1100)}`);
const heard = events.filter((e) => e.heardHz).at(-1);
check("the customer hears the employee", Math.abs(heard.heardHz - 1100) < 15 && heard.db1100 > -45 && heard.db1100 - heard.db700 > 25, JSON.stringify(heard));
check("no holes in the employee's voice", heard.holes <= 1 && heard.secs > 3, JSON.stringify({ holes: heard.holes, secs: heard.secs }));
check("a second call meanwhile is «busy»", (await second).last.code === "busy");
await free();
check("the call was hung up in WhatsApp", events.some((e) => e.ended === "button"));
check("a used ticket does not work again", (await agent(t1)).last.code === "ticket");

r = await agent(ticket(PHONE.leaves)); await free();
check("the customer hangs up", r.last.status === "answered" && r.last.final, JSON.stringify(r.last));
r = await agent(ticket(PHONE.silent)); await free();
check("no answer", r.last.status === "no_answer", JSON.stringify(r.last));
const gone = randomUUID();
await agent(ticket(PHONE.silent, gone), { during: (m, ws) => m.status === "ringing" && setTimeout(() => ws.terminate(), 1000) }); await free(); await sleep(500);
check("a page that vanishes ends the call", reports.some((x) => x.callId === gone && x.status === "cancelled"));
check("every call went to the right person", events.filter((e) => e.dialled).map((e) => e.dialled).join() === [PHONE.answers, PHONE.leaves, PHONE.silent, PHONE.silent].join());
check("WhatsApp was loaded only once", events.filter((e) => e.load).length === 1, `loads=${events.filter((e) => e.load).length}`);
check("the video button was never pressed", !events.some((e) => e.video));
check("reports are signed and in order", !reports.some((x) => x.BAD) && reports.filter((x) => x.callId === id).map((x) => x.status).join() === "ringing,in_call,answered");
if (process.env.SLOW !== "0") { r = await agent(ticket(PHONE.none)); check("no call button: a clear failure", r.last.status === "failed" && !!r.last.reason, JSON.stringify(r.last)); await free(); }
console.log(bad ? `${bad} FAILED` : "ALL PASSED");
svc.kill("SIGTERM");
await sleep(1500);
process.exit(bad ? 1 : 0);
