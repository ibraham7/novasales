// The tools that change something. Each names one organization, and goes through the same function a click in the app does, as the person
// behind the key, so the app's own checks decide. Nothing here deletes, and nothing launches a campaign.
import { runAs } from "@/platform/workspace/workspace.server";
import { isUuid, pick, uuids } from "./args";
import { actorIn, type Caller } from "./caller.server";
import { db, peopleOf, rows, scopeOf, stagesOf, ticketsOf, type OrgScope, type Scope, type Ticket } from "./data.server";
import { campaignScope, type ToolDef } from "./read-tools.server";
import { moment, oneLine, stamp } from "./text";

const ORG = { organization: { type: "string", description: "اسم المؤسسة أو معرّفها (إلزامي لأي تعديل)." } } as const;
const TICKET = { ticket_id: { type: "string", description: "معرّف التذكرة، من list_tickets أو من رأس الدردشة." } } as const;

const act = <T>(caller: Caller, org: OrgScope, work: () => Promise<T>) => runAs(actorIn(caller, org.id), work);
/** What was changed and where, in the platform's log. Texts are not copied there. */
async function record(caller: Caller, org: OrgScope, tool: string, targetType: string, targetId: string, metadata: Record<string, unknown> = {}) {
  const { error } = await db.from("platform_audit_log").insert({ action: `claude.${tool}`, actor_user_id: caller.userId, organization_id: org.id, target_type: targetType, target_id: targetId, metadata: { ...metadata, api_key_id: caller.keyId } });
  if (error) console.error("[MCP] change not recorded", error.message);
}
async function ticketIn(scope: Scope, id: string): Promise<Ticket> {
  uuids([id], "ticket_id");
  const t = (await ticketsOf(scope)).find((x) => x.id === id);
  if (!t) throw new Error("التذكرة غير موجودة في هذه المؤسسة أو ليست ضمن صلاحيتك");
  return t;
}
/** Exactly one, or a question back: a change must not land on a guess. */
function one<T extends { id: string; name: string }>(list: T[], wanted: string, what: string): T {
  const found = pick(list, wanted);
  if (found.length === 1) return found[0]!;
  throw new Error(found.length ? `أكثر من ${what} يطابق «${wanted}»: ${found.map((x) => `${x.name} (${x.id})`).slice(0, 10).join("، ")}. أرسل المعرّف` : `لا يوجد ${what} باسم «${wanted}». المتاح: ${list.map((x) => x.name).slice(0, 40).join("، ")}`);
}

const moveTicket: ToolDef = {
  name: "move_ticket",
  title: "نقل تذكرة لمرحلة",
  description: "ينقل تذكرة واحدة إلى مرحلة أخرى، كما ينقلها الموظف باللوحة. إذا كانت المرحلة مربوطة بأتمتة ترسل رسالة للزبون فستعمل، فاستأذن صاحب الحساب قبله.",
  writes: true,
  reachesOut: true,
  fields: { ...ORG, ...TICKET, stage: { type: "string", description: "اسم المرحلة أو معرّفها." } },
  required: ["organization", "ticket_id", "stage"],
  run: async (caller, args) => {
    const scope = await scopeOf(caller, args.organization);
    const org = scope.orgs[0]!;
    const [t, stages] = await Promise.all([ticketIn(scope, args.ticket_id), stagesOf(scope)]);
    const now = stages.find((s) => s.id === t.stageId);
    // The same stage name can exist in several pipelines: the ticket's own comes first.
    const own = stages.filter((s) => s.pipeline === now?.pipeline);
    const to = one(!isUuid(args.stage) && pick(own, args.stage).length ? own : stages, args.stage, "مرحلة");
    if (to.id === t.stageId) return `التذكرة أصلاً في مرحلة «${to.name}»؛ لم يتغير شيء.`;
    const { moveOpportunityToStage } = await import("@/modules/crm/pipelines.functions");
    await act(caller, org, () => moveOpportunityToStage({ data: { opportunityId: t.id, stageId: to.id } }));
    await record(caller, org, "move_ticket", "opportunity", t.id, { from: t.stageId, to: to.id });
    return `تم نقل التذكرة من «${now?.name ?? "—"}» إلى «${to.name}».`;
  },
};

const addNote: ToolDef = {
  name: "add_note",
  title: "ملاحظة على تذكرة",
  description: "يضيف ملاحظة داخلية على تذكرة. يراها الفريق ولا تصل للزبون.",
  writes: true,
  fields: { ...ORG, ...TICKET, text: { type: "string", description: "نص الملاحظة.", minLength: 2, maxLength: 3900 } },
  required: ["organization", "ticket_id", "text"],
  run: async (caller, args) => {
    const scope = await scopeOf(caller, args.organization);
    const org = scope.orgs[0]!;
    const t = await ticketIn(scope, args.ticket_id);
    const { addOppNote } = await import("@/modules/crm/opportunity.functions");
    await act(caller, org, () => addOppNote({ data: { opportunityId: t.id, body: `(كتبها كلود) ${args.text}` } }));
    await record(caller, org, "add_note", "opportunity", t.id);
    return "تمت إضافة الملاحظة.";
  },
};

