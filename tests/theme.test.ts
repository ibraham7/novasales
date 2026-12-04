import { test } from "node:test";
import assert from "node:assert/strict";
import { THEME_BOOT_SCRIPT, THEME_KEY, isPreference, nextPreference, resolveTheme } from "../src/lib/theme.ts";

test("the theme shown: fixed choices ignore the device; «system» follows it", () => {
  assert.equal(resolveTheme("light", true), "light");
  assert.equal(resolveTheme("dark", false), "dark");
  assert.equal(resolveTheme("system", true), "dark");
  assert.equal(resolveTheme("system", false), "light");
});

test("the button cycles light → dark → system → light; only known values count as a preference", () => {
  assert.deepEqual(["light", "dark", "system"].map((p) => nextPreference(p as any)), ["dark", "system", "light"]);
  for (const ok of ["light", "dark", "system"]) assert.equal(isPreference(ok), true);
  for (const bad of ["", "blue", null, undefined, 1]) assert.equal(isPreference(bad), false);
});

/** Runs the head script against a fake page, the way a browser would before the first paint. */
function boot(stored: string | null | "throws", systemDark: boolean) {
  const classes = new Set<string>();
  const style: Record<string, string> = {};
  const root = { classList: { add: (c: string) => classes.add(c) }, style };
  const fakeWindow = { matchMedia: () => ({ matches: systemDark }) };
  const localStorage = { getItem: (k: string) => { if (stored === "throws") throw new Error("blocked"); return k === THEME_KEY ? stored : null; } };
  new Function("localStorage", "window", "document", THEME_BOOT_SCRIPT)(localStorage, fakeWindow, { documentElement: root });
  return { dark: classes.has("dark"), scheme: style.colorScheme };
}

test("the page head script: default light; dark when chosen; follows the device for «system»; never breaks the page", () => {
  assert.deepEqual(boot(null, true), { dark: false, scheme: "light" }, "nothing saved: light, even on a dark device");
  assert.deepEqual(boot("dark", false), { dark: true, scheme: "dark" });
  assert.deepEqual(boot("system", true), { dark: true, scheme: "dark" });
  assert.deepEqual(boot("system", false), { dark: false, scheme: "light" });
  assert.deepEqual(boot("garbage", true), { dark: false, scheme: "light" });
  assert.doesNotThrow(() => boot("throws", true));
});
