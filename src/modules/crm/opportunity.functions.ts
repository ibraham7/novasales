import { createServerFn } from "@tanstack/react-start";
import { z } from "@/lib/validation";
import { asAds } from "@/modules/messaging/ad-source";
import type { ListFilter } from "@/modules/messaging/chat-list-model";

export const OPP_STAGES = ["new", "contacted", "qualified", "negotiation", "won", "lost"] as const;
export type OppStage = (typeof OPP_STAGES)[number];

export const STAGE_LABEL_AR: Record<string, string> = {
  new: "جديد",
  contacted: "تم التواصل",
  qualified: "مؤهل",
  negotiation: "تفاوض",
  won: "فوز",
  lost: "خسارة",
};

// Get the opportunity linked to a chat session, enriched with everything the workspace panel needs.
export const getOpportunityByChat = createServerFn({ method: "GET" })
  .inputValidator((d: unknown) => z.object({ chatId: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const { getWorkspace, supabaseAdmin } = await import("@/platform/workspace/workspace.server");
    const { requireAnyPermission } = await import("@/platform/rbac/rbac.server");
    const { canAccessOpportunityRow } = await import("@/platform/rbac/data-scope.server");
    const db = supabaseAdmin as any;
    const { organizationId } = await getWorkspace();
    // Permission and the linked opportunity are independent reads: one parallel round.
    const [access, { data: link }] = await Promise.all([
      requireAnyPermission(["crm.opportunities.view", "opportunities.view", "opportunities.view_department", "opportunities.view_own"]),
      db
        .from("crm_opportunity_sessions")
        .select("opportunity_id, opp_opportunities(*)")
        .eq("organization_id", organizationId)
        .eq("session_ref", data.chatId)
        .maybeSingle(),
    ]);
    if (!link?.opportunity_id) return null;

    const embedded = link.opp_opportunities;
    const opp: any = Array.isArray(embedded) ? embedded[0] : embedded;
    if (!opp || opp.organization_id !== organizationId) return null;
    if (!canAccessOpportunityRow(access, { owner_agent_id: opp.owner_agent_id, department_id: opp.department_id })) return null;

    // Everything shown in the panel depends only on the opportunity: one more parallel round.
    const [{ data: contact }, { data: owner }, { data: dept }, { data: tagMap }, { data: sup }, { data: cp }] = await Promise.all([
      db.from("crm_contacts").select("*").eq("id", opp.contact_id).maybeSingle(),
      opp.owner_agent_id
        ? db.from("profiles").select("id, full_name").eq("id", opp.owner_agent_id).maybeSingle()
        : Promise.resolve({ data: null }),
      opp.department_id
        ? db.from("org_departments").select("id, name").eq("id", opp.department_id).maybeSingle()
        : Promise.resolve({ data: null }),
      db.from("opp_tags_map").select("tag_id, opp_tags(id, name, color)").eq("opportunity_id", opp.id),
      // Supervisor of department
      opp.department_id
        ? db
            .from("org_department_members")
            .select("user_id, display_name")
            .eq("department_id", opp.department_id)
            .eq("is_supervisor", true)
            .limit(1)
            .maybeSingle()
        : Promise.resolve({ data: null }),
      db
        .from("crm_contact_points")
        .select("identifier, channel_type, is_primary")
        .eq("contact_id", opp.contact_id)
        .eq("organization_id", organizationId),
    ]);

    // The ticket's stage in the sales pipeline (the same names as the board), not the old fixed stage word.
    let pipelineStage: { id: string; name: string; color: string | null } | null = null;
    if (opp.stage_id) {
      const { data: st } = await db.from("crm_pipeline_stages").select("id, name, color, crm_pipelines!inner(organization_id)").eq("id", opp.stage_id).eq("crm_pipelines.organization_id", organizationId).maybeSingle();
      if (st) pipelineStage = { id: st.id, name: st.name, color: st.color ?? null };
    }

    let supervisorName: string | null = sup?.display_name ?? null;
    if (!supervisorName && sup?.user_id) {
      const { data: p } = await db.from("profiles").select("full_name").eq("id", sup.user_id).maybeSingle();
      supervisorName = p?.full_name ?? null;
    }

    // Phone
    const phone =
      (cp ?? []).find((x: any) => x.channel_type === "whatsapp" && x.is_primary)?.identifier ??
      (cp ?? [])[0]?.identifier ??
      null;

    const custom = (contact?.custom_fields ?? {}) as Record<string, unknown>;

    return {
      opportunity: {
        id: opp.id,
        stage: opp.stage as OppStage,
        pipeline_id: opp.pipeline_id ?? null,
        stage_id: opp.stage_id ?? null,
        stage_name: pipelineStage?.name ?? null,
        stage_color: pipelineStage?.color ?? null,
        owner_agent_id: opp.owner_agent_id ?? null,
        source: opp.source ?? null,
        ads: asAds((opp.custom_fields as any)?.ads),
        product_interest: opp.product_interest ?? null,
        priority: opp.priority ?? 0,
        opened_at: opp.opened_at,
        first_response_at: opp.first_response_at,
        outcome: opp.outcome ?? null,
        title: opp.title ?? null,
        value: opp.value ?? null,
        currency: opp.currency ?? null,
      },
      contact: contact
        ? {
          id: contact.id,
          name: contact.display_name ?? contact.full_name ?? null,
          phone,
          email: (custom.email as string | undefined) ?? null,
          country: contact.country ?? null,
          city: contact.city ?? null,
          notes: contact.notes ?? null,
        }
        : null,
      owner: opp.owner_agent_id
        ? { id: opp.owner_agent_id, name: (owner as any)?.full_name ?? null }
        : null,
      supervisor: supervisorName ? { name: supervisorName } : null,
      department: dept ? { id: (dept as any).id, name: (dept as any).name } : null,
      tags: (tagMap ?? [])
        .map((t: any) => t.opp_tags)
        .filter(Boolean)
        .map((t: any) => ({ id: t.id, name: t.name, color: t.color })),
    };
  });

export const listOrgTags = createServerFn({ method: "GET" }).handler(async () => {
  const { getWorkspace, supabaseAdmin } = await import("@/platform/workspace/workspace.server");
  const db = supabaseAdmin as any;
  const { organizationId } = await getWorkspace();
  const { data } = await db
    .from("opp_tags")
    .select("id, name, color")
    .eq("organization_id", organizationId)
    .order("name");
  return data ?? [];
});

export const updateOpportunity = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        opportunityId: z.string().uuid(),
        stage: z.enum(OPP_STAGES).optional(),
        source: z.string().max(80).nullable().optional(),
        product_interest: z.string().max(160).nullable().optional(),
        priority: z.number().int().min(0).max(3).optional(),
        departmentId: z.string().uuid().nullable().optional(),
      })
      .parse(d)
  )
  .handler(async ({ data }) => {
    const { getWorkspace, supabaseAdmin } = await import("@/platform/workspace/workspace.server");
    const { requireAnyPermission } = await import("@/platform/rbac/rbac.server");
    const { canAccessOpportunityRow } = await import("@/platform/rbac/data-scope.server");
    const db = supabaseAdmin as any;
    const { organizationId } = await getWorkspace();
    const access = await requireAnyPermission(["crm.opportunities.update", "opportunities.manage"]);
    const { data: current } = await db
      .from("opp_opportunities")
      .select("owner_agent_id, department_id, lead_id")
      .eq("id", data.opportunityId)
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (!current || !canAccessOpportunityRow(access, current)) throw new Error("لا تملك صلاحية تعديل هذه الفرصة");
    const patch: Record<string, unknown> = {};
    if (data.stage !== undefined) {
      patch.stage = data.stage;
      if (data.stage === "won" || data.stage === "lost") {
        patch.outcome = data.stage;
        patch.closed_at = new Date().toISOString();
      } else {
        patch.outcome = null;
        patch.closed_at = null;
      }
    }
    if (data.source !== undefined) patch.source = data.source;
    if (data.product_interest !== undefined) patch.product_interest = data.product_interest;
    if (data.priority !== undefined) patch.priority = data.priority;
    if (data.departmentId !== undefined) {
      patch.department_id = data.departmentId;
      // Keep the lead's department in sync so subsequent scoping and assignments work.
      if (current.lead_id) {
        await db
          .from("crm_leads")
          .update({ department_id: data.departmentId })
          .eq("id", current.lead_id)
          .eq("organization_id", organizationId);
      }
    }
    const { error } = await db
      .from("opp_opportunities")
      .update(patch)
      .eq("id", data.opportunityId)
      .eq("organization_id", organizationId);
    if (error) throw new Error(error.message);
    if (data.stage) {
      await db.from("domain_events").insert({
        organization_id: organizationId,
        event_type: "crm.opportunity.stage_changed",
        aggregate_type: "opportunity",
        aggregate_id: data.opportunityId,
        payload: { stage: data.stage },
      });
    }
    return { ok: true };
  });

