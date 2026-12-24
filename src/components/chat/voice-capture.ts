import { MAX_RECORD_SECONDS, loudness, pickRecordingMime, recordingFileName } from "@/lib/voice-recording";

/** One bar of the waveform covers this much time. */
export const BAR_MS = 80;

/** One voice note being recorded: the microphone, the recorder, and how loud each moment was (for the waveform). */
export class VoiceCapture {
  readonly bars: number[] = [];
  private chunks: Blob[] = [];
  private spoken = 0;
  private since: number | null = null;
  private timer: number;
  private samples: Float32Array<ArrayBuffer>;
  private closed = false;

  private constructor(
    private stream: MediaStream,
    private rec: MediaRecorder,
    private audio: AudioContext,
    private meter: AnalyserNode,
    private mime: string,
    events: { onLimit: () => void; onInterrupted: () => void },
  ) {
    this.samples = new Float32Array(meter.fftSize);
    rec.ondataavailable = (e) => { if (e.data.size > 0) this.chunks.push(e.data); };
    rec.start();
    this.since = performance.now();
    this.timer = window.setInterval(() => {
      if (this.since === null) return;
      this.bars.push(this.level());
      if (this.elapsed() >= MAX_RECORD_SECONDS * 1000) events.onLimit();
    }, BAR_MS);
    // The microphone was taken away (unplugged, a phone call): what was said until now is kept.
    stream.getAudioTracks()[0]?.addEventListener("ended", () => { if (!this.closed) { this.hold(); events.onInterrupted(); } });
  }

  /** Asks for the microphone and starts at once. Throws when it is refused or missing. */
  static async open(events: { onLimit: () => void; onInterrupted: () => void }): Promise<VoiceCapture> {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    try {
      const mime = pickRecordingMime((m) => MediaRecorder.isTypeSupported(m));
      const rec = new MediaRecorder(stream, { mimeType: mime });
      const audio = new AudioContext();
      void audio.resume();
      const meter = audio.createAnalyser();
      meter.fftSize = 1024;
      audio.createMediaStreamSource(stream).connect(meter);
      return new VoiceCapture(stream, rec, audio, meter, mime, events);
    } catch (e) {
      stream.getTracks().forEach((t) => t.stop());
      throw e;
    }
  }

  /** How loud it is right now, 0 to 1. */
  level(): number {
    if (this.since === null) return 0;
    this.meter.getFloatTimeDomainData(this.samples);
    return loudness(this.samples);
  }
  /** Milliseconds recorded, pauses left out. */
  elapsed(): number {
    return this.spoken + (this.since === null ? 0 : performance.now() - this.since);
  }
  get canResume() { return this.rec.state === "paused"; }

  private hold() {
    if (this.since !== null) this.spoken += performance.now() - this.since;
    this.since = null;
  }
  /** Pauses, and returns what was recorded so far for listening. */
  async pause(): Promise<Blob> {
    this.hold();
    if (this.rec.state === "recording") this.rec.pause();
    if (this.rec.state === "paused") {
      await new Promise<void>((done) => {
        const ready = () => { window.clearTimeout(late); done(); };
        const late = window.setTimeout(ready, 1000);
        this.rec.addEventListener("dataavailable", ready, { once: true });
        this.rec.requestData();
      });
    }
    return new Blob(this.chunks, { type: this.mime });
  }
  resume() {
    if (!this.canResume) return;
    this.rec.resume();
    this.since = performance.now();
  }
  /** Ends the recording and gives the file. */
  async finish(): Promise<File> {
    this.hold();
    if (this.rec.state !== "inactive") {
      await new Promise<void>((done) => { this.rec.addEventListener("stop", () => done(), { once: true }); this.rec.stop(); });
    }
    this.close();
    return new File(this.chunks, recordingFileName(this.mime, Date.now()), { type: this.mime });
  }
  cancel() {
    if (this.rec.state !== "inactive") this.rec.stop();
    this.close();
  }
  private close() {
    this.closed = true;
    this.since = null;
    window.clearInterval(this.timer);
    this.stream.getTracks().forEach((t) => t.stop());
    void this.audio.close().catch(() => {});
  }
}

/** Plays a paused recording. The sound is decoded first, so its length is exact and jumping works in every format. */
export class VoicePreview {
  private audio = new AudioContext();
  private node: AudioBufferSourceNode | null = null;
  private from = 0;
  private at = 0;
  private constructor(private buffer: AudioBuffer, private onEnd: () => void) {}
  static async open(blob: Blob, onEnd: () => void): Promise<VoicePreview> {
    // 16 kHz is plenty for listening and keeps a long note small in memory.
    const buffer = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(await blob.arrayBuffer());
    return new VoicePreview(buffer, onEnd);
  }
  get playing() { return !!this.node; }
  get duration() { return this.buffer.duration; }
  position() { return Math.min(this.duration, this.node ? this.from + (this.audio.currentTime - this.at) : this.from); }
  play() {
    if (this.node) return;
    if (this.from >= this.duration - 0.05) this.from = 0;
    void this.audio.resume();
    const node = this.audio.createBufferSource();
    node.buffer = this.buffer;
    node.connect(this.audio.destination);
    node.onended = () => { if (this.node === node) { this.node = null; this.from = 0; this.onEnd(); } };
    this.at = this.audio.currentTime;
    node.start(0, this.from);
    this.node = node;
  }
  pause() {
    const node = this.node;
    if (!node) return;
    this.from = this.position();
    this.node = null;
    node.stop();
  }
  seek(ratio: number) {
    const playing = this.playing;
    this.pause();
    this.from = Math.max(0, Math.min(1, ratio)) * this.duration;
    if (playing) this.play();
  }
  close() { this.pause(); void this.audio.close().catch(() => {}); }
}
