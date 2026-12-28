import { createServerFn } from "@tanstack/react-start";
import { z } from "@/lib/validation";
import { campaignAccess, ownCampaign, checked, allRows } from "./access.server";
import { senderIds } from "./senders-core";

const AudienceSchema = z
  .object({
    lifecycle_stage: z.string().optional(),
    department_id: z.string().uuid().optional(),
    tag_ids: z.array(z.string().uuid()).optional(),
    lead_status: z.string().optional(),
    contact_ids: z.array(z.string().uuid()).max(10000).optional(),
    exclude_campaign_ids: z.array(z.string().uuid()).max(50).optional(),
    setup: z
      .object({
        mode: z.enum(["file", "contacts", "stage", "pipeline"]),
        step: z.number().int().min(1).max(4).optional(),
        stage_ids: z.array(z.string().uuid()).max(100).optional(),
        min_days: z.number().int().min(0).max(365).optional(),
        unticked: z.array(z.string().uuid()).max(10000).optional(),
        root: z.string().uuid().optional(),
      })
      .optional(),
  })
  .partial();
const NumbersSchema = z.array(z.string().uuid()).min(1, "اختر رقم واتساب واحدًا على الأقل").max(50);

/** The chosen numbers, each connected and of this organization, in the order they were chosen. */
async function connectedNumbers(db: any, organizationId: string, ids: string[], unfinished = false) {
  const wanted = [...new Set(ids)];
  const rows = await checked<any[]>(db.from("msg_channel_accounts").select("id,display_name,status").eq("organization_id", organizationId).in("id", wanted));
  const accounts = wanted.map((id) => rows.find((r) => r.id === id));
  if (accounts.some((a) => !a)) throw new Error("اختر حساب واتساب متصلًا تابعًا لمؤسستك");
  const off = accounts.filter((a) => a.status !== "connected");
  if (off.length && !unfinished) throw new Error(`هذه الأرقام غير متصلة: ${off.map((a) => a.display_name).join("، ")}`);
  return accounts as { id: string; display_name: string }[];
}

export const listCampaigns = createServerFn({ method: "GET" }).handler(async () => {
  const { organizationId, db, canManage, canSend } = await campaignAccess();
  const { data, error } = await db
    .from("cmp_campaigns")
    .select("*")
    .eq("organization_id", organizationId)
    .order("created_at", { ascending: false });
  if (error) throw new Error("تعذر حفظ أو تحميل الحملة؛ أعد المحاولة");
  const { describeCampaigns } = await import("./setup.server");
  const about = await describeCampaigns(organizationId, data ?? []);
  // The people themselves (thousands of ids) stay on the server: the list is asked for every few seconds.
  const campaigns = (data ?? []).map(({ audience_filter: _people, ...c }: any) => ({ ...c, about: about.get(c.id)! }));
  return { campaigns: campaigns as any[], canManage, canSend };
});

export const getCampaign = createServerFn({ method: "GET" })
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const { organizationId, db, canManage } = await campaignAccess();
    const c = await ownCampaign(db, data.id, organizationId);
    const recipients = await allRows(() =>
      db
        .from("cmp_recipients")
        .select("*")
        .eq("campaign_id", data.id)
        .eq("organization_id", organizationId)
        .order("created_at", { ascending: false })
        .order("id"),
    );
    const numbers = senderIds(c);
    const accounts = await checked<any[]>(db.from("msg_channel_accounts").select("id,display_name").eq("organization_id", organizationId).in("id", numbers));
    const senders = numbers.map((id) => ({ id, name: (accounts.find((a) => a.id === id)?.display_name ?? "رقم محذوف") as string }));
    const { describeCampaigns } = await import("./setup.server");
    const about = (await describeCampaigns(organizationId, [c])).get(c.id)!;
    const { audience_filter: _people, ...campaign } = c;
    return { campaign: campaign as any, recipients, senders, about, canManage };
  });

/** The campaign form filled in: a draft to go on with, or «إرسال للمتبقي» for whoever this campaign did not reach. Saves nothing. */
export const getCampaignForm = createServerFn({ method: "GET" })
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid(), as: z.enum(["draft", "rest"]) }).parse(d))
  .handler(async ({ data }) => {
    const { organizationId } = await campaignAccess("manage");
    const { campaignForm } = await import("./setup.server");
    return campaignForm(organizationId, data.id, data.as);
  });