/** Who may edit anyone's note, not only their own. */
function noteManager(access: any): boolean {
  return !!access?.isSuperAdmin || ((access?.permissions ?? []) as string[]).some((p) => p === "opportunities.manage" || p === "org.manage");
}

export const listOppNotes = createServerFn({ method: "GET" })
  .inputValidator((d: unknown) => z.object({ opportunityId: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const { getWorkspace, supabaseAdmin } = await import("@/platform/workspace/workspace.server");
    const { requireAnyPermission } = await import("@/platform/rbac/rbac.server");
    const { canAccessOpportunityRow } = await import("@/platform/rbac/data-scope.server");
    const db = supabaseAdmin as any;
    const { organizationId } = await getWorkspace();
    const access = await requireAnyPermission(["crm.opportunities.view", "opportunities.view", "opportunities.view_department", "opportunities.view_own"]);
    const { data: opp } = await db
      .from("opp_opportunities")
      .select("owner_agent_id, department_id")
      .eq("id", data.opportunityId)
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (!opp || !canAccessOpportunityRow(access, opp)) return [];
    // A note can be edited by its author, or by whoever manages opportunities (the server checks again on save).
    const manager = noteManager(access);
    const { data: notes } = await db
      .from("opp_notes")
      .select("id, body, author_id, created_at")
      .eq("organization_id", organizationId)
      .eq("opportunity_id", data.opportunityId)
      .order("created_at", { ascending: false });
    const authorIds = Array.from(new Set((notes ?? []).map((n: any) => n.author_id).filter(Boolean)));
    const { data: profs } = authorIds.length
      ? await db.from("profiles").select("id, full_name").in("id", authorIds)
      : { data: [] };
    const pMap = new Map((profs ?? []).map((p: any) => [p.id, p.full_name]));
    return (notes ?? []).map((n: any) => ({
      id: n.id,
      body: n.body,
      author_name: n.author_id ? pMap.get(n.author_id) ?? null : null,
      created_at: n.created_at,
      can_edit: manager || (!!n.author_id && n.author_id === access.userId),
    }));
  });

export const addOppNote = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z.object({ opportunityId: z.string().uuid(), body: z.string().trim().min(1).max(4000) }).parse(d)
  )
  .handler(async ({ data }) => {
    const { getWorkspace, supabaseAdmin } = await import("@/platform/workspace/workspace.server");
    const { requireAnyPermission } = await import("@/platform/rbac/rbac.server");
    const { canAccessOpportunityRow } = await import("@/platform/rbac/data-scope.server");
    const db = supabaseAdmin as any;
    const { organizationId, userId } = await getWorkspace();
    const access = await requireAnyPermission(["crm.opportunities.update", "crm.activities.create"]);
    const { data: opp } = await db
      .from("opp_opportunities")
      .select("owner_agent_id, department_id")
      .eq("id", data.opportunityId)
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (!opp || !canAccessOpportunityRow(access, opp)) throw new Error("لا تملك صلاحية إضافة ملاحظة لهذه الفرصة");
    const { error } = await db.from("opp_notes").insert({
      organization_id: organizationId,
      opportunity_id: data.opportunityId,
      author_id: userId,
      body: data.body,
    });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const listOppActivity = createServerFn({ method: "GET" })
  .inputValidator((d: unknown) => z.object({ opportunityId: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const { getWorkspace, supabaseAdmin } = await import("@/platform/workspace/workspace.server");
    const { requireAnyPermission } = await import("@/platform/rbac/rbac.server");
    const { canAccessOpportunityRow } = await import("@/platform/rbac/data-scope.server");
    const db = supabaseAdmin as any;
    const { organizationId } = await getWorkspace();
    const access = await requireAnyPermission(["crm.opportunities.view", "opportunities.view", "opportunities.view_department", "opportunities.view_own"]);
    const { data: opp } = await db
      .from("opp_opportunities")
      .select("owner_agent_id, department_id")
      .eq("id", data.opportunityId)
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (!opp || !canAccessOpportunityRow(access, opp)) return [];
    const { data: rows } = await db
      .from("domain_events")
      .select("id, event_type, payload, created_at, actor_user_id")
      .eq("organization_id", organizationId)
      .eq("aggregate_type", "opportunity")
      .eq("aggregate_id", data.opportunityId)
      .order("created_at", { ascending: false })
      .limit(100);
    return rows ?? [];
  });

export const addOppTag = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        opportunityId: z.string().uuid(),
        name: z.string().trim().min(1).max(40),
      })
      .parse(d)
  )
  .handler(async ({ data }) => {
    const { getWorkspace, supabaseAdmin } = await import("@/platform/workspace/workspace.server");
    const { requireAnyPermission } = await import("@/platform/rbac/rbac.server");
    const { canAccessOpportunityRow } = await import("@/platform/rbac/data-scope.server");
    const db = supabaseAdmin as any;
    const { organizationId } = await getWorkspace();
    const access = await requireAnyPermission(["crm.tags.manage", "crm.opportunities.update"]);
    const { data: opp } = await db
      .from("opp_opportunities")
      .select("owner_agent_id, department_id")
      .eq("id", data.opportunityId)
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (!opp || !canAccessOpportunityRow(access, opp)) throw new Error("لا تملك صلاحية تعديل وسوم هذه الفرصة");
    const name = data.name.trim();
    const { data: existing } = await db
      .from("opp_tags")
      .select("id")
      .eq("organization_id", organizationId)
      .ilike("name", name)
      .maybeSingle();
    let tagId = existing?.id as string | undefined;
    if (!tagId) {
      const { data: t, error } = await db
        .from("opp_tags")
        .insert({ organization_id: organizationId, name, color: "#94a3b8" })
        .select("id")
        .single();
      if (error) throw new Error(error.message);
      tagId = t.id;
    }
    await db
      .from("opp_tags_map")
      .insert({ opportunity_id: data.opportunityId, tag_id: tagId })
      .select()
      .maybeSingle()
      .then(() => { }, () => { });
    return { ok: true };
  });

