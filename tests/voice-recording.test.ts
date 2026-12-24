import { test } from "node:test";
import assert from "node:assert/strict";
import { CANCEL_PX, LOCK_PX, MAX_RECORD_SECONDS, clock, dragResult, fitBars, loudness, pickRecordingMime, recordingFileName, releaseAction } from "../src/lib/voice-recording.ts";

test("the recording format is the first one the browser supports; webm when it says nothing", () => {
  assert.equal(pickRecordingMime(() => true), "audio/webm;codecs=opus");
  assert.equal(pickRecordingMime((m) => m === "audio/webm"), "audio/webm");
  assert.equal(pickRecordingMime((m) => m === "audio/mp4"), "audio/mp4", "Safari");
  assert.equal(pickRecordingMime(() => false), "audio/webm");
});

test("the timer reads m:ss", () => {
  assert.equal(clock(0), "0:00");
  assert.equal(clock(9), "0:09");
  assert.equal(clock(75), "1:15");
  assert.equal(clock(MAX_RECORD_SECONDS), "10:00");
});

test("the file name carries the right extension", () => {
  assert.equal(recordingFileName("audio/webm;codecs=opus", 5), "voice-5.webm");
  assert.equal(recordingFileName("audio/mp4", 5), "voice-5.m4a");
});

test("sliding right throws away, sliding up locks, and a small or wrong move does nothing", () => {
  assert.deepEqual(dragResult(40, -10), { x: 40, y: 0, action: null });
  assert.deepEqual(dragResult(10, -40), { x: 0, y: 40, action: null });
  assert.equal(dragResult(CANCEL_PX + 5, -20).action, "cancel");
  assert.equal(dragResult(20, -LOCK_PX - 5).action, "lock");
  assert.deepEqual(dragResult(-200, 200), { x: 0, y: 0, action: null });
});

test("letting go: a held note is sent, a mouse click records hands free, a short touch only explains", () => {
  assert.equal(releaseAction({ heldMs: 3000, mouse: false, ready: true }), "send");
  assert.equal(releaseAction({ heldMs: 3000, mouse: true, ready: true }), "send");
  assert.equal(releaseAction({ heldMs: 120, mouse: true, ready: false }), "lock");
  assert.equal(releaseAction({ heldMs: 120, mouse: false, ready: true }), "hint");
  assert.equal(releaseAction({ heldMs: 3000, mouse: false, ready: false }), "hint", "still asking for the microphone");
});

test("the waveform: silence is flat, speech is tall, and a long note keeps its loud moments", () => {
  assert.equal(loudness(new Float32Array(512)), 0);
  assert.equal(loudness(new Float32Array(512).fill(0.9)), 1);
  const speech = loudness(new Float32Array(512).fill(0.03));
  assert.ok(speech > 0.4 && speech < 0.7);
  assert.deepEqual(fitBars([0.1, 0.2], 10), [0.1, 0.2]);
  const long = Array(1000).fill(0.1); long[777] = 1;
  const fit = fitBars(long, 40);
  assert.equal(fit.length, 40);
  assert.equal(Math.max(...fit), 1);
  assert.deepEqual(fitBars([], 40), []);
});