/** Who would get the draft if it were launched now, for the question before launching. */
export const checkCampaignLaunch = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const { organizationId, db } = await campaignAccess("send");
    const c = await ownCampaign(db, data.id, organizationId);
    if (c.status !== "draft") throw new Error("يمكن إطلاق المسودات فقط");
    if (c.kind === "outbound") return { count: Number(c.stats?.total ?? 0), senders: [] };
    const { currentFilter } = await import("./setup.server");
    const { previewAudience } = await import("./audience.server");
    const { contactIds } = await previewAudience(organizationId, await currentFilter(organizationId, c.audience_filter));
    if (!contactIds.length) throw new Error("لا يوجد أحد ليستلم هذه الحملة الآن");
    const accounts = await connectedNumbers(db, organizationId, senderIds(c));
    if (accounts.length < 2) return { count: contactIds.length, senders: accounts.map((a) => ({ name: a.display_name, count: contactIds.length })) };
    const { assignSenders } = await import("./senders.server");
    const choices = [...(await assignSenders(organizationId, contactIds, accounts.map((a) => a.id))).values()];
    return { count: contactIds.length, senders: accounts.map((a) => ({ name: a.display_name, count: choices.filter((x) => x.accountId === a.id).length })) };
  });

export const previewCampaignAudience = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        audience_filter: AudienceSchema,
        throttle_per_minute: z.number().int().min(1).max(1000).default(20),
        channel_account_ids: NumbersSchema.optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const { organizationId, db } = await campaignAccess("manage");
    const { previewAudience, estimateSendTime } = await import("./audience.server");
    const { contactIds, ...preview } = await previewAudience(organizationId, data.audience_filter as any);
    // How many customers each number writes to, before anything is saved.
    let senders: { id: string; name: string; count: number; fresh: number }[] = [];
    if ((data.channel_account_ids?.length ?? 0) > 1) {
      const accounts = await connectedNumbers(db, organizationId, data.channel_account_ids!);
      const { assignSenders } = await import("./senders.server");
      const choices = [...(await assignSenders(organizationId, contactIds, accounts.map((a) => a.id))).values()];
      senders = accounts.map((a) => {
        const own = choices.filter((c) => c.accountId === a.id);
        return { id: a.id, name: a.display_name, count: own.length, fresh: own.filter((c) => c.why !== "chat").length };
      });
    }
    const eta = estimateSendTime(preview.count, data.throttle_per_minute);
    return { count: preview.count, sample: preview.sample, eta, unknownNumbers: preview.unknownNumbers, excluded: preview.excluded, senders };
  });

/** Imports cleaned numbers from an Excel/CSV file as contacts and returns their ids for the campaign. */
export const importCampaignAudience = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        rows: z
          .array(z.object({ phone: z.string().regex(/^[1-9]\d{7,14}$/), name: z.string().trim().max(120).nullable() }))
          .min(1, "الملف لا يحتوي أرقامًا صالحة")
          .max(5000, "الحد الأقصى 5000 رقم في الملف الواحد"),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const { organizationId } = await campaignAccess("manage");
    const { importAudienceContacts } = await import("./audience.server");
    const unique = [...new Map(data.rows.map((r) => [r.phone, r])).values()];
    return importAudienceContacts(organizationId, unique);
  });

/** Contacts with a WhatsApp number, searched by name or number, to choose campaign recipients. */
export const searchCampaignContacts = createServerFn({ method: "GET" })
  .inputValidator((d: unknown) => z.object({ search: z.string().max(100).default("") }).parse(d ?? {}))
  .handler(async ({ data }) => {
    const { organizationId } = await campaignAccess("manage");
    const { searchAudienceContacts } = await import("./audience.server");
    return searchAudienceContacts(organizationId, data.search);
  });

/** Names of people chosen earlier (id → name, or the number when there is no name). */
export const campaignContactNames = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ ids: z.array(z.string().uuid()).min(1).max(20) }).parse(d))
  .handler(async ({ data }) => {
    const { organizationId } = await campaignAccess("manage");
    const { contactNames } = await import("./audience.server");
    return contactNames(organizationId, data.ids);
  });

/** Customers whose ticket is in the chosen stages (for N days or more), to send them a campaign such as an offer. */
export const listStageContacts = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ stageIds: z.array(z.string().uuid()).min(1).max(100), minDays: z.number().int().min(0).max(365).default(0) }).parse(d))
  .handler(async ({ data }) => {
    const { organizationId } = await campaignAccess("manage");
    const { stageContacts } = await import("./audience.server");
    return stageContacts(organizationId, data.stageIds, data.minDays);
  });