const PRIORITY = { type: "string", description: "الأولوية: low أو normal أو high أو urgent.", enum: ["low", "normal", "high", "urgent"] } as const;
async function assigneeIn(caller: Caller, scope: Scope, wanted: string): Promise<{ id: string; name: string }> {
  const person = one(await peopleOf(scope), wanted, "موظف");
  if (!scope.orgs[0]!.all && person.id !== caller.userId) throw new Error("يمكنك إسناد المهام لنفسك فقط");
  return person;
}

const createTask: ToolDef = {
  name: "create_task",
  title: "مهمة جديدة",
  description: "ينشئ مهمة لموظف، ويمكن ربطها بتذكرة. يصل للموظف إشعار داخل النظام.",
  writes: true,
  fields: {
    ...ORG,
    title: { type: "string", description: "عنوان المهمة.", minLength: 2, maxLength: 200 },
    assignee: { type: "string", description: "اسم الموظف أو معرّفه. بدونه: لصاحب المفتاح." },
    due: { type: "string", description: "الموعد: 2026-12-30 14:00 بتوقيت المؤسسة." },
    description: { type: "string", description: "تفاصيل.", maxLength: 2000 },
    priority: PRIORITY,
    ticket_id: { type: "string", description: "تذكرة مرتبطة (اختياري)." },
  },
  required: ["organization", "title"],
  run: async (caller, args) => {
    const scope = await scopeOf(caller, args.organization);
    const org = scope.orgs[0]!;
    const t = args.ticket_id ? await ticketIn(scope, args.ticket_id) : null;
    const person = args.assignee ? await assigneeIn(caller, scope, args.assignee) : { id: caller.userId, name: "صاحب المفتاح" };
    const dueAt = args.due ? moment(args.due, org.zone) : undefined;
    const { createTask: create } = await import("@/modules/crm/tasks.functions");
    const made: any = await act(caller, org, () =>
      create({ data: { title: args.title, description: args.description, dueAt, priority: args.priority ?? "normal", assigneeUserId: person.id, ...(t ? { entityType: "opportunity" as const, entityId: t.id } : {}) } }),
    );
    await record(caller, org, "create_task", "task", made.id);
    return `تم إنشاء المهمة «${oneLine(args.title)}» لـ ${person.name}${dueAt ? `، الموعد ${stamp(dueAt, org.zone)}` : ""} · task_id: ${made.id}`;
  },
};

const updateTask: ToolDef = {
  name: "update_task",
  title: "تعديل مهمة",
  description: "يغيّر حالة مهمة أو موعدها أو صاحبها.",
  writes: true,
  fields: {
    ...ORG,
    task_id: { type: "string", description: "معرّف المهمة، من list_tasks." },
    status: { type: "string", description: "open مفتوحة، in_progress قيد العمل، done منجزة، cancelled ملغاة.", enum: ["open", "in_progress", "done", "cancelled"] },
    due: { type: "string", description: "موعد جديد: 2026-12-30 14:00." },
    assignee: { type: "string", description: "اسم الموظف الجديد أو معرّفه." },
    priority: PRIORITY,
  },
  required: ["organization", "task_id"],
  run: async (caller, args) => {
    uuids([args.task_id], "task_id");
    const scope = await scopeOf(caller, args.organization);
    const org = scope.orgs[0]!;
    const [task] = await rows(db.from("crm_tasks").select("id,title,assignee_user_id,created_by,entity_type,entity_id").eq("id", args.task_id).eq("organization_id", org.id));
    const mine = task && (org.all || task.assignee_user_id === caller.userId || task.created_by === caller.userId || (task.entity_type === "opportunity" && (await ticketsOf(scope)).some((t) => t.id === task.entity_id)));
    if (!mine) throw new Error("المهمة غير موجودة في هذه المؤسسة أو ليست ضمن صلاحيتك");
    const person = args.assignee ? await assigneeIn(caller, scope, args.assignee) : null;
    const change = { status: args.status, dueAt: args.due ? moment(args.due, org.zone) : undefined, priority: args.priority, assigneeUserId: person?.id };
    if (Object.values(change).every((v) => v === undefined)) throw new Error("لم ترسل أي تغيير");
    const { updateTask: update } = await import("@/modules/crm/tasks.functions");
    await act(caller, org, () => update({ data: { taskId: task.id, ...change } }));
    await record(caller, org, "update_task", "task", task.id, Object.fromEntries(Object.entries(change).filter(([, v]) => v !== undefined)));
    return `تم تعديل المهمة «${oneLine(task.title)}».`;
  },
};