export const removeOppTag = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z.object({ opportunityId: z.string().uuid(), tagId: z.string().uuid() }).parse(d)
  )
  .handler(async ({ data }) => {
    const { getWorkspace, supabaseAdmin } = await import("@/platform/workspace/workspace.server");
    const { requireAnyPermission } = await import("@/platform/rbac/rbac.server");
    const { canAccessOpportunityRow } = await import("@/platform/rbac/data-scope.server");
    const db = supabaseAdmin as any;
    const { organizationId } = await getWorkspace();
    const access = await requireAnyPermission(["crm.tags.manage", "crm.opportunities.update"]);
    const { data: opp } = await db
      .from("opp_opportunities")
      .select("owner_agent_id, department_id")
      .eq("id", data.opportunityId)
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (!opp || !canAccessOpportunityRow(access, opp)) throw new Error("لا تملك صلاحية تعديل وسوم هذه الفرصة");
    await db
      .from("opp_tags_map")
      .delete()
      .eq("opportunity_id", data.opportunityId)
      .eq("tag_id", data.tagId);
    return { ok: true };
  });

// Enriched chat rows for the chat list.
type ChatListRow = {
  id: string;
  peer_identifier: string | null;
  channel_account_id: string | null;
  last_message_preview: string | null;
  last_message_at: string | null;
  unread_count: number;
  opportunity_id: string | null;
  contact_id: string | null;
  stage: string | null;
  source: string | null;
  priority: number;
  department_id: string | null;
  owner_agent_id: string | null;
  contact_name: string | null;
  department_name: string | null;
  owner_name: string | null;
};

async function everyRow<T>(query: () => any): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await query().range(from, from + 999);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if ((data ?? []).length < 1000) return rows;
  }
}

/** The rows with one of `ids` in `column`, a part of the ids at a time so the address of a request never gets too long. */
async function rowsIn(db: any, table: string, columns: string, column: string, ids: unknown[], organizationId?: string): Promise<any[]> {
  const parts = Array.from({ length: Math.ceil(ids.length / 150) }, (_, i) => ids.slice(i * 150, i * 150 + 150));
  const found = await Promise.all(parts.map((part) => {
    const query = db.from(table).select(columns).in(column, part);
    return organizationId ? query.eq("organization_id", organizationId) : query;
  }));
  return found.flatMap((r: any) => r.data ?? []);
}

/** Sessions joined with their opportunity, contact, department and owner — one round trip via SQL. */
async function loadChatListRows(db: any, organizationId: string, limit: number): Promise<ChatListRow[]> {
  // In pages, because the database may answer with 1000 rows at most.
  const listed = await everyRow<ChatListRow>(() =>
    db.rpc("list_chat_rows", { _organization_id: organizationId, _limit: limit }).order("last_message_at", { ascending: false, nullsFirst: false }).order("id"),
  ).catch(() => null);
  if (listed) return listed;
  // Fallback while the database function is not deployed: the same rows from sequential reads.
  const rows = (await everyRow<any>(() =>
    db.from("msg_sessions").select("*").eq("organization_id", organizationId).order("last_message_at", { ascending: false, nullsFirst: false }).order("id"),
  )).slice(0, limit);
  if (!rows.length) return [];
  const links = await rowsIn(db, "crm_opportunity_sessions", "opportunity_id, session_ref", "session_ref", rows.map((s: any) => s.id), organizationId);
  const oppIds = Array.from(new Set(links.map((l: any) => l.opportunity_id)));
  const opps = await rowsIn(db, "opp_opportunities", "id, contact_id, stage, source, priority, department_id, owner_agent_id, deleted_at", "id", oppIds);
  const oppMap = new Map((opps ?? []).map((o: any) => [o.id, o]));
  // A chat whose ticket is in the trash is not listed. When a session has several tickets, a live one is the one shown.
  const linkMap = new Map<string, string>();
  for (const l of (links ?? []) as any[]) {
    const have = linkMap.get(l.session_ref);
    if (!have || ((oppMap.get(have) as any)?.deleted_at && !(oppMap.get(l.opportunity_id) as any)?.deleted_at)) linkMap.set(l.session_ref, l.opportunity_id);
  }
  const isTrashed = (sessionId: string) => !!(oppMap.get(linkMap.get(sessionId) as string) as any)?.deleted_at;
  const ids = (key: string) => Array.from(new Set((opps ?? []).map((o: any) => o[key]).filter(Boolean)));
  const [contacts, depts, owners] = await Promise.all([
    rowsIn(db, "crm_contacts", "id, display_name, full_name", "id", ids("contact_id")),
    rowsIn(db, "org_departments", "id, name", "id", ids("department_id")),
    rowsIn(db, "profiles", "id, full_name", "id", ids("owner_agent_id")),
  ]);
  const cMap = new Map((contacts ?? []).map((c: any) => [c.id, c.display_name ?? c.full_name]));
  const dMap = new Map((depts ?? []).map((d: any) => [d.id, d.name]));
  const oMap = new Map((owners ?? []).map((o: any) => [o.id, o.full_name]));
  return rows.filter((s: any) => !isTrashed(s.id)).map((s: any) => {
    const opp: any = oppMap.get(linkMap.get(s.id) as string);
    return {
      id: s.id,
      peer_identifier: s.peer_identifier,
      channel_account_id: s.channel_account_id,
      last_message_preview: s.last_message_preview,
      last_message_at: s.last_message_at,
      unread_count: s.unread_count ?? 0,
      opportunity_id: opp?.id ?? null,
      contact_id: opp?.contact_id ?? null,
      stage: opp?.stage ?? null,
      source: opp?.source ?? null,
      priority: opp?.priority ?? 0,
      department_id: opp?.department_id ?? null,
      owner_agent_id: opp?.owner_agent_id ?? null,
      contact_name: (cMap.get(opp?.contact_id) as string) ?? null,
      department_name: (dMap.get(opp?.department_id) as string) ?? null,
      owner_name: (oMap.get(opp?.owner_agent_id) as string) ?? null,
    };
  });
}

