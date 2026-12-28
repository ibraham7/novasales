import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { checked } from "./access.server";
import { attachmentLabel, parseAttachment } from "./attachment";
import { senderIds } from "./senders-core";
import { choiceOf, refreshedContacts, restName, restOf, type CampaignSetup } from "./setup-core";
const db = supabaseAdmin as any;

const LIFECYCLE: Record<string, string> = { lead: "Lead", qualified: "مؤهل", customer: "عميل" };
const unique = (ids: string[]) => [...new Set(ids.filter(Boolean))];
const byIds = async (ids: string[], query: (part: string[]) => any): Promise<any[]> => {
  const out: any[] = [];
  for (let i = 0; i < ids.length; i += 100) out.push(...(await checked<any[]>(query(ids.slice(i, i + 100)))));
  return out;
};
const stagesOf = (org: string, ids: string[]) =>
  byIds(ids, (part) => db.from("crm_pipeline_stages").select("id,name,crm_pipelines!inner(organization_id)").eq("crm_pipelines.organization_id", org).in("id", part));

export type CampaignAbout = {
  numbers: string[];
  template: { name: string; body: string; file: string | null } | null;
  /** Whom it was for, in words. */
  audience: string;
  stages: string[];
  minDays: number;
  excluded: string[];
  /** A «remaining» campaign: the first campaign of its chain. */
  follows: string | null;
};

/** The settings of campaigns in words, for the list and the campaign's page. */
export async function describeCampaigns(org: string, campaigns: any[]): Promise<Map<string, CampaignAbout>> {
  const setup = (c: any): CampaignSetup | undefined => c.audience_filter?.setup;
  const templateIds = unique(campaigns.map((c) => c.template_id));
  const [accounts, templates, versions, stages, others] = await Promise.all([
    byIds(unique(campaigns.flatMap(senderIds)), (part) => db.from("msg_channel_accounts").select("id,display_name").eq("organization_id", org).in("id", part)),
    byIds(templateIds, (part) => db.from("cmp_templates").select("id,name,body,media_url,version").eq("organization_id", org).in("id", part)),
    byIds(templateIds, (part) => db.from("cmp_template_versions").select("template_id,version,body,media_url").eq("organization_id", org).in("template_id", part)),
    stagesOf(org, unique(campaigns.flatMap((c) => setup(c)?.stage_ids ?? []))),
    byIds(unique(campaigns.flatMap((c) => [...(c.audience_filter?.exclude_campaign_ids ?? []), setup(c)?.root ?? ""])), (part) => db.from("cmp_campaigns").select("id,name").eq("organization_id", org).in("id", part)),
  ]);
  const names = (rows: any[], key: string) => new Map(rows.map((r) => [r.id as string, String(r[key])]));
  const numberName = names(accounts, "display_name");
  const stageName = names(stages, "name");
  const campaignName = names(others, "name");
  const template = new Map(templates.map((t) => [t.id, t]));
  const version = new Map(versions.map((v) => [`${v.template_id}:${v.version}`, v]));
  return new Map(
    campaigns.map((c) => {
      const s = setup(c);
      const f = c.audience_filter ?? {};
      const t = template.get(c.template_id);
      // A draft sends the text as it is now; a launched campaign keeps the text it was launched with.
      const text = t && c.status !== "draft" ? (version.get(`${c.template_id}:${c.template_version}`) ?? t) : t;
      const file = parseAttachment(text?.media_url ?? null);
      const chosen = f.contact_ids?.length ?? 0;
      const audience =
        c.kind === "outbound" ? "عملاء محتملون من البحث"
        : s?.mode === "pipeline" ? "حسب المرحلة"
        : s?.mode === "file" ? `ملف أو أرقام ملصقة (${chosen})`
        : s?.mode === "contacts" ? `جهات اتصال مختارة (${chosen})`
        : f.contact_ids ? `${chosen} عميل محدد؛ حملة قديمة لم تُحفظ مراحلها`
        : f.lifecycle_stage ? `نوع العميل: ${LIFECYCLE[f.lifecycle_stage] ?? f.lifecycle_stage}`
        : "كل العملاء";
      const about: CampaignAbout = {
        numbers: senderIds(c).map((id) => numberName.get(id) ?? "رقم محذوف"),
        template: t ? { name: t.name, body: String(text.body ?? "").slice(0, 2000), file: file ? attachmentLabel(file.kind) : null } : null,
        audience,
        stages: s?.mode === "pipeline" ? (s.stage_ids ?? []).map((id) => stageName.get(id) ?? "مرحلة محذوفة") : [],
        minDays: s?.mode === "pipeline" ? (s.min_days ?? 0) : 0,
        excluded: ((f.exclude_campaign_ids ?? []) as string[]).map((id) => campaignName.get(id) ?? "حملة محذوفة"),
        follows: s?.root ? (campaignName.get(s.root) ?? "حملة محذوفة") : null,
      };
      return [c.id as string, about];
    }),
  );
}