const createTemplate: ToolDef = {
  name: "create_template",
  title: "قالب حملة جديد",
  description: "يحفظ نص رسالة كقالب جديد للحملات (نص فقط؛ المرفقات تُضاف من صفحة القوالب). المتغير الوحيد المتاح {{name}} = اسم الزبون. اعرض النص على صاحب الحساب قبل الحفظ.",
  writes: true,
  fields: { ...ORG, name: { type: "string", description: "اسم القالب.", minLength: 2, maxLength: 200 }, text: { type: "string", description: "نص الرسالة كما سيصل للزبون.", minLength: 2, maxLength: 4000 } },
  required: ["organization", "name", "text"],
  run: async (caller, args) => {
    const other = [...String(args.text).matchAll(/\{\{\s*([^{}]*?)\s*\}\}/g)].find((m) => m[1] !== "name");
    if (other) throw new Error("المتغير الوحيد المتاح في قوالب الحملات هو {{name}}");
    const org = (await scopeOf(caller, args.organization)).orgs[0]!;
    const { saveTemplate } = await import("@/modules/campaigns/templates.functions");
    const made = await act(caller, org, () => saveTemplate({ data: { name: args.name, body: args.text, variables: args.text.includes("{{") ? ["name"] : [] } }));
    await record(caller, org, "create_template", "campaign_template", made.id);
    return `تم حفظ القالب «${oneLine(args.name)}» · template_id: ${made.id}`;
  },
};

const AUDIENCE = {
  stages: { type: "array", description: "زبائن هذه المراحل: أسماء المراحل أو معرّفاتها.", items: { type: "string" }, maxItems: 50 },
  min_days: { type: "integer", description: "فقط من بقي في مرحلته هذا العدد من الأيام أو أكثر (مع stages).", minimum: 0, maximum: 365 },
  ticket_ids: { type: "array", description: "أو زبائن تذاكر محددة، بدل stages.", items: { type: "string" }, maxItems: 1000 },
  exclude_campaigns: { type: "array", description: "استثنِ من وصلته هذه الحملات السابقة: أسماؤها أو معرّفاتها.", items: { type: "string" }, maxItems: 50 },
} as const;

/** The people of a campaign, always named by the request: there is no «everyone». */
async function audienceOf(caller: Caller, scope: Scope, args: any) {
  const org = scope.orgs[0]!;
  const { listStageContacts } = await import("@/modules/campaigns/campaigns.functions");
  const { previewAudience } = await import("@/modules/campaigns/audience.server");
  if (!args.stages?.length === !args.ticket_ids?.length) throw new Error("حدد الزبائن بـ stages أو ticket_ids (واحد منهما)");
  if (args.min_days !== undefined && !args.stages?.length) throw new Error("min_days يعمل مع stages فقط");
  let contactIds: string[];
  let who: string;
  let setup: { mode: "pipeline" | "contacts"; stage_ids?: string[]; min_days?: number } = { mode: "contacts" };
  if (args.stages?.length) {
    const stages = await stagesOf(scope);
    const chosen = [...new Map((args.stages as string[]).map((s) => one(stages, s, "مرحلة")).map((s) => [s.id, s])).values()];
    const { contacts } = await act(caller, org, () => listStageContacts({ data: { stageIds: chosen.map((s) => s.id), minDays: args.min_days ?? 0 } }));
    contactIds = contacts.map((c) => c.id);
    setup = { mode: "pipeline", stage_ids: chosen.map((s) => s.id), min_days: args.min_days ?? 0 };
    who = `مراحل: ${chosen.map((s) => s.name).join("، ")}${args.min_days ? ` منذ ${args.min_days} يوم أو أكثر` : ""}`;
  } else {
    const wanted = new Set(uuids(args.ticket_ids, "ticket_ids"));
    const tickets = (await ticketsOf(scope)).filter((t) => wanted.has(t.id));
    if (tickets.length !== wanted.size) throw new Error(`${wanted.size - tickets.length} من التذاكر غير موجودة في هذه المؤسسة`);
    contactIds = [...new Set(tickets.flatMap((t) => (t.contactId ? [t.contactId] : [])))];
    who = `زبائن ${tickets.length} تذكرة محددة`;
  }
  if (!contactIds.length) throw new Error("لا يوجد أي زبون مطابق");
  if (contactIds.length > 10_000) throw new Error(`${contactIds.length} زبون: الحد الأقصى للحملة 10000`);
  const earlier = args.exclude_campaigns?.length
    ? ((await rows(db.from("cmp_campaigns").select("id,name").eq("organization_id", org.id).neq("status", "draft").order("created_at", { ascending: false }).limit(1000))) as { id: string; name: string }[])
    : [];
  const excluded = ((args.exclude_campaigns ?? []) as string[]).map((c) => one(earlier, c, "حملة سابقة"));
  const filter = { contact_ids: contactIds, setup, ...(excluded.length ? { exclude_campaign_ids: [...new Set(excluded.map((c) => c.id))] } : {}) };
  const preview = await previewAudience(org.id, filter);
  const said = [
    `الزبائن: ${who}${excluded.length ? `، ما عدا من وصلتهم: ${excluded.map((c) => oneLine(c.name, 60)).join("، ")}` : ""}`,
    `سيستلم: ${preview.count}${preview.excluded ? ` · مستثنى: ${preview.excluded}` : ""}${preview.unknownNumbers ? ` · رقمهم مخفي: ${preview.unknownNumbers}` : ""}`,
    `عيّنة: ${preview.sample.slice(0, 5).map((p) => `${oneLine(p.display_name, 40) || "بلا اسم"} (${p.phone})`).join("، ") || "—"}`,
  ].join("\n");
  return { filter, count: preview.count, said };
}
/** Campaign tools need the permission to manage campaigns, asked of the app itself. */
async function manageScope(caller: Caller, wanted: string): Promise<Scope> {
  const scope = await campaignScope(caller, wanted);
  const { campaignAccess } = await import("@/modules/campaigns/access.server");
  await act(caller, scope.orgs[0]!, () => campaignAccess("manage"));
  return scope;
}

