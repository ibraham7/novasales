import { test } from "node:test";
import assert from "node:assert/strict";
import { sectionPath } from "../src/lib/section-path.ts";
import { ensureDefaultPipeline, DEFAULT_STAGES } from "../src/modules/superadmin/default-pipeline.server.ts";
import { fakeDb } from "./helpers/fake-db.ts";

test("after a switch the page stays, but a record of the old organization is left", () => {
  assert.equal(sectionPath("/pipeline"), "/pipeline");
  assert.equal(sectionPath("/settings/profile"), "/settings/profile");
  assert.equal(sectionPath("/chat/3f1c2b9e-1111-4222-8333-444455556666"), "/chat");
  assert.equal(sectionPath("/automation/3f1c2b9e-1111-4222-8333-444455556666/runs"), "/automation");
  assert.equal(sectionPath("/opportunities/3f1c2b9e-1111-4222-8333-444455556666"), "/pipeline");
  assert.equal(sectionPath("/"), "/dashboard");
});

test("a new organization gets one default pipeline with the standard stages", async () => {
  const db = fakeDb({ crm_pipelines: [], crm_pipeline_stages: [] });
  assert.equal(await ensureDefaultPipeline(db, "org-noor"), true);
  assert.equal(db.tables.crm_pipelines.length, 1);
  const pipe = db.tables.crm_pipelines[0];
  assert.equal(pipe.organization_id, "org-noor");
  assert.equal(pipe.is_default, true);
  const stages = db.tables.crm_pipeline_stages;
  assert.equal(stages.length, DEFAULT_STAGES.length);
  assert.ok(stages.every((s: any) => s.pipeline_id === pipe.id));
  assert.equal(stages.filter((s: any) => s.is_won).length, 1);
  assert.equal(stages.filter((s: any) => s.is_lost).length, 1);
});

test("an organization that already has a pipeline is left alone", async () => {
  const db = fakeDb({ crm_pipelines: [{ id: "p1", organization_id: "org-x" }], crm_pipeline_stages: [] });
  assert.equal(await ensureDefaultPipeline(db, "org-x"), false);
  assert.equal(db.tables.crm_pipelines.length, 1);
  assert.equal(db.tables.crm_pipeline_stages.length, 0);
});