/** Stage-based campaigns take the people who are in the stages now, not when the draft was saved. */
export async function currentFilter(org: string, filter: any): Promise<any> {
  const setup = filter?.setup as CampaignSetup | undefined;
  if (setup?.mode !== "pipeline") return filter ?? {};
  if (!setup.stage_ids?.length) throw new Error("الحملة غير مكتملة: اختر المستلمين أولًا");
  const known = await stagesOf(org, setup.stage_ids);
  if (known.length !== new Set(setup.stage_ids).size) throw new Error("مرحلة من مراحل هذه الحملة حُذفت؛ افتح الحملة واختر المراحل من جديد");
  const { stageContacts } = await import("./audience.server");
  const { contacts } = await stageContacts(org, setup.stage_ids, setup.min_days ?? 0);
  const ids = refreshedContacts(filter.contact_ids ?? [], contacts.map((c) => c.id), setup.unticked ?? []);
  if (ids.length > 10_000) throw new Error(`${ids.length} عميل: الحد الأقصى للحملة 10000`);
  return { ...filter, contact_ids: ids };
}

/** Fills the campaign form: a draft to go on with, or a new campaign for whoever an earlier one did not reach. */
export async function campaignForm(org: string, id: string, as: "draft" | "rest") {
  const c = await checked<any>(db.from("cmp_campaigns").select("*").eq("id", id).eq("organization_id", org).maybeSingle());
  if (!c || c.kind === "outbound") throw new Error("الحملة غير موجودة أو لا تتبع مؤسستك");
  if (as === "draft" && c.status !== "draft") throw new Error("هذه الحملة أُطلقت؛ يمكن تعديل المسودات فقط");
  if (as === "rest" && !(Number(c.stats?.total) > 0)) throw new Error("هذه الحملة لم تبدأ بعد، فلا يوجد متبقٍّ منها");
  const notices: string[] = [];
  const choice = choiceOf(c.audience_filter);
  const setup = c.audience_filter?.setup as CampaignSetup | undefined;
  let root = setup?.root ?? null;
  let name = c.name as string;
  if (as === "rest") {
    const rest = restOf(c);
    root = rest.root;
    choice.excludeIds = rest.excludeIds;
    const taken = await checked<any[]>(db.from("cmp_campaigns").select("name").eq("organization_id", org).order("created_at", { ascending: false }).limit(1000));
    name = restName(name, taken.map((t) => t.name));
    if (!setup && c.audience_filter?.contact_ids) {
      choice.mode = "pipeline";
      choice.contactIds = [];
      notices.push("هذه الحملة أقدم من حفظ المراحل، فاختر المراحل مرة واحدة. ومن وصلتهم مستثنون تلقائيًا.");
    }
    if (choice.stages.unticked.length) {
      choice.stages.unticked = [];
      notices.push("كنت شايل أشخاصًا من القائمة بيدك؛ رجعوا لها لأنهم لم تصلهم الحملة. شيلهم من جديد إذا أردت.");
    }
  }
  if (choice.stages.stageIds.length) {
    const known = new Set((await stagesOf(org, choice.stages.stageIds)).map((s) => s.id));
    if (known.size < choice.stages.stageIds.length) notices.push("مرحلة من مراحل هذه الحملة حُذفت، فأُزيلت من الاختيار.");
    choice.stages.stageIds = choice.stages.stageIds.filter((x) => known.has(x));
  }
  // A list trimmed by hand does not grow by itself: whoever came into the stages since is shown unticked.
  if (as === "draft" && choice.mode === "pipeline" && choice.stages.stageIds.length && choice.stages.unticked.length) {
    const { stageContacts } = await import("./audience.server");
    const { contacts } = await stageContacts(org, choice.stages.stageIds, choice.stages.minDays);
    const seen = new Set([...choice.contactIds, ...choice.stages.unticked]);
    const fresh = contacts.map((x) => x.id).filter((x) => !seen.has(x));
    if (fresh.length) {
      choice.stages.unticked = [...choice.stages.unticked, ...fresh].slice(0, 10_000);
      notices.push(`دخل المراحل ${fresh.length} عميل بعد آخر حفظ. لم نحددهم لأنك اخترت القائمة بيدك؛ علّم عليهم إذا أردت.`);
    }
  }
  if (choice.excludeIds.length) {
    const known = new Set((await byIds(choice.excludeIds, (part) => db.from("cmp_campaigns").select("id").eq("organization_id", org).in("id", part))).map((x) => x.id));
    if (known.size < choice.excludeIds.length) notices.push("حملة سابقة مستثناة حُذفت، فلا نعرف من وصلتهم؛ قد تصلهم هذه الحملة أيضًا.");
    choice.excludeIds = choice.excludeIds.filter((x) => known.has(x));
  }
  const numbers = senderIds(c);
  const accounts = await byIds(numbers, (part) => db.from("msg_channel_accounts").select("id").eq("organization_id", org).in("id", part));
  return {
    draftId: as === "draft" ? (c.id as string) : null,
    name,
    accountIds: numbers.filter((x) => accounts.some((a) => a.id === x)),
    templateId: c.template_id as string,
    throttle: c.throttle_per_minute as number,
    scheduledAt: as === "draft" ? ((c.scheduled_at ?? null) as string | null) : null,
    step: as === "draft" ? Math.min(4, Math.max(1, setup?.step ?? 3)) : 1,
    audience: choice,
    root,
    source: as === "rest" ? (c.name as string) : null,
    notices,
  };
}
export type CampaignForm = Awaited<ReturnType<typeof campaignForm>>;
