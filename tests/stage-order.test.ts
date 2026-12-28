import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { z } from "zod";
import * as order from "../src/modules/crm/stage-order.ts";
import { fakeDb } from "./helpers/fake-db.ts";

const source = readFileSync(new URL("../src/modules/crm/pipelines.functions.ts", import.meta.url), "utf8").replace(/import\("([^"]+)"\)/g, (_, path) => `Promise.resolve(__deps[${JSON.stringify(path)}])`);
const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const id = (n: number) => `00000000-0000-4000-8000-00000000010${n}`;
const PIPE = "00000000-0000-4000-8000-0000000000a1";
const FOREIGN = "00000000-0000-4000-8000-0000000000b1";
const NAMES = ["", "جديد", "مهتم", "ربح", "هرب", "حيجي عالمكتب"];
const stage = (n: number) => ({ id: id(n), pipeline_id: PIPE, name: NAMES[n], color: "#94a3b8", probability: 0, ord: n, is_won: n === 3, is_lost: n === 4 });

function setup(access: any) {
  const full = { organizationId: "org-a", userId: "ali", permissions: ["crm.pipelines.manage", "org.manage"], roleKeys: [], isSuperAdmin: false, ...access };
  const db: any = fakeDb({
    crm_pipelines: [{ id: PIPE, organization_id: "org-a" }, { id: FOREIGN, organization_id: "org-b" }],
    crm_pipeline_stages: [1, 2, 3, 4, 5].map(stage),
  });
  const createServerFn = () => {
    let validate = (d: any) => d;
    const builder: any = { inputValidator(v: any) { validate = v; return builder; }, handler(fn: any) { return (args: any) => fn({ data: validate(args?.data ?? {}) }); } };
    return builder;
  };
  const exports: any = {};
  vm.runInNewContext(code, { exports, require: (n: string) => (n === "@tanstack/react-start" ? { createServerFn } : n === "./stage-order" ? order : { z }), __deps: {
    "@/platform/workspace/workspace.server": { supabaseAdmin: db },
    "@/platform/rbac/rbac.server": { getWorkspaceAccess: async () => full, requireAnyPermission: async () => full },
  } });
  const shown = async () => [...(await db.from("crm_pipeline_stages").select("*")).data].sort((a: any, b: any) => a.ord - b.ord);
  return { ...exports, shown, save: (ns: number[], pipelineId = PIPE) => exports.reorderStages({ data: { pipelineId, orderedIds: ns.map(id) } }) };
}
const supervisor = { roleKeys: ["supervisor"] };

test("the last stage is dragged to the middle and every stage gets its own place", async () => {
  const t = setup(supervisor);
  await t.save([1, 2, 5, 3, 4]);
  assert.deepEqual((await t.shown()).map((s: any) => [s.name, s.ord]), [["جديد", 1], ["مهتم", 2], ["حيجي عالمكتب", 3], ["ربح", 4], ["هرب", 5]]);
});

test("only a super admin, the owner and the general supervisor, whatever other permissions a person holds", async () => {
  for (const access of [{ isSuperAdmin: true }, { roleKeys: ["owner"] }, supervisor]) {
    const t = setup(access);
    await t.save([1, 2, 5, 3, 4]);
    assert.equal((await t.shown())[2].name, "حيجي عالمكتب");
  }
  for (const role of ["department_supervisor", "sales"]) {
    const t = setup({ roleKeys: [role] });
    await assert.rejects(t.save([1, 2, 5, 3, 4]), /لمالك المؤسسة والمشرف العام والسوبر أدمن فقط/, role);
    assert.deepEqual((await t.shown()).map((s: any) => s.ord), [1, 2, 3, 4, 5]);
  }
});

test("another organization's stages, a missing stage and a repeated one are refused", async () => {
  const t = setup(supervisor);
  await assert.rejects(t.save([1, 2, 5, 3, 4], FOREIGN), /غير موجود/);
  await assert.rejects(t.save([1, 2, 5, 3]), /تغيّرت المراحل/);
  await assert.rejects(t.save([1, 2, 5, 3, 3]), /تغيّرت المراحل/);
  await assert.rejects(t.save([1, 2, 5, 3, 4, 4]), /تغيّرت المراحل/);
});

test("won and lost stages stay out of the two places new customers go through", async () => {
  const t = setup(supervisor);
  await assert.rejects(t.save([4, 1, 2, 3, 5]), /فوز أو خسارة/);
  await assert.rejects(t.save([1, 3, 2, 4, 5]), /فوز أو خسارة/);
  const wrong = [4, 3, 1, 2, 5].map(stage);
  assert.equal(order.stageOrderProblem(wrong, [4, 1, 3, 2, 5].map(stage)), null, "a wrong order may be put right one stage at a time");
});

test("a change of the first two stages is explained before it is saved, any other is not", () => {
  const before = [1, 2, 3, 4, 5].map(stage);
  assert.equal(order.stageOrderEffect(before, [1, 2, 5, 3, 4].map(stage)), null);
  assert.match(order.stageOrderEffect(before, [5, 1, 2, 3, 4].map(stage))!, /سينزل في «حيجي عالمكتب» بدل «جديد».\n.*إلى «جديد»/);
  assert.equal(order.stageOrderEffect(before, [1, 5, 2, 3, 4].map(stage)), "بعد أول رسالة من المندوب تنتقل التذكرة من «جديد» إلى «حيجي عالمكتب».");
});

test("renaming a stage never moves it, and a new stage comes last", async () => {
  const t = setup(supervisor);
  await t.save([1, 2, 5, 3, 4]);
  await t.upsertStage({ data: { id: id(5), pipelineId: PIPE, name: "يزور المكتب", ord: 5 } });
  assert.deepEqual((await t.shown()).map((s: any) => s.name), ["جديد", "مهتم", "يزور المكتب", "ربح", "هرب"]);
  // A gap left by a deleted stage: counting the stages would give the new one a place that is taken.
  await t.deleteStage({ data: { stageId: id(1) } });
  await t.upsertStage({ data: { pipelineId: PIPE, name: "جديدة" } });
  assert.deepEqual((await t.shown()).map((s: any) => [s.name, s.ord]).slice(-2), [["هرب", 5], ["جديدة", 6]]);
});