/** The most chats one organization's list goes back to (the database function stops there too). */
const MAX_CHATS = 3000;

/**
 * The chat list. What the person may see, the filter and the order are decided over all chats, and only then the first `limit` are sent
 * (the page asks for more on the way down), together with the real numbers for the header, the tabs and the agent filter.
 */
export const listChatsEnriched = createServerFn({ method: "GET" })
  .inputValidator((d: unknown) =>
    z.object({
      limit: z.number().int().min(1).max(MAX_CHATS).default(200),
      filter: z.union([z.enum(["all", "unread"]), z.string().regex(/^label:[0-9a-f-]{36}$/i)]).default("all"),
      owner: z.union([z.enum(["all", "none"]), z.string().uuid()]).default("all"),
    }).parse(d ?? {}))
  .handler(async ({ data }) => {
    const { getWorkspace, supabaseAdmin } = await import("@/platform/workspace/workspace.server");
    const { requireAnyPermission } = await import("@/platform/rbac/rbac.server");
    const { canAccessOpportunityRow, getOpportunityVisibility } = await import("@/platform/rbac/data-scope.server");
    const db = supabaseAdmin as any;
    const { organizationId, userId } = await getWorkspace();

    // Permissions, the joined rows and the number-to-department links are independent: one parallel round.
    const { loadMyChatMeta } = await import("@/modules/messaging/chat-meta");
    const { listPage } = await import("@/modules/messaging/chat-list-model");
    const [access, allRows, accountLinks, trashedIds, mine]: [
      Awaited<ReturnType<typeof requireAnyPermission>>,
      ChatListRow[],
      { account_id: string; department_id: string }[],
      Set<string>,
      Awaited<ReturnType<typeof loadMyChatMeta>>,
    ] = await Promise.all([
      requireAnyPermission(["messaging.send", "crm.opportunities.view", "opportunities.view", "opportunities.view_department", "opportunities.view_own"]),
      loadChatListRows(db, organizationId, MAX_CHATS),
      db
        .from("msg_channel_account_departments")
        .select("account_id, department_id")
        .eq("organization_id", organizationId)
        .then((result: any) => {
          if (result.error) throw new Error(result.error.message);
          return (result.data ?? []) as { account_id: string; department_id: string }[];
        }),
      // Tickets in the trash: their chats are not listed (the database function that builds the rows does not know about the trash).
      everyRow<{ id: string }>(() =>
        db.from("opp_opportunities").select("id").eq("organization_id", organizationId).not("deleted_at", "is", null).order("id"),
      ).then((trashed) => new Set(trashed.map((row) => row.id))),
      // Pins and lists are extras: without them the list still opens.
      loadMyChatMeta(db, organizationId, userId).catch((e) => {
        console.warn("[chats] my marks skipped", e instanceof Error ? e.message : e);
        return { installed: false, labels: [], chats: {} };
      }),
    ]);

    // نطاق الرؤية: الرقم (حساب القناة) المرتبط بأقسام المستخدم.
    const visibility = getOpportunityVisibility(access);
    const seesAll = visibility === "all";
    const departmentAccounts = seesAll
      ? []
      : accountLinks.filter((link) => access.departmentIds.includes(link.department_id)).map((link) => link.account_id);
    // A department supervisor sees every chat on the department's numbers. An agent sees only the chats on a number that is their own
    // (plus the tickets assigned to them): sharing a department with a colleague must not show that colleague's chats.
    let allowedAccounts = new Set<string>(departmentAccounts);
    if (visibility === "own" && departmentAccounts.length) {
      const { data: owned } = await db.from("msg_channel_accounts").select("id").eq("organization_id", organizationId).eq("owner_user_id", userId).in("id", departmentAccounts);
      allowedAccounts = new Set<string>(((owned ?? []) as { id: string }[]).map((a) => a.id));
    }

    const visible = allRows.filter((s) => {
      if (s.opportunity_id && trashedIds.has(s.opportunity_id)) return false;
      if (seesAll || (!!s.channel_account_id && allowedAccounts.has(s.channel_account_id))) return true;
      return !!s.opportunity_id && canAccessOpportunityRow(access, { owner_agent_id: s.owner_agent_id, department_id: s.department_id });
    });
    const { rows, matching, counts } = listPage(visible, mine.chats, { filter: data.filter as ListFilter, owner: data.owner, limit: data.limit });

    // Profile pictures: the copy kept in our storage (shown through a short-lived link), else the link WhatsApp gave. A problem
    // here (the SQL not installed yet) only means no pictures; the list itself is never held back by it.
    const avatarOf = new Map<string, string>();
    try {
      const contactIds = [...new Set(rows.map((r) => r.contact_id).filter(Boolean))] as string[];
      const { signedAvatars } = await import("@/modules/messaging/avatar.server");
      const paths = new Map<string, string>();
      const links = new Map<string, string>();
      for (let i = 0; i < contactIds.length; i += 200) {
        const { data: cs, error: ce } = await db.from("crm_contacts").select("id, avatar_url, avatar_path").eq("organization_id", organizationId).in("id", contactIds.slice(i, i + 200));
        if (ce) {
          const { data: fallback } = await db.from("crm_contacts").select("id, avatar_url").eq("organization_id", organizationId).in("id", contactIds.slice(i, i + 200));
          for (const c of fallback ?? []) if (c.avatar_url) links.set(c.id, c.avatar_url);
          continue;
        }
        for (const c of cs ?? []) {
          if (c.avatar_path) paths.set(c.id, c.avatar_path);
          if (c.avatar_url) links.set(c.id, c.avatar_url);
        }
      }
      const signed = await signedAvatars([...paths.values()]);
      // Customers in the list without a stored picture: ask WhatsApp for a few now, in the background.
      const { requestMissingAvatars } = await import("@/modules/messaging/avatar.server");
      requestMissingAvatars(organizationId, contactIds.filter((id) => !paths.has(id)));
      for (const [id, link] of links) avatarOf.set(id, link);
      for (const [id, path] of paths) if (signed.get(path)) avatarOf.set(id, signed.get(path)!);
    } catch (e) {
      console.warn("[chats] pictures skipped", e instanceof Error ? e.message : e);
    }

    const list = rows.map((s) => {
      const phone = String(s.peer_identifier ?? "").split("@")[0];
      return {
        id: s.id,
        opportunity_id: (s.opportunity_id as string | null) ?? null,
        title: s.contact_name ?? phone,
        phone,
        avatar_url: (s.contact_id && avatarOf.get(s.contact_id)) || null,
        last_message_text: s.last_message_preview,
        last_message_at: s.last_message_at,
        unread_count: s.unread_count ?? 0,
        stage: (s.stage as OppStage | null) ?? null,
        source: s.source ?? null,
        priority: s.priority ?? 0,
        department_name: s.department_name ?? null,
        owner_name: s.owner_name ?? null,
        owner_id: s.owner_agent_id ?? null,
        is_assigned: !!s.owner_agent_id,
      };
    });
    return { rows: list, matching, counts };
  });