/** Earlier campaigns that reached someone (or are sending now), so a new one can leave those people out. */
export const listReachedCampaigns = createServerFn({ method: "GET" }).handler(async () => {
  const { organizationId, db } = await campaignAccess("manage");
  const rows = await checked<any[]>(
    db.from("cmp_campaigns").select("id,name,status,stats,started_at,created_at").eq("organization_id", organizationId).neq("status", "draft").order("created_at", { ascending: false }).limit(100),
  );
  return rows
    .map((c) => ({
      id: c.id as string,
      name: c.name as string,
      at: (c.started_at ?? c.created_at) as string,
      reached: Number(c.stats?.sent ?? 0),
      waiting: ["scheduled", "running", "paused"].includes(c.status) ? Number(c.stats?.queued ?? 0) + Number(c.stats?.sending ?? 0) : 0,
    }))
    .filter((c) => c.reached + c.waiting > 0);
});

export const saveCampaign = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid().optional(),
        name: z.string().trim().min(1).max(200),
        /** One number, or several: then every customer gets it from the number they talk to. */
        channel_account_ids: NumbersSchema,
        template_id: z.string().uuid(),
        audience_filter: AudienceSchema,
        throttle_per_minute: z.number().int().min(1).max(1000).default(20),
        scheduled_at: z.string().optional().nullable(),
        /** Saved by the form while the person is still working: what is missing is checked at launch. */
        unfinished: z.boolean().default(false),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const { organizationId, db, access } = await campaignAccess("manage");
    const userId = access.userId;
    if (data.id) {
      const old = await ownCampaign(db, data.id, organizationId);
      if (old.status !== "draft" || old.kind === "outbound") throw new Error("يمكن تعديل المسودات فقط");
    }
    if (
      data.scheduled_at &&
      !data.unfinished &&
      (!Number.isFinite(Date.parse(data.scheduled_at)) ||
        Date.parse(data.scheduled_at) <= Date.now())
    )
      throw new Error("اختر موعدًا صحيحًا في المستقبل");
    if (!data.unfinished && data.audience_filter.contact_ids && !data.audience_filter.contact_ids.length)
      throw new Error("اختر مستلمًا واحدًا على الأقل");
    const excluded = [...new Set(data.audience_filter.exclude_campaign_ids ?? [])];
    if (excluded.length) {
      const known = await checked<any[]>(db.from("cmp_campaigns").select("id").eq("organization_id", organizationId).in("id", excluded));
      if (known.length !== excluded.length || excluded.includes(data.id ?? "")) throw new Error("إحدى الحملات المستثناة لم تعد موجودة؛ حدّث الصفحة");
    }
    const accounts = await connectedNumbers(db, organizationId, data.channel_account_ids, data.unfinished);
    const { data: tpl } = await db
      .from("cmp_templates")
      .select("version,body,media_url")
      .eq("id", data.template_id)
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (!tpl) throw new Error("القالب غير موجود في مؤسستك");
    if (!data.unfinished) {
      const { assertNumberCanSend } = await import("./attachment.server");
      for (const a of accounts) await assertNumberCanSend(a.id, tpl.media_url);
    }
    const row: Record<string, any> = {
      organization_id: organizationId,
      name: data.name,
      channel_account_id: accounts[0]!.id,
      template_id: data.template_id,
      template_version: tpl?.version ?? 1,
      audience_filter: { ...data.audience_filter, ...(accounts.length > 1 ? { send_from: accounts.map((a) => a.id) } : {}) },
      throttle_per_minute: data.throttle_per_minute,
      scheduled_at: data.scheduled_at ?? null,
    };
    if (data.id) {
      const { error } = await db
        .from("cmp_campaigns")
        .update(row)
        .eq("id", data.id)
        .eq("organization_id", organizationId)
        .eq("status", "draft")
        .select("id")
        .single();
      if (error) throw new Error("تعذر حفظ أو تحميل الحملة؛ أعد المحاولة");
      return { id: data.id };
    }
    row.created_by = userId;
    row.status = "draft";
    const { data: created, error } = await db
      .from("cmp_campaigns")
      .insert(row)
      .select("id")
      .single();
    if (error) throw new Error("تعذر حفظ أو تحميل الحملة؛ أعد المحاولة");
    return { id: created.id };
  });

