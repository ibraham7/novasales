import { test } from "node:test";
import assert from "node:assert/strict";
import { readPhone } from "../src/modules/crm/smart-phone.ts";

const digits = (raw: string, iso = "TR") => {
  const r = readPhone(raw, iso);
  return r.ok ? r.digits : `ERR ${r.error}`;
};

test("every way of typing one Turkish number gives the same result", () => {
  for (const raw of [
    "905051574966", "+90 505 157 49 66", "0090 505 157 49 66", "0505 157 49 66", "505 157 49 66",
    "0505_157_49_66", "0505ـ157ـ49ـ66", "(0505) 157-49.66", "+90 0505 157 49 66", "90 90 505 157 49 66",
    "‏+90‎ 505 157 49 66", "٠٥٠٥١٥٧٤٩٦٦", "+0505 157 49 66", "+505 157 49 66", "90 505 157 49 66+",
  ]) assert.equal(digits(raw), "905051574966", JSON.stringify(raw));
});

test("another country's number is kept as that country, with or without «+»", () => {
  assert.equal(digits("+966 50 123 4567"), "966501234567");
  assert.equal(digits("966501234567"), "966501234567");
  assert.equal(digits("+90 966 50 123 4567"), "966501234567", "a second code typed after the picked one");
  assert.equal(digits("0501234567", "SA"), "966501234567");
  assert.equal(digits("+963 0933 123 456"), "963933123456");
});

test("a local landline that starts like a foreign code stays local without «+»", () => {
  assert.equal(digits("212 555 12 34"), "902125551234");
});

test("a missing or extra digit is refused, never completed", () => {
  assert.match(digits("0505 157 49 6"), /ناقص 1/);
  assert.match(digits("0505 157 49 667"), /زائدة/);
  assert.match(digits("+90 505 157"), /ناقص/);
  assert.match(digits(""), /ERR/);
  assert.match(digits("abc"), /ERR/);
});

test("a local number of another country is offered, not guessed", () => {
  const r = readPhone("0933 123 456", "TR");
  assert.equal(r.ok, false);
  assert.ok(!r.ok && r.suggestions.some((c) => c.iso === "SY"));
});

test("an unlisted country code is accepted only with «+»", () => {
  assert.equal(digits("+55 11 91234 5678"), "5511912345678");
});