// Full workspace payload for the 3-column pipeline detail view.
    export const getOpportunityWorkspace = createServerFn({ method: "GET" })
      .inputValidator((d: unknown) =>
        z.object({
          opportunityId: z.string().uuid(),
          // The board's filters: the «same stage» list follows the same person / department the board was filtered by.
          ownerAgentId: z.string().uuid().optional(),
          departmentId: z.string().uuid().optional(),
        }).parse(d))
      .handler(async ({ data }) => {
        const { getWorkspace, supabaseAdmin } = await import("@/platform/workspace/workspace.server");
        const { requireAnyPermission } = await import("@/platform/rbac/rbac.server");
        const { canAccessOpportunityRow } = await import("@/platform/rbac/data-scope.server");
        const db = supabaseAdmin as any;
        const { organizationId } = await getWorkspace();
        const access = await requireAnyPermission(["crm.opportunities.view", "opportunities.view", "opportunities.view_department", "opportunities.view_own"]);

        const { data: opp } = await db
          .from("opp_opportunities")
          .select("*")
          .eq("id", data.opportunityId)
          .eq("organization_id", organizationId)
          .is("deleted_at", null)
          .maybeSingle();
        if (!opp) return null;
        if (!canAccessOpportunityRow(access, { owner_agent_id: opp.owner_agent_id, department_id: opp.department_id })) return null;

        const [{ data: contact }, { data: owner }, { data: dept }, { data: stage }, { data: link }] = await Promise.all([
          db.from("crm_contacts").select("*").eq("id", opp.contact_id).maybeSingle(),
          opp.owner_agent_id
            ? db.from("profiles").select("id, full_name, avatar_url, phone").eq("id", opp.owner_agent_id).maybeSingle()
            : Promise.resolve({ data: null }),
          opp.department_id
            ? db.from("org_departments").select("id, name").eq("id", opp.department_id).maybeSingle()
            : Promise.resolve({ data: null }),
          opp.stage_id
            ? db.from("crm_pipeline_stages").select("id, name, color, probability").eq("id", opp.stage_id).maybeSingle()
            : Promise.resolve({ data: null }),
          db
            .from("crm_opportunity_sessions")
            .select("session_ref, channel")
            .eq("organization_id", organizationId)
            .eq("opportunity_id", opp.id)
            .maybeSingle(),
        ]);

        // Session avatar / push_name
        let sessionAvatar: string | null = null;
        let sessionPushName: string | null = null;
        if ((link as any)?.session_ref) {
          const { data: sess } = await db
            .from("msg_sessions")
            .select("profile_pic_url, push_name")
            .eq("id", (link as any).session_ref)
            .maybeSingle();
          sessionAvatar = (sess as any)?.profile_pic_url ?? null;
          sessionPushName = (sess as any)?.push_name ?? null;
        }


        const { data: cp } = await db
          .from("crm_contact_points")
          .select("identifier, channel_type, is_primary")
          .eq("contact_id", opp.contact_id)
          .eq("organization_id", organizationId);
        const phone =
          (cp ?? []).find((x: any) => x.channel_type === "whatsapp" && x.is_primary)?.identifier ??
          (cp ?? [])[0]?.identifier ??
          null;

        // Siblings: other opps in same stage
        const siblings: any[] = [];
        if (opp.stage_id) {
          let sibQuery = db
            .from("opp_opportunities")
            .select("id, contact_id, owner_agent_id, opened_at, source, value")
            .eq("organization_id", organizationId)
            .eq("stage_id", opp.stage_id)
            .is("deleted_at", null);
          if (data.ownerAgentId) sibQuery = sibQuery.eq("owner_agent_id", data.ownerAgentId);
          if (data.departmentId) sibQuery = sibQuery.eq("department_id", data.departmentId);
          const { data: sibs } = await sibQuery.order("opened_at", { ascending: false }).limit(100);
          // The open ticket stays in the list (highlighted), so the list keeps its order while moving through it.
          const sibList: any[] = [...(sibs ?? [])];
          if (!sibList.some((x: any) => x.id === opp.id)) sibList.unshift({ id: opp.id, contact_id: opp.contact_id, owner_agent_id: opp.owner_agent_id, opened_at: opp.opened_at, source: opp.source, value: opp.value, department_id: opp.department_id });
          const visibleSibs = sibList.filter((sib: any) => sib.id === opp.id || canAccessOpportunityRow(access, sib));
          const cids = Array.from(new Set(visibleSibs.map((s: any) => s.contact_id)));
          const oids = Array.from(new Set(visibleSibs.map((s: any) => s.owner_agent_id).filter(Boolean)));
          // The customer's picture: the stored copy (short-lived link) first, else the link WhatsApp gave.
          const siblingAvatar = new Map<string, string>();
          try {
            if (cids.length) {
              const { data: av } = await db.from("crm_contacts").select("id, avatar_url, avatar_path").in("id", cids);
              const { signedAvatars } = await import("@/modules/messaging/avatar.server");
              const signed = await signedAvatars((av ?? []).map((c: any) => c.avatar_path));
              for (const c of av ?? []) {
                const link = (c.avatar_path && signed.get(c.avatar_path)) || c.avatar_url;
                if (link) siblingAvatar.set(c.id, link);
              }
            }
          } catch {
            /* the pictures SQL is not installed yet */
          }
          const [{ data: cs }, { data: ps }, { data: chatLinks }] = await Promise.all([
            cids.length
              ? db.from("crm_contacts").select("id, display_name, full_name").in("id", cids)
              : Promise.resolve({ data: [] }),
            oids.length
              ? db.from("profiles").select("id, full_name").in("id", oids)
              : Promise.resolve({ data: [] }),
            db.from("crm_opportunity_sessions").select("opportunity_id, session_ref").eq("organization_id", organizationId).in("opportunity_id", visibleSibs.map((x: any) => x.id)),
          ]);
          const cm = new Map((cs ?? []).map((x: any) => [x.id, x]));
          const pm = new Map((ps ?? []).map((x: any) => [x.id, x.full_name]));
          // The chat behind each card's options menu. A ticket with several chats: the one with the latest message.
          const refs = ((chatLinks ?? []) as any[]).filter((l) => l.session_ref);
          const { data: chats } = refs.length
            ? await db.from("msg_sessions").select("id, last_message_at").eq("organization_id", organizationId).in("id", refs.map((l) => l.session_ref))
            : { data: [] };
          const lastAt = new Map<string, string>((chats ?? []).map((x: any) => [x.id, x.last_message_at ?? ""]));
          const chatOf = new Map<string, string>();
          for (const l of refs) {
            const have = chatOf.get(l.opportunity_id);
            if (lastAt.has(l.session_ref) && (!have || lastAt.get(l.session_ref)! > lastAt.get(have)!)) chatOf.set(l.opportunity_id, l.session_ref);
          }
          for (const s of visibleSibs) {
            const c: any = cm.get(s.contact_id);
            siblings.push({
              id: s.id,
              session_id: chatOf.get(s.id) ?? null,
              contact_name: c?.display_name ?? c?.full_name ?? "—",
              contact_avatar: siblingAvatar.get(s.contact_id) ?? null,
              owner_name: s.owner_agent_id ? pm.get(s.owner_agent_id) ?? null : null,
              opened_at: s.opened_at,
              source: s.source,
              value: s.value,
            });
          }
        }

        if (contact && !(contact as any).avatar_path) {
          try {
            const { requestMissingAvatars } = await import("@/modules/messaging/avatar.server");
            requestMissingAvatars(organizationId, [(contact as any).id]);
          } catch { /* pictures are optional */ }
        }
        const custom = ((contact as any)?.custom_fields ?? {}) as Record<string, unknown>;
        return {
          opportunity: {
            id: opp.id,
            lead_id: opp.lead_id,
            stage_id: opp.stage_id,
            stage_name: (stage as any)?.name ?? null,
            stage_color: (stage as any)?.color ?? null,
            probability: opp.probability ?? (stage as any)?.probability ?? null,
            source: opp.source ?? null,
            ads: asAds((opp.custom_fields as any)?.ads),
            value: opp.value ?? null,
            currency: opp.currency ?? "USD",
            priority: opp.priority ?? 0,
            opened_at: opp.opened_at,
            title: opp.title ?? null,
          },
          contact: contact
            ? {
              id: (contact as any).id,
              name: (contact as any).display_name ?? (contact as any).full_name ?? sessionPushName ?? null,
              push_name: sessionPushName,
              avatar_url: (contact as any).avatar_url ?? sessionAvatar,
              phone,
              email: (custom.email as string | undefined) ?? null,
              country: (contact as any).country ?? null,
              city: (contact as any).city ?? null,
              notes: (contact as any).notes ?? null,
            }
            : null,
          owner: opp.owner_agent_id
            ? {
              id: opp.owner_agent_id,
              name: (owner as any)?.full_name ?? null,
              avatar_url: (owner as any)?.avatar_url ?? null,
              phone: (owner as any)?.phone ?? null,
            }
            : null,
          department: dept ? { id: (dept as any).id, name: (dept as any).name } : null,
          channel: (link as any)?.channel ?? null,
          session_id: (link as any)?.session_ref ?? null,
          siblings,
        };
      });


    /* ------------------------ Trash (Soft Delete) ------------------------ */

    const DELETE_PERMS = ["crm.opportunities.delete", "opportunities.delete", "opportunities.manage"];

    export const softDeleteOpportunity = createServerFn({ method: "POST" })
      .inputValidator((d: unknown) => z.object({ opportunityId: z.string().uuid() }).parse(d))
      .handler(async ({ data }) => {
        const { getWorkspace, supabaseAdmin } = await import("@/platform/workspace/workspace.server");
        const { requireAnyPermission } = await import("@/platform/rbac/rbac.server");
        const { canAccessOpportunityRow } = await import("@/platform/rbac/data-scope.server");
        const db = supabaseAdmin as any;
        const { organizationId, userId } = await getWorkspace();
        const access = await requireAnyPermission(DELETE_PERMS);
        const { data: current } = await db
          .from("opp_opportunities")
          .select("owner_agent_id, department_id")
          .eq("id", data.opportunityId)
          .eq("organization_id", organizationId)
          .maybeSingle();
        if (!current || !canAccessOpportunityRow(access, current)) throw new Error("لا تملك صلاحية حذف هذه الفرصة");
        const { error } = await db
          .from("opp_opportunities")
          .update({ deleted_at: new Date().toISOString(), deleted_by: userId })
          .eq("id", data.opportunityId)
          .eq("organization_id", organizationId);
        if (error) throw new Error(error.message);
        return { ok: true };
      });

    /** Moves several tickets (and with them their chats) to the trash at once. Each one is checked like a single delete; the ones the user may not delete are skipped. */
    export const softDeleteOpportunities = createServerFn({ method: "POST" })
      .inputValidator((d: unknown) => z.object({ opportunityIds: z.array(z.string().uuid()).min(1).max(100) }).parse(d))
      .handler(async ({ data }) => {
        const { getWorkspace, supabaseAdmin } = await import("@/platform/workspace/workspace.server");
        const { requireAnyPermission } = await import("@/platform/rbac/rbac.server");
        const { canAccessOpportunityRow } = await import("@/platform/rbac/data-scope.server");
        const db = supabaseAdmin as any;
        const { organizationId, userId } = await getWorkspace();
        const access = await requireAnyPermission(DELETE_PERMS);
        const ids = [...new Set(data.opportunityIds)];
        const { data: rows, error: readError } = await db
          .from("opp_opportunities")
          .select("id, owner_agent_id, department_id")
          .in("id", ids)
          .eq("organization_id", organizationId)
          .is("deleted_at", null);
        if (readError) throw new Error(readError.message);
        const allowed = ((rows ?? []) as any[]).filter((row) => canAccessOpportunityRow(access, row)).map((row) => row.id as string);
        if (allowed.length) {
          const { error } = await db
            .from("opp_opportunities")
            .update({ deleted_at: new Date().toISOString(), deleted_by: userId })
            .in("id", allowed)
            .eq("organization_id", organizationId);
          if (error) throw new Error(error.message);
        }
        return { deleted: allowed.length, skipped: ids.length - allowed.length };
      });

    export const restoreOpportunity = createServerFn({ method: "POST" })
      .inputValidator((d: unknown) => z.object({ opportunityId: z.string().uuid() }).parse(d))
      .handler(async ({ data }) => {
        const { getWorkspace, supabaseAdmin } = await import("@/platform/workspace/workspace.server");
        const { requireAnyPermission } = await import("@/platform/rbac/rbac.server");
        const db = supabaseAdmin as any;
        const { organizationId } = await getWorkspace();
        await requireAnyPermission(DELETE_PERMS);
        const { error } = await db
          .from("opp_opportunities")
          .update({ deleted_at: null, deleted_by: null })
          .eq("id", data.opportunityId)
          .eq("organization_id", organizationId);
        if (error) throw new Error(error.message);
        return { ok: true };
      });

    export const purgeOpportunity = createServerFn({ method: "POST" })
      .inputValidator((d: unknown) => z.object({ opportunityId: z.string().uuid() }).parse(d))
      .handler(async ({ data }) => {
        const { getWorkspace, supabaseAdmin } = await import("@/platform/workspace/workspace.server");
        const { requireAnyPermission } = await import("@/platform/rbac/rbac.server");
        const db = supabaseAdmin as any;
        const { organizationId } = await getWorkspace();
        await requireAnyPermission(DELETE_PERMS);

        const { data: current } = await db
          .from("opp_opportunities")
          .select("id, deleted_at")
          .eq("id", data.opportunityId)
          .eq("organization_id", organizationId)
          .maybeSingle();
        if (!current) throw new Error("الفرصة غير موجودة");
        if (!current.deleted_at) throw new Error("يمكن الحذف النهائي فقط للتذاكر الموجودة في الأرشيف");

        // حذف السجلات المرتبطة أولاً
        await db.from("opp_notes").delete().eq("opportunity_id", data.opportunityId);
        await db.from("opp_tags_map").delete().eq("opportunity_id", data.opportunityId);
        await db.from("crm_opportunity_sessions").delete().eq("opportunity_id", data.opportunityId);
        await db
          .from("crm_files")
          .delete()
          .eq("organization_id", organizationId)
          .eq("entity_type", "opportunity")
          .eq("entity_id", data.opportunityId);
        await db
          .from("crm_timeline")
          .delete()
          .eq("organization_id", organizationId)
          .eq("entity_type", "opportunity")
          .eq("entity_id", data.opportunityId);
        await db
          .from("crm_activities")
          .delete()
          .eq("organization_id", organizationId)
          .eq("entity_type", "opportunity")
          .eq("entity_id", data.opportunityId);

        const { error } = await db
          .from("opp_opportunities")
          .delete()
          .eq("id", data.opportunityId)
          .eq("organization_id", organizationId);
        if (error) throw new Error(error.message);
        return { ok: true };
      });

    export const listTrashedOpportunities = createServerFn({ method: "GET" })
      .handler(async () => {
        const { getWorkspace, supabaseAdmin } = await import("@/platform/workspace/workspace.server");
        const { requireAnyPermission } = await import("@/platform/rbac/rbac.server");
        const db = supabaseAdmin as any;
        const { organizationId } = await getWorkspace();
        await requireAnyPermission(DELETE_PERMS);
        const { data: opps } = await db
          .from("opp_opportunities")
          .select("id, contact_id, source, value, currency, deleted_at, deleted_by, stage_id, owner_agent_id")
          .eq("organization_id", organizationId)
          .not("deleted_at", "is", null)
          .order("deleted_at", { ascending: false })
          .limit(200);
        const contactIds = Array.from(new Set((opps ?? []).map((o: any) => o.contact_id)));
        const userIds = Array.from(new Set((opps ?? []).map((o: any) => o.deleted_by).filter(Boolean)));
        const [{ data: cs }, { data: ps }] = await Promise.all([
          contactIds.length
            ? db.from("crm_contacts").select("id, display_name, full_name, avatar_url").in("id", contactIds)
            : Promise.resolve({ data: [] }),
          userIds.length
            ? db.from("profiles").select("id, full_name").in("id", userIds)
            : Promise.resolve({ data: [] }),
        ]);
        const cm = new Map((cs ?? []).map((c: any) => [c.id, c]));
        const pm = new Map((ps ?? []).map((p: any) => [p.id, p.full_name]));
        return (opps ?? []).map((o: any) => {
          const c: any = cm.get(o.contact_id);
          return {
            id: o.id,
            contact_name: c?.display_name ?? c?.full_name ?? "—",
            contact_avatar: c?.avatar_url ?? null,
            source: o.source,
            value: o.value,
            currency: o.currency,
            deleted_at: o.deleted_at,
            deleted_by_name: o.deleted_by ? pm.get(o.deleted_by) ?? null : null,
          };
        });
      });