export const launchCampaign = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z.object({ id: z.string().uuid(), sendNow: z.boolean().default(true) }).parse(d),
  )
  .handler(async ({ data }) => {
    const { organizationId, db } = await campaignAccess("send");
    const c = await ownCampaign(db, data.id, organizationId);
    if (c.status !== "draft") throw new Error("يمكن إطلاق المسودات فقط");
    const scheduled = data.sendNow ? new Date().toISOString() : c.scheduled_at;
    if (!scheduled || (!data.sendNow && Date.parse(scheduled) <= Date.now()))
      throw new Error("حدد موعدًا مستقبليًا أو اختر الإطلاق الآن");
    const tpl = await checked<any>(
      db
        .from("cmp_templates")
        .select("version,body,media_url")
        .eq("id", c.template_id)
        .eq("organization_id", organizationId)
        .single(),
    );
    const vars = [...String(tpl.body).matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)].map((m) => m[1]);
    if (vars.some((v) => v !== "name"))
      throw new Error("قوالب الحملات تدعم متغير {{name}} فقط حاليًا");
    const accounts = await connectedNumbers(db, organizationId, senderIds(c));
    const { assertNumberCanSend } = await import("./attachment.server");
    for (const a of accounts) await assertNumberCanSend(a.id, tpl.media_url);
    // The people of the chosen stages are read again: a draft can wait for days before it is launched.
    let people = {};
    if (c.kind !== "outbound") {
      const { currentFilter } = await import("./setup.server");
      const { previewAudience } = await import("./audience.server");
      const audience_filter = await currentFilter(organizationId, c.audience_filter);
      if (!(await previewAudience(organizationId, audience_filter)).count) throw new Error("لا يوجد أحد ليستلم هذه الحملة الآن");
      people = { audience_filter };
    }
    await checked(
      db
        .from("cmp_campaigns")
        .update({ status: "scheduled", scheduled_at: scheduled, template_version: tpl.version, ...people })
        .eq("id", data.id)
        .eq("organization_id", organizationId)
        .eq("status", "draft")
        .select("id")
        .single(),
    );
    return { ok: true };
  });

export const controlCampaign = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z.object({ id: z.string().uuid(), action: z.enum(["pause", "resume", "cancel"]) }).parse(d),
  )
  .handler(async ({ data }) => {
    const { organizationId, db } = await campaignAccess("send");
    const c = await ownCampaign(db, data.id, organizationId);
    const allowed =
      data.action === "pause"
        ? ["running", "scheduled"]
        : data.action === "resume"
          ? ["paused"]
          : ["draft", "scheduled", "running", "paused"];
    if (!allowed.includes(c.status))
      throw new Error("لا يمكن تنفيذ الإجراء في حالة الحملة الحالية");
    await checked(
      db
        .from("cmp_campaigns")
        .update({
          status:
            data.action === "pause"
              ? "paused"
              : data.action === "resume"
                ? c.scheduled_at && Date.parse(c.scheduled_at) > Date.now()
                  ? "scheduled"
                  : "running"
                : "cancelled",
        })
        .eq("id", data.id)
        .eq("organization_id", organizationId)
        .eq("status", c.status)
        .select("id")
        .single(),
    );
    return { ok: true };
  });

export const deleteCampaign = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const { organizationId, db } = await campaignAccess("manage");
    const c = await ownCampaign(db, data.id, organizationId);
    if (["running", "scheduled", "paused"].includes(c.status))
      throw new Error("ألغِ الحملة قبل حذفها");
    // Another campaign still has to leave out the people this one reached; without it they would get a second message.
    const needing = await checked<any[]>(
      db
        .from("cmp_campaigns")
        .select("name")
        .eq("organization_id", organizationId)
        .in("status", ["draft", "scheduled", "running", "paused"])
        .contains("audience_filter", { exclude_campaign_ids: [data.id] })
        .limit(1),
    );
    if (needing.length) throw new Error(`حملة «${needing[0].name}» تستثني من وصلتهم هذه الحملة؛ لا تُحذف قبل أن تنتهي تلك الحملة أو تُحذف`);
    const { error } = await db
      .from("cmp_campaigns")
      .delete()
      .eq("id", data.id)
      .eq("organization_id", organizationId);
    if (error) throw new Error("تعذر حفظ أو تحميل الحملة؛ أعد المحاولة");
    return { ok: true };
  });

export const processCampaignJobs = createServerFn({ method: "POST" }).handler(async () => {
  const { organizationId } = await campaignAccess("send");
  const { tickCampaigns } = await import("./dispatcher.server");
  return tickCampaigns(organizationId);
});
