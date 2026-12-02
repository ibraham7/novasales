import { createServerFn } from "@tanstack/react-start";
import { addDays, dayStartUtc, localParts } from "@/modules/calendar/time";

/**
 * «اليوم»: the home page of a sales rep. Only the signed-in person's own work: tickets they own, messages waiting for them,
 * today's meetings, tasks due, and tickets that have gone quiet. Built from tables the system already has; the calendar and
 * task parts quietly come back empty where those tables or the calendar are not set up.
 */
const chunks = <T,>(items: T[], size: number) => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
const DAY = 86_400_000;

export type HomeToday = {
  name: string | null;
  timezone: string;
  calendarOn: boolean;
  counts: { openTickets: number; unreadTickets: number; unreadMessages: number; meetingsToday: number; newThisWeek: number; tasksDue: number };
  unread: { oppId: string; name: string; preview: string | null; at: string | null; count: number }[];
  stale: { oppId: string; name: string; updatedAt: string }[];
  meetings: { id: string; startsAt: string; endsAt: string; title: string | null; typeName: string | null; contactName: string | null; status: string; oppId: string | null }[];
  tasks: { id: string; title: string; dueAt: string | null; overdue: boolean }[];
};

export const getMyToday = createServerFn({ method: "GET" }).handler(async (): Promise<HomeToday> => {
  const { getWorkspace, supabaseAdmin } = await import("@/platform/workspace/workspace.server");
  const { userId, organizationId } = await getWorkspace();
  const db = supabaseAdmin as any;
  const now = new Date();
  const weekAgo = new Date(now.getTime() - 7 * DAY).toISOString();
  const staleBefore = new Date(now.getTime() - 3 * DAY).toISOString();

  const [profile, oppsRes, newWeek, cal] = await Promise.all([
    db.from("profiles").select("full_name").eq("id", userId).maybeSingle(),
    db
      .from("opp_opportunities")
      .select("id,contact_id,opened_at,updated_at")
      .eq("organization_id", organizationId)
      .eq("owner_agent_id", userId)
      .is("deleted_at", null)
      .is("outcome", null)
      .order("updated_at", { ascending: false })
      .limit(300),
    db.from("opp_opportunities").select("id", { count: "exact", head: true }).eq("organization_id", organizationId).eq("owner_agent_id", userId).is("deleted_at", null).gte("opened_at", weekAgo),
    db.from("cal_settings").select("cal_enabled,timezone").eq("organization_id", organizationId).maybeSingle(),
  ]);
  if (oppsRes.error) throw new Error(oppsRes.error.message);
  const opps = (oppsRes.data ?? []) as { id: string; contact_id: string | null; opened_at: string; updated_at: string }[];

  // Names of the customers on these tickets.
  const contactIds = [...new Set(opps.map((o) => o.contact_id).filter((x): x is string => !!x))];
  const names = new Map<string, string>();
  for (const part of chunks(contactIds, 100)) {
    const { data } = await db.from("crm_contacts").select("id,display_name,full_name").eq("organization_id", organizationId).in("id", part);
    for (const c of data ?? []) names.set(c.id, c.display_name || c.full_name || "");
  }
  const phones = new Map<string, string>();
  for (const part of chunks(contactIds, 100)) {
    const { data } = await db.from("crm_contact_points").select("contact_id,identifier,is_primary").eq("organization_id", organizationId).eq("channel_type", "whatsapp").in("contact_id", part);
    for (const p of data ?? []) if (!phones.has(p.contact_id) || p.is_primary) phones.set(p.contact_id, p.identifier);
  }
  const nameOf = (o: { contact_id: string | null }) => (o.contact_id && (names.get(o.contact_id) || phones.get(o.contact_id))) || "عميل بلا اسم";

  // Messages waiting: the chats linked to my tickets that have unread messages.
  const oppIds = opps.map((o) => o.id);
  const sessionToOpp = new Map<string, string>();
  for (const part of chunks(oppIds, 100)) {
    const { data } = await db.from("crm_opportunity_sessions").select("opportunity_id,session_ref").eq("organization_id", organizationId).in("opportunity_id", part);
    for (const link of data ?? []) sessionToOpp.set(link.session_ref, link.opportunity_id);
  }
  const unreadByOpp = new Map<string, { count: number; preview: string | null; at: string | null }>();
  for (const part of chunks([...sessionToOpp.keys()], 100)) {
    const { data } = await db.from("msg_sessions").select("id,unread_count,last_message_at,last_message_preview").eq("organization_id", organizationId).gt("unread_count", 0).in("id", part);
    for (const s of data ?? []) {
      const oppId = sessionToOpp.get(s.id)!;
      const had = unreadByOpp.get(oppId);
      const newer = !had?.at || (s.last_message_at && s.last_message_at > had.at);
      unreadByOpp.set(oppId, { count: (had?.count ?? 0) + (s.unread_count ?? 0), preview: newer ? s.last_message_preview ?? null : had!.preview, at: newer ? s.last_message_at ?? null : had!.at });
    }
  }
  const oppById = new Map(opps.map((o) => [o.id, o]));
  const unread = [...unreadByOpp.entries()]
    .map(([oppId, u]) => ({ oppId, name: nameOf(oppById.get(oppId)!), preview: u.preview, at: u.at, count: u.count }))
    .sort((a, b) => String(b.at ?? "").localeCompare(String(a.at ?? "")));

  const stale = opps
    .filter((o) => o.updated_at < staleBefore)
    .sort((a, b) => a.updated_at.localeCompare(b.updated_at))
    .slice(0, 8)
    .map((o) => ({ oppId: o.id, name: nameOf(o), updatedAt: o.updated_at }));

  // Today's meetings, in the organization's zone.
  const timezone: string = cal.data?.timezone || "Europe/Istanbul";
  const calendarOn = cal.data?.cal_enabled === true;
  const date = localParts(now.getTime(), timezone).date;
  const dayStart = dayStartUtc(date, timezone);
  const dayEnd = dayStartUtc(addDays(date, 1), timezone);
  let meetings: HomeToday["meetings"] = [];
  if (calendarOn) {
    try {
      const { data: rows } = await db
        .from("cal_meetings")
        .select("id,starts_at,ends_at,status,title,contact_id,opportunity_id,meeting_type_id")
        .eq("organization_id", organizationId)
        .eq("owner_user_id", userId)
        .in("status", ["booked", "confirmed", "in_progress"])
        .gte("starts_at", new Date(dayStart).toISOString())
        .lt("starts_at", new Date(dayEnd).toISOString())
        .order("starts_at");
      const list = (rows ?? []) as any[];
      const typeIds = [...new Set(list.map((m) => m.meeting_type_id).filter(Boolean))];
      const typeNames = new Map<string, string>();
      if (typeIds.length) {
        const { data: types } = await db.from("cal_meeting_types").select("id,name").eq("organization_id", organizationId).in("id", typeIds);
        for (const t of types ?? []) typeNames.set(t.id, t.name);
      }
      const extra = list.map((m) => m.contact_id).filter((id: string | null): id is string => !!id && !names.has(id));
      if (extra.length) {
        const { data } = await db.from("crm_contacts").select("id,display_name,full_name").eq("organization_id", organizationId).in("id", [...new Set(extra)]);
        for (const c of data ?? []) names.set(c.id, c.display_name || c.full_name || "");
      }
      meetings = list.map((m) => ({
        id: m.id,
        startsAt: m.starts_at,
        endsAt: m.ends_at,
        title: m.title ?? null,
        typeName: (m.meeting_type_id && typeNames.get(m.meeting_type_id)) || null,
        contactName: (m.contact_id && names.get(m.contact_id)) || null,
        status: m.status,
        oppId: m.opportunity_id ?? null,
      }));
    } catch {
      meetings = [];
    }
  }

  // Tasks that are due today or overdue.
  let tasks: HomeToday["tasks"] = [];
  try {
    const { data: rows } = await db
      .from("crm_tasks")
      .select("id,title,due_at,status")
      .eq("organization_id", organizationId)
      .eq("assignee_user_id", userId)
      .eq("status", "open")
      .not("due_at", "is", null)
      .lt("due_at", new Date(dayEnd).toISOString())
      .order("due_at", { ascending: true })
      .limit(15);
    tasks = ((rows ?? []) as any[]).map((t) => ({ id: t.id, title: t.title, dueAt: t.due_at, overdue: new Date(t.due_at).getTime() < now.getTime() }));
  } catch {
    tasks = [];
  }

  return {
    name: profile.data?.full_name ?? null,
    timezone,
    calendarOn,
    counts: {
      openTickets: opps.length,
      unreadTickets: unread.length,
      unreadMessages: unread.reduce((sum, u) => sum + u.count, 0),
      meetingsToday: meetings.length,
      newThisWeek: newWeek.count ?? 0,
      tasksDue: tasks.length,
    },
    unread: unread.slice(0, 10),
    stale,
    meetings,
    tasks,
  };
});