/**
 * The note the caller may change or remove: its author, or whoever manages opportunities, on a ticket they
 * can reach in their own organization. `action` words the refusal ("تعديل" / "حذف").
 */
async function noteTheCallerMayChange(noteId: string, action: "تعديل" | "حذف") {
  const { getWorkspace, supabaseAdmin } = await import("@/platform/workspace/workspace.server");
  const { requireAnyPermission } = await import("@/platform/rbac/rbac.server");
  const { canAccessOpportunityRow } = await import("@/platform/rbac/data-scope.server");
  const db = supabaseAdmin as any;
  const { organizationId, userId } = await getWorkspace();
  const access = await requireAnyPermission(["crm.opportunities.update", "crm.activities.create", "opportunities.manage", "org.manage"]);
  const { data: note } = await db.from("opp_notes").select("id, author_id, opportunity_id").eq("id", noteId).eq("organization_id", organizationId).maybeSingle();
  if (!note) throw new Error("الملاحظة غير موجودة");
  const { data: opp } = await db.from("opp_opportunities").select("owner_agent_id, department_id").eq("id", note.opportunity_id).eq("organization_id", organizationId).is("deleted_at", null).maybeSingle();
  if (!opp || !canAccessOpportunityRow(access, opp)) throw new Error(`لا تملك صلاحية ${action} هذه الملاحظة`);
  if (note.author_id !== userId && !noteManager(access)) throw new Error(`يمكن لكاتب الملاحظة أو المشرف فقط ${action === "حذف" ? "حذفها" : "تعديلها"}`);
  return { db, organizationId, note: note as { id: string; opportunity_id: string } };
}

