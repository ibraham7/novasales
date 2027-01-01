import { createServerFn } from "@tanstack/react-start";
import { z } from "@/lib/validation";
import { isOwnLabel, linkChanges, type StageLink } from "./stage-labels";

const MISSING = new Set(["42P01", "PGRST205", "PGRST202"]);
const fail = (error: { code?: string; message: string }) =>
  new Error(error.code && MISSING.has(error.code) ? "شغّل ملف SQL الخاص بليبلز المراحل على قاعدة البيانات أولاً" : error.message);

/** Only managers, only where the feature is open, and only a number of their own organization whose engine has labels. */
async function managerOf(accountId: string) {
  const { requireAnyPermission } = await import("@/platform/rbac/rbac.server");
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { stageLabelsAllowed } = await import("./stage-labels.server");
  const { resolveAccountProvider } = await import("./registry.server");
  const { organizationId, userId } = await requireAnyPermission(["org.manage"]);
  if (!stageLabelsAllowed(organizationId)) throw new Error("ربط المراحل بليبلز واتساب غير مفعّل لمؤسستك حالياً");
  const db = supabaseAdmin as any;
  const { data: account, error } = await db.from("msg_channel_accounts").select("id").eq("id", accountId).eq("organization_id", organizationId).maybeSingle();
  if (error) throw fail(error);
  if (!account) throw new Error("الرقم غير موجود");
  const ref = await resolveAccountProvider(accountId);
  if (!ref.provider.setChatLabel) throw new Error("محرّك هذا الرقم لا يدعم ليبلز واتساب");
  return { db, organizationId, userId, ref };
}

async function stagesOf(db: any, organizationId: string) {
  const pipelines = await db.from("crm_pipelines").select("id,name").eq("organization_id", organizationId).order("created_at", { ascending: true });
  if (pipelines.error) throw fail(pipelines.error);
  const ids = (pipelines.data ?? []).map((p: any) => p.id);
  const stages = ids.length ? await db.from("crm_pipeline_stages").select("id,name,pipeline_id,ord").in("pipeline_id", ids).order("ord", { ascending: true }) : { data: [] };
  if (stages.error) throw fail(stages.error);
  return (pipelines.data ?? []).map((p: any) => ({
    id: p.id as string, name: p.name as string,
    stages: (stages.data ?? []).filter((s: any) => s.pipeline_id === p.id).map((s: any) => ({ id: s.id as string, name: s.name as string })),
  })) as { id: string; name: string; stages: { id: string; name: string }[] }[];
}

async function linksOf(db: any, accountId: string): Promise<StageLink[]> {
  const { data, error } = await db.from("wa_stage_label_map").select("stage_id,label_id").eq("channel_account_id", accountId);
  if (error) throw fail(error);
  return (data ?? []).map((r: any) => ({ stageId: r.stage_id, labelId: r.label_id }));
}

/** Is the feature open for this organization, and is the caller a manager? (shows or hides the button) */
export const stageLabelsAvailable = createServerFn({ method: "GET" }).handler(async () => {
  const { getWorkspaceAccess } = await import("@/platform/rbac/rbac.server");
  const { stageLabelsAllowed } = await import("./stage-labels.server");
  const access = await getWorkspaceAccess();
  return { available: stageLabelsAllowed(access.organizationId) && (access.isSuperAdmin || access.permissions.includes("org.manage")) };
});

export const getStageLabels = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ accountId: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const { db, organizationId, ref } = await managerOf(data.accountId);
    const [settings, links, names, pipelines, onPhone, problems] = await Promise.all([
      db.from("wa_stage_label_settings").select("enabled").eq("channel_account_id", data.accountId).maybeSingle(),
      linksOf(db, data.accountId),
      db.from("wa_labels").select("label_id,name").eq("channel_account_id", data.accountId),
      stagesOf(db, organizationId),
      ref.provider.listLabels!(ref.externalRef).catch((e: unknown) => { console.warn("[stage-labels] labels not read", e instanceof Error ? e.message : e); return null; }),
      db.from("wa_stage_label_chats").select("last_error,msg_sessions!inner(channel_account_id)").eq("msg_sessions.channel_account_id", data.accountId)
        .not("last_error", "is", null).order("updated_at", { ascending: false }).limit(1),
    ]);
    for (const r of [settings, names, problems]) if (r.error) throw fail(r.error);
    const known = new Map<string, string>((names.data ?? []).map((r: any) => [r.label_id, r.name]));
    const ids = new Set([...(onPhone ?? []).map((l) => l.id), ...known.keys(), ...links.map((l) => l.labelId)].filter(isOwnLabel));
    return {
      enabled: Boolean(settings.data?.enabled),
      labels: [...ids].sort((a, b) => Number(a) - Number(b)).map((id) => ({ id, name: known.get(id) ?? onPhone?.find((l) => l.id === id)?.name.trim() ?? "" })),
      engineAnswered: onPhone !== null,
      links,
      pipelines,
      lastError: (problems.data?.[0]?.last_error as string | undefined) ?? null,
    };
  });

export const saveStageLabels = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z.object({
      accountId: z.string().uuid(),
      enabled: z.boolean(),
      links: z.array(z.object({ stageId: z.string().uuid(), labelId: z.string().refine(isOwnLabel, "هذا الليبل لا يمكن ربطه بمرحلة") })).max(200)
        .refine((v) => new Set(v.map((l) => l.stageId)).size === v.length, "كل مرحلة تُربط بليبل واحد"),
      names: z.array(z.object({ labelId: z.string().refine(isOwnLabel), name: z.string().trim().min(1, "اكتب اسم الليبل").max(100) })).max(100),
    })
      .refine((v) => !v.enabled || v.links.length > 0, "اربط مرحلة واحدة على الأقل قبل التشغيل")
      .parse(d),
  )
  .handler(async ({ data }) => {
    const { db, organizationId, userId } = await managerOf(data.accountId);
    const allowed = new Set((await stagesOf(db, organizationId)).flatMap((p) => p.stages.map((s) => s.id)));
    if (data.links.some((l) => !allowed.has(l.stageId))) throw new Error("إحدى المراحل لم تعد موجودة؛ أعد فتح النافذة");
    const own = { channel_account_id: data.accountId, organization_id: organizationId };
    const now = new Date().toISOString();
    const must = async (query: any) => { const { error } = await query; if (error) throw fail(error); };

    if (data.names.length) await must(db.from("wa_labels").upsert(data.names.map((n) => ({ ...own, label_id: n.labelId, name: n.name, updated_at: now })), { onConflict: "channel_account_id,label_id" }));
    const changes = linkChanges(await linksOf(db, data.accountId), data.links);
    if (changes.remove.length) await must(db.from("wa_stage_label_map").delete().eq("channel_account_id", data.accountId).in("stage_id", changes.remove));
    if (changes.set.length) await must(db.from("wa_stage_label_map").upsert(changes.set.map((l) => ({ ...own, stage_id: l.stageId, label_id: l.labelId, mapped_at: now })), { onConflict: "channel_account_id,stage_id" }));
    // Switching on starts from this moment: tickets already in their stage are left alone.
    const before = await db.from("wa_stage_label_settings").select("enabled").eq("channel_account_id", data.accountId).maybeSingle();
    if (before.error) throw fail(before.error);
    await must(db.from("wa_stage_label_settings").upsert(
      { ...own, enabled: data.enabled, ...(data.enabled && !before.data?.enabled ? { enabled_at: now } : {}), updated_by: userId, updated_at: now },
      { onConflict: "channel_account_id" },
    ));
    return { ok: true };
  });
