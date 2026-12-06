import { test } from "node:test";
import assert from "node:assert/strict";
import { EMPTY_PROGRESS, clampStep, markCompleted, pageTourId, pickTour, tourAppliesToAccount, type Tour } from "../src/modules/onboarding/tour-model.ts";

const tour = (id: string): Tour => ({ id, title: id, steps: [{ title: "a", body: "b" }] });
const TOURS = { welcome: tour("welcome"), pipeline: tour("pipeline"), chat: tour("chat") };

test("only accounts created after the cut-off see the tours", () => {
  assert.equal(tourAppliesToAccount("2026-12-03T10:00:00Z"), true);
  assert.equal(tourAppliesToAccount("2026-11-20T10:00:00Z"), false);
  assert.equal(tourAppliesToAccount(null), false);
  assert.equal(tourAppliesToAccount("2026-11-20T10:00:00Z", "2026-11-01T00:00:00Z"), true);
});

test("a path maps to its page tour; trash, unknown pages and ticket details are told apart", () => {
  assert.equal(pageTourId("/pipeline"), "pipeline");
  assert.equal(pageTourId("/pipeline/"), "pipeline");
  assert.equal(pageTourId("/pipeline/trash"), null);
  assert.equal(pageTourId("/pipeline/6c1e0a1e-aaaa"), "ticket");
  assert.equal(pageTourId("/chat/abc"), "chat");
  assert.equal(pageTourId("/nowhere"), null);
});

test("the welcome tour comes first, then the page's own; finished or skipped ones are not shown again", () => {
  assert.equal(pickTour("/pipeline", TOURS, EMPTY_PROGRESS)?.id, "welcome");
  const afterWelcome = markCompleted(EMPTY_PROGRESS, "welcome");
  assert.equal(pickTour("/pipeline", TOURS, afterWelcome)?.id, "pipeline");
  assert.equal(pickTour("/pipeline", TOURS, markCompleted(afterWelcome, "pipeline")), null);
  assert.equal(pickTour("/pipeline", TOURS, { completed: [], skippedAll: true }), null);
  assert.equal(pickTour("/nowhere", TOURS, afterWelcome), null, "a page with no tour shows nothing");
  assert.equal(pickTour("/pipeline", TOURS, markCompleted(afterWelcome, "pipeline"), true)?.id, "pipeline", "replay ignores what was finished");
});

test("marking a tour twice does not duplicate it; the step index stays inside the tour", () => {
  const once = markCompleted(EMPTY_PROGRESS, "chat");
  assert.deepEqual(markCompleted(once, "chat").completed, ["chat"]);
  assert.equal(clampStep(-1, 3), 0);
  assert.equal(clampStep(9, 3), 2);
  assert.equal(clampStep(0, 0), 0);
});

import { placeCard } from "../src/modules/onboarding/tour-model.ts";

const overlaps = (card: { top: number; left: number }, cw: number, ch: number, b: { top: number; left: number; width: number; height: number }) =>
  card.left < b.left + b.width && card.left + cw > b.left && card.top < b.top + b.height && card.top + ch > b.top;

test("the card goes below the element, above it when there is no room below, and never covers it", () => {
  const small = { top: 100, left: 400, width: 120, height: 36 };
  const below = placeCard(small, 1200, 800, 340, 240);
  assert.ok(below.top >= small.top + small.height);
  const low = { top: 700, left: 400, width: 120, height: 36 };
  const above = placeCard(low, 1200, 800, 340, 240);
  assert.ok(above.top + 240 <= low.top);
  assert.equal(overlaps(below, 340, 240, small) || overlaps(above, 340, 240, low), false);
});

test("a tall element (the side menu on the right) gets the card beside it, inside the screen", () => {
  const menu = { top: 0, left: 1500, width: 256, height: 900 };
  const spot = placeCard(menu, 1756, 900, 340, 260);
  assert.equal(overlaps(spot, 340, 260, menu), false);
  assert.ok(spot.left >= 12 && spot.left + 340 <= 1756 - 12 && spot.top >= 12 && spot.top + 260 <= 900 - 12);
});

test("without an element the card is centered", () => {
  const spot = placeCard(null, 1000, 800, 340, 240);
  assert.equal(spot.left, 330);
  assert.equal(spot.top, 280);
});

test("merging two views of the progress never forgets a finished tour", async () => {
  const { mergeProgress } = await import("../src/modules/onboarding/tour-model.ts");
  const merged = mergeProgress({ completed: ["welcome", "chat"], skippedAll: false }, { completed: ["chat", "pipeline"], skippedAll: true });
  assert.deepEqual(merged.completed.sort(), ["chat", "pipeline", "welcome"]);
  assert.equal(merged.skippedAll, true);
});
