import { test } from "node:test";
import assert from "node:assert/strict";
import { wholeNumber } from "../src/lib/whole-number.ts";

test("a number field takes Arabic digits, stays inside its limits and may be empty while typing", () => {
  assert.deepEqual(wholeNumber("٢٥", 1, 1000), { text: "25", value: 25 });
  assert.deepEqual(wholeNumber("۷", 1, 1000), { text: "7", value: 7 });
  assert.deepEqual(wholeNumber("", 1, 1000), { text: "", value: null });
  assert.deepEqual(wholeNumber("0", 1, 1000), { text: "0", value: null });
  assert.deepEqual(wholeNumber("0", 0, 365), { text: "0", value: 0 });
  assert.deepEqual(wholeNumber("5000", 1, 1000), { text: "1000", value: 1000 });
  assert.deepEqual(wholeNumber("-1.5a", 1, 1000), { text: "15", value: 15 });
});
