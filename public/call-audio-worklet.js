// The sound of a call in the employee's page. The line speaks 16 kHz, 16-bit, mono; the page may run at any rate.
const LINE_RATE = 16000;

/**
 * Changes the rate cleanly (windowed sinc). Simple averaging or straight lines between samples make a voice dull or harsh.
 * `step` = input samples per output sample. `at(buf, pos)` needs `reach` samples on both sides of pos.
 */
class Smooth {
  constructor(step) {
    const cut = 0.94 * Math.min(1, 1 / step);
    this.reach = Math.ceil(16 * Math.max(1, step));
    this.fine = 256;
    this.table = new Float32Array(this.reach * this.fine + 2);
    for (let i = 0; i < this.reach * this.fine; i++) {
      const x = i / this.fine, w = x / this.reach, a = Math.PI * cut * x;
      this.table[i] = cut * (x ? Math.sin(a) / a : 1) * (0.42 + 0.5 * Math.cos(Math.PI * w) + 0.08 * Math.cos(2 * Math.PI * w));
    }
  }
  at(buf, pos) {
    const mid = Math.floor(pos);
    let sum = 0;
    for (let i = mid - this.reach + 1; i <= mid + this.reach; i++) sum += buf[i] * this.table[Math.round(Math.abs(pos - i) * this.fine)];
    return sum;
  }
}

/** Microphone → 40 ms pieces for the line. */
class CallMic extends AudioWorkletProcessor {
  constructor() {
    super();
    this.step = sampleRate / LINE_RATE;
    this.smooth = new Smooth(this.step);
    this.buf = new Float32Array(this.smooth.reach * 2 + 4096); this.len = this.smooth.reach; this.pos = this.smooth.reach;
    this.out = new Int16Array(640); this.n = 0;
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    this.buf.set(ch, this.len); this.len += ch.length;
    const reach = this.smooth.reach;
    for (; Math.floor(this.pos) + reach < this.len; this.pos += this.step) {
      this.out[this.n++] = Math.round(Math.max(-1, Math.min(1, this.smooth.at(this.buf, this.pos))) * 32767);
      if (this.n === this.out.length) {
        const full = this.out;
        this.out = new Int16Array(640); this.n = 0;
        this.port.postMessage(full.buffer, [full.buffer]);
      }
    }
    const drop = Math.max(0, Math.floor(this.pos) - reach);
    this.buf.copyWithin(0, drop, this.len); this.len -= drop; this.pos -= drop;
    return true;
  }
}

/** The customer's voice → loudspeaker. Starts with 120 ms waiting; more than 500 ms waiting is cut, so talk stays live. */
class CallSpeaker extends AudioWorkletProcessor {
  constructor() {
    super();
    this.step = LINE_RATE / sampleRate;
    this.smooth = new Smooth(this.step);
    this.reach = this.smooth.reach;
    this.buf = new Float32Array(LINE_RATE); this.len = this.reach; this.pos = this.reach; this.playing = false;
    this.port.onmessage = (e) => {
      const pcm = new Int16Array(e.data);
      this.forget(Math.floor(this.pos) - this.reach);
      const waiting = this.len - Math.floor(this.pos) + pcm.length;
      if (waiting > 8000) { this.pos += Math.min(waiting - 1920, this.len - Math.floor(this.pos)); this.forget(Math.floor(this.pos) - this.reach); }
      const n = Math.min(pcm.length, this.buf.length - this.len);
      for (let i = 0; i < n; i++) this.buf[this.len + i] = pcm[i] / 32768;
      this.len += n;
      if (this.len - this.pos >= 1920) this.playing = true;
    };
  }
  forget(n) {
    if (n <= 0) return;
    this.buf.copyWithin(0, n, this.len); this.len -= n; this.pos -= n;
  }
  process(_inputs, outputs) {
    const channels = outputs[0], out = channels[0];
    for (let i = 0; i < out.length; i++) {
      if (!this.playing || Math.floor(this.pos) + this.reach >= this.len) { this.playing = false; out[i] = 0; continue; }
      out[i] = this.smooth.at(this.buf, this.pos);
      this.pos += this.step;
    }
    for (let c = 1; c < channels.length; c++) channels[c].set(out);
    return true;
  }
}

registerProcessor("call-mic", CallMic);
registerProcessor("call-speaker", CallSpeaker);
