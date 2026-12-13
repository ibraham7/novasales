import test from "node:test";
import assert from "node:assert/strict";
import { videoBitrateFor, VIDEO_TARGET_BYTES } from "../src/modules/messaging/video-compress.server";

test("a longer video gets a lower bitrate, a very long one never drops below the floor", () => {
  assert.ok(videoBitrateFor(30) > videoBitrateFor(120));
  assert.equal(videoBitrateFor(100000), 250);
  assert.equal(videoBitrateFor(0), 250);
});

test("the bitrate keeps the file under the target", () => {
  const seconds = 60;
  const kbps = videoBitrateFor(seconds);
  assert.ok(((kbps + 96) * 1000 * seconds) / 8 <= VIDEO_TARGET_BYTES);
});
