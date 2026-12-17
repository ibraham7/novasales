import test from "node:test";
import assert from "node:assert/strict";
import { toBoardFilter } from "../src/lib/board-filter";

test("board filter keeps only real ids", () => {
  const id = "123e4567-e89b-12d3-a456-426614174000";
  assert.deepEqual(toBoardFilter({ ownerAgentId: id, departmentId: "all" }), { ownerAgentId: id });
  assert.deepEqual(toBoardFilter({ ownerAgentId: "all" }), {});
});