/** Changes the text of a note. Its author may; so may whoever manages opportunities. */
export const updateOppNote = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ noteId: z.string().uuid(), body: z.string().trim().min(1, "اكتب نص الملاحظة").max(4000) }).parse(d))
  .handler(async ({ data }) => {
    const { db, organizationId, note } = await noteTheCallerMayChange(data.noteId, "تعديل");
    const { error } = await db.from("opp_notes").update({ body: data.body }).eq("id", note.id).eq("organization_id", organizationId);
    if (error) throw new Error(error.message);
    return { ok: true, opportunityId: note.opportunity_id as string };
  });

/** Removes a note for good. Same rule as editing: its author or a manager. */
export const deleteOppNote = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ noteId: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const { db, organizationId, note } = await noteTheCallerMayChange(data.noteId, "حذف");
    const { error } = await db.from("opp_notes").delete().eq("id", note.id).eq("organization_id", organizationId);
    if (error) throw new Error(error.message);
    return { ok: true, opportunityId: note.opportunity_id as string };
  });

/**
 * The first message of a ticket that has no chat yet (a number added by hand): it is sent from the owner's WhatsApp number, which also
 * creates the chat. The ticket moves to the second stage only if the message really went out.
 */
export const sendFirstTicketMessage = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ opportunityId: z.string().uuid(), text: z.string().trim().min(1).max(4000) }).parse(d))
  .handler(async ({ data }) => {
    const { getWorkspace, supabaseAdmin } = await import("@/platform/workspace/workspace.server");
    const { requireAnyPermission } = await import("@/platform/rbac/rbac.server");
    const { canAccessOpportunityRow } = await import("@/platform/rbac/data-scope.server");
    const { sendWelcomeMessage } = await import("@/modules/messaging/welcome-send.server");
    const db = supabaseAdmin as any;
    const { userId, organizationId } = await getWorkspace();
    const access = await requireAnyPermission(["messaging.send"]);
    const { data: opp } = await db
      .from("opp_opportunities")
      .select("id, organization_id, owner_agent_id, department_id, contact_id, pipeline_id, stage_id")
      .eq("id", data.opportunityId)
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (!opp || !canAccessOpportunityRow(access, opp)) throw new Error("لا تملك صلاحية الإرسال لهذه التذكرة");
    if (!opp.contact_id) throw new Error("التذكرة بلا جهة اتصال");
    const ownerId = opp.owner_agent_id ?? userId;

    // The owner's connected number (or the default number of their department membership).
    let accountId: string | null = null;
    const { data: own } = await db.from("msg_channel_accounts").select("id").eq("organization_id", organizationId).eq("owner_user_id", ownerId).eq("status", "connected").limit(1).maybeSingle();
    accountId = own?.id ?? null;
    if (!accountId) {
      const { data: member } = await db.from("org_department_members").select("default_channel_account_id").eq("organization_id", organizationId).eq("user_id", ownerId).eq("is_active", true).not("default_channel_account_id", "is", null).limit(1).maybeSingle();
      if (member?.default_channel_account_id) {
        const { data: acc } = await db.from("msg_channel_accounts").select("id").eq("id", member.default_channel_account_id).eq("organization_id", organizationId).eq("status", "connected").maybeSingle();
        accountId = acc?.id ?? null;
      }
    }
    if (!accountId) throw new Error("لا يوجد رقم واتساب متصل لمالك هذه التذكرة. أسند التذكرة لمندوب لديه رقم متصل.");

    const r = await sendWelcomeMessage({ organizationId, opportunityId: opp.id, contactId: opp.contact_id, sendingAccountId: accountId, renderedText: data.text, sentByUserId: userId });
    if (!r.sent) {
      const why = r.reason === "no_phone" ? "لا يوجد رقم واتساب لهذا العميل" : r.reason === "account_unavailable" ? "رقم الإرسال غير متاح" : r.reason ?? "تعذّر الإرسال";
      throw new Error(`لم تُرسل الرسالة: ${why}`);
    }

    // Sent: now (and only now) the ticket moves from the first stage to the second.
    if (opp.pipeline_id && opp.stage_id) {
      const { data: stages } = await db.from("crm_pipeline_stages").select("id, ord").eq("pipeline_id", opp.pipeline_id).order("ord", { ascending: true });
      const list = (stages ?? []) as { id: string }[];
      if (list.length > 1 && list[0]!.id === opp.stage_id) {
        await db.from("opp_opportunities").update({ stage_id: list[1]!.id, stage: "contacted", first_response_at: new Date().toISOString() }).eq("id", opp.id).eq("organization_id", organizationId);
      }
    }
    return { sessionId: r.sessionId ?? null };
  });

