import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { TOURS } from "../src/modules/onboarding/tours.ts";
import { TOUR_ROUTE_IDS } from "../src/modules/onboarding/tour-model.ts";

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : /\.(tsx|ts)$/.test(name) ? [full] : [];
  });
const sources = walk("src")
  .filter((f) => !f.split("\\").join("/").endsWith("modules/onboarding/tours.ts"))
  .map((f) => readFileSync(f, "utf8"))
  .join("\n");
const shell = readFileSync("src/components/app-shell.tsx", "utf8");
const settingsShell = readFileSync("src/routes/_authenticated/settings.tsx", "utf8");

const targetsOf = (tour: (typeof TOURS)[string]) => tour.steps.flatMap((s) => (s.target ? (Array.isArray(s.target) ? s.target : [s.target]) : []));

test("every element a tour points at is marked in the page (a typo would silently show a centered card)", () => {
  const missing: string[] = [];
  for (const tour of Object.values(TOURS)) {
    for (const id of targetsOf(tour)) {
      if (id.startsWith("snav-")) {
        if (!settingsShell.includes(`to: "/settings/${id.slice(5)}"`)) missing.push(`${tour.id}:${id}`);
      } else if (id.startsWith("nav-")) {
        const route = id === "nav-billing" ? "/settings/billing" : `/${id.slice(4)}`;
        if (!shell.includes(`to: "${route}"`)) missing.push(`${tour.id}:${id}`);
      } else if (!sources.includes(`data-tour="${id}"`) && !sources.includes(` tour="${id}"`)) missing.push(`${tour.id}:${id}`);
    }
  }
  assert.deepEqual(missing, []);
});

test("every tour has a title and steps with words; every page tour id is one the router can pick", () => {
  for (const tour of Object.values(TOURS)) {
    assert.ok(tour.title && tour.steps.length > 0, tour.id);
    for (const step of tour.steps) assert.ok(step.title.trim() && step.body.trim(), `${tour.id}: empty step`);
  }
  for (const id of Object.keys(TOURS)) assert.ok(id === "welcome" || TOUR_ROUTE_IDS.includes(id), `${id} is not reachable from any page`);
});