const previewAudienceTool: ToolDef = {
  name: "preview_campaign_audience",
  title: "كم زبون بتوصله الحملة",
  description: "يحسب كم زبوناً سيستلم حملة قبل تجهيزها، مع عيّنة. لا يحفظ شيئاً.",
  fields: { ...ORG, ...AUDIENCE },
  required: ["organization"],
  run: async (caller, args) => (await audienceOf(caller, await manageScope(caller, args.organization), args)).said,
};

const draftCampaign: ToolDef = {
  name: "create_campaign_draft",
  title: "تجهيز حملة كمسودة",
  description: "يجهّز حملة ويحفظها كمسودة. لا تُرسل أي رسالة: صاحب الحساب يراجعها ويطلقها من صفحة الحملات. ملاحظة: عند الإطلاق تتحدّث قائمة الزبائن حسب المراحل. اعرض النص والعدد على صاحب الحساب.",
  writes: true,
  fields: {
    ...ORG,
    name: { type: "string", description: "اسم الحملة.", minLength: 2, maxLength: 200 },
    template: { type: "string", description: "اسم القالب أو معرّفه، من list_templates أو create_template." },
    number: { type: "string", description: "رقم الواتساب المرسِل: اسمه أو account_id من describe_organization." },
    ...AUDIENCE,
    per_minute: { type: "integer", description: "عدد الرسائل بالدقيقة (الافتراضي 5، والبطيء أأمن للرقم).", minimum: 1, maximum: 20 },
  },
  required: ["organization", "name", "template", "number"],
  run: async (caller, args) => {
    const scope = await manageScope(caller, args.organization);
    const org = scope.orgs[0]!;
    const [templates, accounts] = await Promise.all([
      rows(db.from("cmp_templates").select("id,name").eq("organization_id", org.id).order("updated_at", { ascending: false }).limit(1000)),
      rows(db.from("msg_channel_accounts").select("id,display_name").eq("organization_id", org.id).neq("status", "removed")),
    ]);
    const template = one(templates as { id: string; name: string }[], args.template, "قالب");
    const account = one(accounts.map((a) => ({ id: a.id as string, name: oneLine(a.display_name, 60) })), args.number, "رقم");
    const audience = await audienceOf(caller, scope, args);
    if (!audience.count) throw new Error(`لن يستلم أحد هذه الحملة، فلم تُحفظ.\n${audience.said}`);
    const { saveCampaign } = await import("@/modules/campaigns/campaigns.functions");
    const made = await act(caller, org, () =>
      saveCampaign({ data: { name: args.name, channel_account_ids: [account.id], template_id: template.id, audience_filter: audience.filter, throttle_per_minute: args.per_minute ?? 5 } }),
    );
    await record(caller, org, "create_campaign_draft", "campaign", made.id, { recipients: audience.count });
    return [`تم حفظ الحملة «${oneLine(args.name)}» كمسودة، ولم تُرسل. campaign_id: ${made.id}`, `القالب: ${oneLine(template.name)} · من الرقم: ${account.name}`, audience.said, `للمراجعة والإطلاق: صفحة الحملات في NovaSales (/campaigns/${made.id}).`].join("\n");
  },
};

export const WRITE_TOOLS: ToolDef[] = [moveTicket, addNote, createTask, updateTask, createTemplate, previewAudienceTool, draftCampaign];