/** Finds other tickets to merge into the open one: by the customer's name, the ticket title or a phone number. */
export const searchTicketsForMerge = createServerFn({ method: "GET" })
  .inputValidator((d: unknown) => z.object({ q: z.string().trim().min(2).max(80), excludeId: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const { getWorkspace, supabaseAdmin } = await import("@/platform/workspace/workspace.server");
    const { requireAnyPermission } = await import("@/platform/rbac/rbac.server");
    const { canAccessOpportunityRow } = await import("@/platform/rbac/data-scope.server");
    const db = supabaseAdmin as any;
    const { organizationId } = await getWorkspace();
    const access = await requireAnyPermission(["crm.opportunities.delete", "opportunities.delete", "opportunities.manage"]);
    const q = data.q.replace(/[,()%*\\]/g, " ").trim();
    const digits = q.replace(/\D/g, "");
    const [byName, byPhone] = await Promise.all([
      db.from("crm_contacts").select("id").eq("organization_id", organizationId).or(`display_name.ilike.%${q}%,full_name.ilike.%${q}%`).limit(50),
      digits.length >= 4
        ? db.from("crm_contact_points").select("contact_id").eq("organization_id", organizationId).ilike("identifier", `%${digits}%`).limit(50)
        : Promise.resolve({ data: [] }),
    ]);
    const contactIds = [...new Set([...(byName.data ?? []).map((c: any) => c.id), ...(byPhone.data ?? []).map((c: any) => c.contact_id)])] as string[];
    let query = db
      .from("opp_opportunities")
      .select("id, contact_id, title, source, opened_at, owner_agent_id, department_id")
      .eq("organization_id", organizationId)
      .is("deleted_at", null)
      .neq("id", data.excludeId)
      .order("opened_at", { ascending: false })
      .limit(20);
    query = contactIds.length ? query.or(`contact_id.in.(${contactIds.join(",")}),title.ilike.%${q}%`) : query.ilike("title", `%${q}%`);
    const { data: opps, error } = await query;
    if (error) throw new Error(error.message);
    const visible = (opps ?? []).filter((o: any) => canAccessOpportunityRow(access, o));
    const ids = [...new Set(visible.map((o: any) => o.contact_id).filter(Boolean))] as string[];
    const { data: cs } = ids.length ? await db.from("crm_contacts").select("id, display_name, full_name").in("id", ids) : { data: [] };
    const names = new Map((cs ?? []).map((c: any) => [c.id, c.display_name || c.full_name]));
    return visible.map((o: any) => ({
      id: o.id as string,
      name: (names.get(o.contact_id) as string | undefined) || o.title || "بدون اسم",
      source: (o.source as string | null) ?? null,
      opened_at: o.opened_at as string | null,
    }));
  });

/** Merges one ticket into another: the chats, the numbers and everything attached move to `keepId`, and `dropId` is archived. */
export const mergeTickets = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ keepId: z.string().uuid(), dropId: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const { getWorkspace, supabaseAdmin } = await import("@/platform/workspace/workspace.server");
    const { requireAnyPermission } = await import("@/platform/rbac/rbac.server");
    const { canAccessOpportunityRow } = await import("@/platform/rbac/data-scope.server");
    const db = supabaseAdmin as any;
    const { organizationId, userId } = await getWorkspace();
    const access = await requireAnyPermission(["crm.opportunities.delete", "opportunities.delete", "opportunities.manage"]);
    if (data.keepId === data.dropId) throw new Error("لا يمكن دمج التذكرة مع نفسها");
    const { data: rows, error: readError } = await db
      .from("opp_opportunities")
      .select("id, owner_agent_id, department_id, custom_fields")
      .eq("organization_id", organizationId)
      .in("id", [data.keepId, data.dropId]);
    if (readError) throw new Error(readError.message);
    if ((rows ?? []).length !== 2 || !(rows ?? []).every((o: any) => canAccessOpportunityRow(access, o))) throw new Error("لا تملك صلاحية دمج هاتين التذكرتين");
    const { data: result, error } = await db.rpc("crm_merge_tickets", { p_org: organizationId, p_keep: data.keepId, p_drop: data.dropId, p_actor: userId });
    if (error) throw new Error(error.message?.includes("crm_merge_tickets") ? "ملف SQL الدمج ما انشغّل بعد" : error.message);
    // Which ads the customer came from stays known on the ticket that remains.
    const { addTicketAds } = await import("./ticket-ads.server");
    await addTicketAds(db, organizationId, data.keepId, asAds((rows ?? []).find((o: any) => o.id === data.dropId)?.custom_fields?.ads));
    return result as { sessions_moved: number; numbers_moved: number };
  });
