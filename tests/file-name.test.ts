import { test } from "node:test";
import assert from "node:assert/strict";
import { withExtension } from "../src/modules/messaging/file-name.ts";

test("a name without an extension gets the one its type calls for", () => {
  assert.equal(withExtension("file-2AF137DD9A6E00C52B93", "application/pdf"), "file-2AF137DD9A6E00C52B93.pdf");
  assert.equal(withExtension("scan", "image/jpeg"), "scan.jpg");
  assert.equal(withExtension("clip", "video/mp4; codecs=avc1"), "clip.mp4");
  assert.equal(withExtension("sheet", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"), "sheet.xlsx");
});

test("a name that already has an extension, or a type we do not know, is left alone", () => {
  assert.equal(withExtension("report.pdf", "application/pdf"), "report.pdf");
  assert.equal(withExtension("report.v2", "application/pdf"), "report.v2");
  assert.equal(withExtension("thing", "application/x-unknown"), "thing");
  assert.equal(withExtension("thing", null), "thing");
});
