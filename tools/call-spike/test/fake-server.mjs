// A stand-in for WhatsApp Web, only to check spike.mjs itself (no WhatsApp, no network): a QR that turns into a chat list,
// a chat with a call button, and a call that opens its own window and sends the fake microphone over a local WebRTC loop.
import http from "node:http";

const PORT = Number(process.env.PORT) || 8099;

const page = (body) => `<!doctype html><html><head><meta charset="utf-8"><title>fake</title></head><body>${body}</body></html>`;

const HOME = page(`<div id="app"></div><script>
  const app = document.getElementById("app");
  const loggedIn = () => { app.innerHTML = '<div id="pane-side">chats</div>'; localStorage.setItem("in", "1"); };
  if (localStorage.getItem("in")) loggedIn();
  else { app.innerHTML = '<div data-ref="FAKE-QR-1">qr</div>'; setTimeout(() => app.firstChild.setAttribute("data-ref", "FAKE-QR-2"), 2500); setTimeout(loggedIn, 5000); }
</script>`);

const CHAT = page(`<div id="pane-side">chats</div><div id="main"><header>
  <span aria-label="Contact name">test</span><button aria-label="Voice call" id="call">call</button><button aria-label="Search">s</button>
</header></div><script>
  document.getElementById("call").onclick = async () => {
    window.open("/call-window", "call", "width=400,height=600");
    const mic = await navigator.mediaDevices.getUserMedia({ audio: true });
    const a = new RTCPeerConnection(), b = new RTCPeerConnection();
    a.onicecandidate = (e) => e.candidate && b.addIceCandidate(e.candidate);
    b.onicecandidate = (e) => e.candidate && a.addIceCandidate(e.candidate);
    mic.getTracks().forEach((t) => a.addTrack(t, mic));
    await a.setLocalDescription(await a.createOffer()); await b.setRemoteDescription(a.localDescription);
    await b.setLocalDescription(await b.createAnswer()); await a.setRemoteDescription(b.localDescription);
    // The "customer": a 700 Hz tone, played the way a page plays sound. heard.wav must contain it.
    const ctx = new AudioContext(), tone = ctx.createOscillator(), vol = ctx.createGain();
    tone.frequency.value = 700; vol.gain.value = 0.3; tone.connect(vol).connect(ctx.destination); tone.start();
    const d = document.createElement("div"); d.setAttribute("role", "dialog"); d.textContent = "Calling test…";
    const end = document.createElement("button"); end.setAttribute("aria-label", "End call"); end.onclick = () => { a.close(); b.close(); ctx.close(); d.remove(); };
    d.appendChild(end); document.body.appendChild(d);
  };
</script>`);

const CALL_WINDOW = page(`<div role="dialog">Ringing…</div>`);

http
  .createServer((req, res) => {
    const path = new URL(req.url, "http://x").pathname;
    const html = path.startsWith("/send") ? CHAT : path.startsWith("/call-window") ? CALL_WINDOW : HOME;
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(html);
  })
  .listen(PORT, "127.0.0.1", () => console.log(`fake WhatsApp on http://127.0.0.1:${PORT}`));
