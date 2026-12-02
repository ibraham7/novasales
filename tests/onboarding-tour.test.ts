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
