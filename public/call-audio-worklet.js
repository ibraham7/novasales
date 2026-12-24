// The sound of a call in the employee's page. The line speaks 16 kHz, 16-bit, mono; the page may run at any rate.
const LINE_RATE = 16000;

/** Microphone → 40 ms pieces for the line. Each output sample is the average of the input it covers. */
class CallMic extends AudioWorkletProcessor {
  constructor() {
    super();
    this.step = sampleRate / LINE_RATE;
    this.sum = 0; this.count = 0; this.pos = 0;
    this.out = new Int16Array(640); this.n = 0;
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    for (let i = 0; i < ch.length; i++) {
      this.sum += ch[i]; this.count++; this.pos++;
      if (this.pos < this.step) continue;
      this.pos -= this.step;
      const v = Math.max(-1, Math.min(1, this.sum / this.count));
      this.sum = 0; this.count = 0;
      this.out[this.n++] = Math.round(v * 32767);
      if (this.n === this.out.length) {
        const full = this.out;
        this.out = new Int16Array(640); this.n = 0;
        this.port.postMessage(full.buffer, [full.buffer]);
      }
    }
    return true;
  }
}

/** The customer's voice → loudspeaker. Waits for 80 ms before it starts; more than 400 ms waiting is cut, so talk stays live. */
class CallSpeaker extends AudioWorkletProcessor {
  constructor() {
    super();
    this.step = LINE_RATE / sampleRate;
    this.buf = new Float32Array(LINE_RATE); this.len = 0; this.pos = 0; this.playing = false;
    this.port.onmessage = (e) => {
      const pcm = new Int16Array(e.data);
      const read = Math.floor(this.pos);
      this.buf.copyWithin(0, read, this.len); this.len -= read; this.pos -= read;
      if (this.len + pcm.length > 6400) {
        const drop = Math.min(this.len, this.len + pcm.length - 1600);
        this.buf.copyWithin(0, drop, this.len); this.len -= drop; this.pos = 0;
      }
      const n = Math.min(pcm.length, this.buf.length - this.len);
      for (let i = 0; i < n; i++) this.buf[this.len + i] = pcm[i] / 32768;
      this.len += n;
      if (this.len >= 1280) this.playing = true;
    };
  }
  process(_inputs, outputs) {
    const channels = outputs[0], out = channels[0];
    for (let i = 0; i < out.length; i++) {
      const at = Math.floor(this.pos);
      if (!this.playing || at + 1 >= this.len) { this.playing = false; out[i] = 0; continue; }
      const f = this.pos - at;
      out[i] = this.buf[at] * (1 - f) + this.buf[at + 1] * f;
      this.pos += this.step;
    }
    for (let c = 1; c < channels.length; c++) channels[c].set(out);
    return true;
  }
}

registerProcessor("call-mic", CallMic);
registerProcessor("call-speaker", CallSpeaker);
