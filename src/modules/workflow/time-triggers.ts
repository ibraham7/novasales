/**
 * Time-based triggers: «the ticket stayed in a stage for X», «the customer has not answered our last message for X»,
 * «nothing has happened on the ticket for X», «a task is overdue». The database does not announce these, so a scan
 * looks for them. Each finding starts the workflow that asked for it, ONCE: the run's trigger id is made from the
 * finding itself (the ticket and the moment it entered the stage, or the message it did not answer…), and the engine
 * never starts two runs of one workflow for the same trigger id. Finding is pure (rows in, candidates out); only
 * `scanTimeTriggers` reads the database, and starting a run is passed in.
 */
import { createHash } from "node:crypto";
import { isTimeEvent, type TimeEvent } from "./trigger-config.ts";

const MIN = 60_000;
const DAY = 86_400_000;
export type Candidate = { key: string; payload: Record<string, unknown> };

/**
 * A rule reacts to what BECAME due recently, never to the backlog: a ticket that has been silent for three weeks is not
 * «newly stale» the day the rule is switched on. A finding is only taken while it is at most this long past its due time
 * (long enough for a stopped server or a scan that missed a round, short enough that switching a rule on never floods old tickets).
 */
export const FRESH_MINUTES = 12 * 60;
/** At most this many runs are started per rule per scan (the rest follow on the next scans, while still fresh). */
export const MAX_STARTS_PER_SCAN = 25;
const isFresh = (minutes: number, afterMinutes: number) => minutes >= afterMinutes && minutes - afterMinutes <= FRESH_MINUTES;

/** The same text always gives the same id (a UUID v5-shaped value), so a finding can be recognised again. */
export function eventUuid(key: string): string {
  const h = createHash("sha1").update(key).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const stageEntered = (o: any): string | null => o.stage_entered_at ?? o.updated_at ?? o.opened_at ?? null;
const open = (o: any) => !o.deleted_at && !o.outcome;
const ticketPayload = (o: any, extra: Record<string, unknown>) => ({ opportunity_id: o.id, contact_id: o.contact_id ?? null, owner_user_id: o.owner_agent_id ?? null, stage_id: o.stage_id ?? null, source: o.source ?? null, ...extra });

export function stageTimeoutCandidates(opps: any[], now: Date, afterMinutes: number, stageId?: string | null): Candidate[] {
  const out: Candidate[] = [];
  for (const o of opps) {
    if (!open(o) || (stageId && o.stage_id !== stageId)) continue;
    const entered = stageEntered(o);
    if (!entered) continue;
    const minutes = (now.getTime() - new Date(entered).getTime()) / MIN;
    if (!isFresh(minutes, afterMinutes)) continue;
    out.push({ key: `stage_timeout:${o.id}:${o.stage_id}:${entered}`, payload: ticketPayload(o, { minutes_in_stage: Math.floor(minutes) }) });
  }
  return out;
}

export type LastMessage = { id: string; session_id: string; direction: string; created_at: string; media_meta?: { caught_up?: boolean } | null };

/** The newest message of each chat. */
export function lastBySession(messages: LastMessage[]): Map<string, LastMessage> {
  const last = new Map<string, LastMessage>();
  for (const m of messages) {
    const have = last.get(m.session_id);
    if (!have || m.created_at > have.created_at) last.set(m.session_id, m);
  }
  return last;
}

/** Tickets whose chat's newest message is OURS and older than the wait: the customer has not answered. */
export function noReplyCandidates(opps: any[], links: { opportunity_id: string; session_ref: string }[], last: Map<string, LastMessage>, now: Date, afterMinutes: number, stageId?: string | null): Candidate[] {
  const out: Candidate[] = [];
  const sessionsOf = new Map<string, string[]>();
  for (const l of links) sessionsOf.set(l.opportunity_id, [...(sessionsOf.get(l.opportunity_id) ?? []), l.session_ref]);
  for (const o of opps) {
    if (!open(o) || (stageId && o.stage_id !== stageId)) continue;
    // The ticket's newest message across its chats.
    const newest = (sessionsOf.get(o.id) ?? []).map((s) => last.get(s)).filter(Boolean).sort((a, b) => b!.created_at.localeCompare(a!.created_at))[0];
    if (!newest || newest.direction !== "outbound") continue;
    // Saved late, after the number was unlinked (catch-up.ts): the silence was ours, not the customer's.
    if (newest.media_meta?.caught_up) continue;
    const minutes = (now.getTime() - new Date(newest.created_at).getTime()) / MIN;
    if (!isFresh(minutes, afterMinutes)) continue;
    out.push({ key: `no_reply:${o.id}:${newest.id}`, payload: ticketPayload(o, { minutes_without_reply: Math.floor(minutes), last_message_id: newest.id }) });
  }
  return out;
}

/** Tickets with no stage move, no update and no message for the wait. */
export function staleCandidates(opps: any[], lastMessageAt: Map<string, string | null>, now: Date, afterMinutes: number, stageId?: string | null): Candidate[] {
  const out: Candidate[] = [];
  for (const o of opps) {
    if (!open(o) || (stageId && o.stage_id !== stageId)) continue;
    const activity = [stageEntered(o), lastMessageAt.get(o.id) ?? null].filter(Boolean).sort().pop();
    if (!activity) continue;
    const minutes = (now.getTime() - new Date(activity).getTime()) / MIN;
    if (!isFresh(minutes, afterMinutes)) continue;
    out.push({ key: `stale:${o.id}:${activity}`, payload: ticketPayload(o, { days_without_activity: Math.floor(minutes / 1440) }) });
  }
  return out;
}

export function overdueTaskCandidates(tasks: any[], now: Date, graceMinutes: number): Candidate[] {
  const out: Candidate[] = [];
  for (const t of tasks) {
    if (t.status !== "open" || !t.due_at) continue;
    if (!isFresh((now.getTime() - new Date(t.due_at).getTime()) / MIN, graceMinutes)) continue;
    out.push({
      key: `task_overdue:${t.id}:${t.due_at}`,
      payload: { task_id: t.id, task_title: t.title ?? null, due_at: t.due_at, assignee_user_id: t.assignee_user_id ?? null, owner_user_id: t.assignee_user_id ?? null, entity_type: t.entity_type ?? null, ...(t.entity_type === "opportunity" && t.entity_id ? { opportunity_id: t.entity_id } : {}) },
    });
  }
  return out;
}

/** Open tickets nobody owns for the wait: once per ticket (and again only if it is later unassigned anew). */
export function unassignedCandidates(opps: any[], now: Date, afterMinutes: number): Candidate[] {
  const out: Candidate[] = [];
  for (const o of opps) {
    if (!open(o) || o.owner_agent_id) continue;
    const since = o.opened_at ?? null;
    if (!since) continue;
    const minutes = (now.getTime() - new Date(since).getTime()) / MIN;
    if (!isFresh(minutes, afterMinutes)) continue;
    out.push({ key: `unassigned:${o.id}:${since}`, payload: ticketPayload(o, { minutes_unassigned: Math.floor(minutes) }) });
  }
  return out;
}

/** The organization's local date (YYYY-MM-DD) and hour, for the morning digest. */
export function localParts(now: Date, timezone: string): { date: string; hour: number } {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const get = (t: string) => f.find((p) => p.type === t)?.value ?? "0";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")) };
}

/** One digest per agent per local day, only after the chosen hour and only for agents who have something due. */
export function digestCandidates(tasks: any[], now: Date, timezone: string, hour: number): Candidate[] {
  const local = localParts(now, timezone);
  if (local.hour < hour) return [];
  const per = new Map<string, { due: number; overdue: number }>();
  for (const t of tasks) {
    if (t.status !== "open" || !t.due_at || !t.assignee_user_id) continue;
    const entry = per.get(t.assignee_user_id) ?? { due: 0, overdue: 0 };
    if (new Date(t.due_at).getTime() < now.getTime() && localParts(new Date(t.due_at), timezone).date < local.date) entry.overdue++;
    else entry.due++;
    per.set(t.assignee_user_id, entry);
  }
  return [...per].map(([user, c]) => ({ key: `digest:${user}:${local.date}`, payload: { owner_user_id: user, tasks_due_today: c.due, tasks_overdue: c.overdue, digest_date: local.date } }));
}

/** WhatsApp accounts that are not connected, once per disconnection (the moment it changed). */
export function disconnectedCandidates(accounts: any[], now: Date, afterMinutes: number): Candidate[] {
  const out: Candidate[] = [];
  for (const a of accounts) {
    if (a.status === "connected" || !a.updated_at) continue;
    if (!isFresh((now.getTime() - new Date(a.updated_at).getTime()) / MIN, afterMinutes)) continue;
    out.push({ key: `disconnected:${a.id}:${a.updated_at}`, payload: { account_id: a.id, account_name: a.display_name ?? null, owner_user_id: a.owner_user_id ?? null, status: a.status ?? null } });
  }
  return out;
}

/** «خلال ساعة»، «خلال يومين»…: the time left, written for a customer. */
export function leadText(minutes: number): string {
  const unit = (n: number, one: string, two: string, few: string, many: string) => (n === 1 ? `خلال ${one}` : n === 2 ? `خلال ${two}` : n <= 10 ? `خلال ${n} ${few}` : `خلال ${n} ${many}`);
  if (minutes >= 1440 && minutes % 1440 === 0) return unit(minutes / 1440, "يوم", "يومين", "أيام", "يوماً");
  if (minutes >= 60 && minutes % 60 === 0) return unit(minutes / 60, "ساعة", "ساعتين", "ساعات", "ساعة");
  return unit(minutes, "دقيقة", "دقيقتين", "دقائق", "دقيقة");
}

/** «بعد نصف ساعة»، «بعد 25 دقيقة»…: the time really left, rounded to 5 minutes, written for a customer (used for a late-booked meeting). */
export function remainingText(minutes: number): string {
  if (minutes < 3) return "بعد دقائق قليلة";
  const m = Math.max(5, Math.round(minutes / 5) * 5);
  if (m === 15) return "بعد ربع ساعة";
  if (m === 30) return "بعد نصف ساعة";
  if (m <= 10) return `بعد ${m} دقائق`;
  if (m < 60) return `بعد ${m} دقيقة`;
  const h = Math.floor(m / 60), r = m % 60;
  const hours = h === 1 ? "ساعة" : h === 2 ? "ساعتين" : h <= 10 ? `${h} ساعات` : `${h} ساعة`;
  if (r === 0) return `بعد ${hours}`;
  if (r === 30) return `بعد ${hours} ونصف`;
  return `بعد ${m} دقيقة`;
}

/** What the message says when the meeting was booked after the reminder time (used by the {meeting_late_note} variable). */
export const LATE_BOOKING_NOTE = "تم حجز الموعد قبل وقت قصير من موعده،";

/**
 * Meetings that are due a reminder «X minutes before». A reminder is due from X minutes before the start; if the scan was late it
 * still goes out, but only for a short while (a quarter of X, at most 6 hours) and never after the start. A meeting booked too
 * close to its start for this reminder gets none (a «day before» reminder is not sent for a meeting booked an hour ahead).
 * The key holds the start time, so a moved meeting is reminded again for its new time. Booked and confirmed meetings only;
 * a meeting with nobody to write to is left out.
 * Late booking: with `lateBooking` a meeting booked AFTER its reminder time still gets the reminder, right away (even with a few
 * minutes left, as long as it has not started), saying how long is really left. Same key as the normal reminder, so it is never sent twice.
 */
export function meetingReminderCandidates(meetings: any[], now: Date, beforeMinutes: number, timezone: string, typeNames: Map<string, string> = new Map(), opts: { lateBooking?: boolean } = {}): Candidate[] {
  const out: Candidate[] = [];
  const late = Math.min(beforeMinutes / 4, 360);
  for (const m of meetings) {
    if (m.status !== "booked" && m.status !== "confirmed") continue;
    if (!m.contact_id && !m.opportunity_id && !m.lead_id) continue;
    const start = new Date(m.starts_at).getTime();
    const left = (start - now.getTime()) / MIN;
    if (!(left > 0) || left > beforeMinutes) continue;
    const bookedLate = !!m.created_at && new Date(m.created_at).getTime() > start - (beforeMinutes - late) * MIN;
    if (bookedLate && !opts.lateBooking) continue;
    if (!bookedLate && left < beforeMinutes - late) continue;
    const at = new Date(start);
    const day = new Intl.DateTimeFormat("ar", { timeZone: timezone, weekday: "long", day: "numeric", month: "long" }).format(at);
    const time = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
    out.push({
      key: `meeting_reminder:${m.id}:${new Date(m.starts_at).toISOString()}:${beforeMinutes}`,
      payload: {
        meeting_id: m.id, meeting_starts_at: new Date(m.starts_at).toISOString(), meeting_day: day, meeting_time: time, meeting_type: (m.meeting_type_id && typeNames.get(m.meeting_type_id)) || "", meeting_in: bookedLate ? remainingText(left) : leadText(beforeMinutes), meeting_late: bookedLate,
        reminder_before_minutes: beforeMinutes, opportunity_id: m.opportunity_id ?? null, contact_id: m.contact_id ?? null, lead_id: m.lead_id ?? null, owner_user_id: m.owner_user_id ?? null,
      },
    });
  }
  return out;
}

/* ------------------------------ reading the database ------------------------------ */

const OPP_COLUMNS = "id,contact_id,owner_agent_id,stage_id,source,outcome,deleted_at,stage_entered_at,updated_at,opened_at";
const chunks = <T>(items: T[], size: number) => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));

async function oldOpenTickets(db: any, organizationId: string, cutoff: string, stageId: string | null, limit: number, since?: string): Promise<any[]> {
  const base = (q: any) => {
    q = q.eq("organization_id", organizationId).is("deleted_at", null).is("outcome", null);
    return stageId ? q.eq("stage_id", stageId) : q;
  };
  const [entered, unknown] = await Promise.all([
    // Newest first, so the recent ones are never crowded out by an old backlog.
    (since ? base(db.from("opp_opportunities").select(OPP_COLUMNS)).gte("stage_entered_at", since) : base(db.from("opp_opportunities").select(OPP_COLUMNS))).lte("stage_entered_at", cutoff).order("stage_entered_at", { ascending: false }).limit(limit),
    // Tickets from before the stage time was recorded: judged by their last update.
    (since ? base(db.from("opp_opportunities").select(OPP_COLUMNS)).gte("updated_at", since) : base(db.from("opp_opportunities").select(OPP_COLUMNS))).is("stage_entered_at", null).lte("updated_at", cutoff).order("updated_at", { ascending: false }).limit(limit),
  ]);
  const byId = new Map<string, any>();
  for (const row of [...(entered.data ?? []), ...(unknown.data ?? [])]) byId.set(row.id, row);
  return [...byId.values()];
}

async function chatLinks(db: any, organizationId: string, opportunityIds: string[]) {
  const links: { opportunity_id: string; session_ref: string }[] = [];
  for (const part of chunks(opportunityIds, 100)) {
    const { data } = await db.from("crm_opportunity_sessions").select("opportunity_id,session_ref").eq("organization_id", organizationId).in("opportunity_id", part);
    links.push(...(data ?? []));
  }
  return links;
}

export async function findCandidates(db: any, organizationId: string, event: TimeEvent, config: Record<string, any>, now: Date, limit = 200): Promise<Candidate[]> {
  const after = Number(config.after_minutes ?? 0);
  const stageId: string | null = config.stage_id ?? null;
  const cutoff = new Date(now.getTime() - after * MIN).toISOString();
  const since = new Date(now.getTime() - (after + FRESH_MINUTES) * MIN).toISOString();

  if (event === "time.stage_timeout") return stageTimeoutCandidates(await oldOpenTickets(db, organizationId, cutoff, stageId, limit, since), now, after, stageId);

  if (event === "time.meeting_reminder") {
    const { data } = await db.from("cal_meetings").select("id,status,starts_at,created_at,contact_id,lead_id,opportunity_id,owner_user_id,meeting_type_id").eq("organization_id", organizationId).in("status", ["booked", "confirmed"])
      .gte("starts_at", now.toISOString()).lte("starts_at", new Date(now.getTime() + after * MIN).toISOString()).order("starts_at").limit(limit);
    const meetings = data ?? [];
    if (!meetings.length) return [];
    const [{ data: cal }, { data: types }] = await Promise.all([
      db.from("cal_settings").select("timezone").eq("organization_id", organizationId).maybeSingle(),
      db.from("cal_meeting_types").select("id,name").eq("organization_id", organizationId),
    ]);
    return meetingReminderCandidates(meetings, now, after, cal?.timezone ?? "Europe/Istanbul", new Map((types ?? []).map((t: any) => [t.id as string, t.name as string])), { lateBooking: config.late_booking === "send_now" });
  }

  if (event === "time.task_overdue") {
    const { data } = await db.from("crm_tasks").select("id,title,status,due_at,assignee_user_id,entity_type,entity_id").eq("organization_id", organizationId).eq("status", "open")
      .lte("due_at", cutoff).gte("due_at", since).limit(limit);
    return overdueTaskCandidates(data ?? [], now, after);
  }

  if (event === "time.unassigned") {
    const { data } = await db.from("opp_opportunities").select(OPP_COLUMNS).eq("organization_id", organizationId).is("deleted_at", null).is("outcome", null).is("owner_agent_id", null).lte("opened_at", cutoff).gte("opened_at", since).limit(limit);
    return unassignedCandidates(data ?? [], now, after);
  }

  if (event === "time.daily_digest") {
    const { data: settings } = await db.from("wf_settings").select("timezone").eq("organization_id", organizationId).maybeSingle();
    const timezone = settings?.timezone ?? "Europe/Istanbul";
    const { data } = await db.from("crm_tasks").select("id,status,due_at,assignee_user_id").eq("organization_id", organizationId).eq("status", "open").lte("due_at", new Date(now.getTime() + DAY).toISOString()).gte("due_at", new Date(now.getTime() - 14 * DAY).toISOString()).limit(1000);
    return digestCandidates(data ?? [], now, timezone, Number(config.hour ?? 9));
  }

  if (event === "time.channel_disconnected") {
    const { data } = await db.from("msg_channel_accounts").select("id,display_name,status,owner_user_id,updated_at").eq("organization_id", organizationId).neq("status", "connected").neq("status", "removed").gte("updated_at", since).lte("updated_at", cutoff).limit(limit);
    return disconnectedCandidates(data ?? [], now, after);
  }

  if (event === "time.stale") {
    const tickets = await oldOpenTickets(db, organizationId, cutoff, stageId, limit);
    const links = await chatLinks(db, organizationId, tickets.map((t) => t.id));
    const lastAt = new Map<string, string | null>();
    const sessionIds = [...new Set(links.map((l) => l.session_ref))];
    const sessionLast = new Map<string, string | null>();
    for (const part of chunks(sessionIds, 100)) {
      const { data } = await db.from("msg_sessions").select("id,last_message_at").eq("organization_id", organizationId).in("id", part);
      for (const s of data ?? []) sessionLast.set(s.id, s.last_message_at ?? null);
    }
    for (const l of links) {
      const at = sessionLast.get(l.session_ref) ?? null;
      const have = lastAt.get(l.opportunity_id) ?? null;
      if (at && (!have || at > have)) lastAt.set(l.opportunity_id, at);
    }
    return staleCandidates(tickets, lastAt, now, after, stageId);
  }

  // time.no_reply: chats whose last message is ours and old enough, then the open tickets linked to them.
  const from = new Date(now.getTime() - 30 * DAY).toISOString();
  const [{ data: sessions }, { data: reading }] = await Promise.all([
    db.from("msg_sessions").select("id,channel_account_id").eq("organization_id", organizationId).gte("last_message_at", since).lte("last_message_at", cutoff).limit(300),
    // Numbers whose missed messages are still being read: the customer's answer may be among them.
    db.from("msg_channel_accounts").select("id").eq("organization_id", organizationId).not("meta->catch_up", "is", null),
  ]);
  const unread = new Set((reading ?? []).map((a: any) => a.id as string));
  const sessionIds = (sessions ?? []).map((s: any) => s.id as string);
  const onUnread = new Set((sessions ?? []).filter((s: any) => unread.has(s.channel_account_id)).map((s: any) => s.id as string));
  if (!sessionIds.length) return [];
  const messages: LastMessage[] = [];
  for (const part of chunks(sessionIds, 20)) {
    const { data } = await db.from("msg_messages").select("id,session_id,direction,created_at,media_meta").eq("organization_id", organizationId).in("session_id", part).gte("created_at", from).order("created_at", { ascending: false }).limit(1000);
    messages.push(...(data ?? []));
  }
  const last = lastBySession(messages);
  const links: { opportunity_id: string; session_ref: string }[] = [];
  for (const part of chunks(sessionIds, 100)) {
    const { data } = await db.from("crm_opportunity_sessions").select("opportunity_id,session_ref").eq("organization_id", organizationId).in("session_ref", part);
    links.push(...(data ?? []));
  }
  const opps: any[] = [];
  for (const part of chunks([...new Set(links.map((l) => l.opportunity_id))], 100)) {
    const { data } = await db.from("opp_opportunities").select(OPP_COLUMNS).eq("organization_id", organizationId).in("id", part);
    opps.push(...(data ?? []));
  }
  const waiting = new Set(links.filter((l) => onUnread.has(l.session_ref)).map((l) => l.opportunity_id));
  return noReplyCandidates(opps.filter((o) => !waiting.has(o.id)), links, last, now, after, stageId);
}

export type ScanDeps = {
  db: any;
  startRun: (input: { workflowId: string; organizationId: string; triggerPayload: Record<string, unknown>; triggerEventId: string }) => Promise<string>;
  now?: Date;
  limit?: number;
  /** Most runs started per rule in one scan (default MAX_STARTS_PER_SCAN). */
  maxStarts?: number;
};

/** One scan over the active workflows that use a time-based trigger. Each finding starts its workflow once. */
export async function scanTimeTriggers(deps: ScanDeps, organizationId?: string): Promise<{ workflows: number; found: number; started: number; failed: number }> {
  const { db } = deps;
  const now = deps.now ?? new Date();
  let q = db.from("wf_workflows").select("id,organization_id,trigger_config").eq("is_active", true).eq("trigger_type", "event");
  if (organizationId) q = q.eq("organization_id", organizationId);
  const { data: workflows, error } = await q;
  if (error) throw new Error("تعذر تحميل قواعد الأتمتة الزمنية");
  const out = { workflows: 0, found: 0, started: 0, failed: 0 };
  // A meeting booked late is reminded ONCE, and only by the SHORTEST reminder of the organization (whatever the others say):
  // a day-before reminder must not fire for a meeting booked an hour ahead when an hour-before reminder is still to come.
  const shortestAny = new Map<string, number>();
  for (const wf of workflows ?? []) {
    const c = wf.trigger_config ?? {};
    if (c.event === "time.meeting_reminder") shortestAny.set(wf.organization_id, Math.min(shortestAny.get(wf.organization_id) ?? Infinity, Number(c.after_minutes ?? 0)));
  }
  for (const wf of workflows ?? []) {
    const stored = wf.trigger_config ?? {};
    const config = stored.event === "time.meeting_reminder" && stored.late_booking === "send_now" && Number(stored.after_minutes ?? 0) !== shortestAny.get(wf.organization_id) ? { ...stored, late_booking: "skip" } : stored;
    if (!isTimeEvent(config.event)) continue;
    out.workflows++;
    let candidates: Candidate[];
    try {
      candidates = await findCandidates(db, wf.organization_id, config.event, config, now, deps.limit ?? 200);
    } catch {
      out.failed++;
      continue;
    }
    out.found += candidates.length;
    const ids = candidates.map((c) => ({ c, id: eventUuid(`${wf.id}|${c.key}`) }));
    // Already started for this finding: leave it alone.
    const done = new Set<string>();
    for (const part of chunks(ids.map((x) => x.id), 100)) {
      const { data } = await db.from("wf_runs").select("trigger_event_id").eq("workflow_id", wf.id).eq("organization_id", wf.organization_id).in("trigger_event_id", part);
      for (const r of data ?? []) done.add(r.trigger_event_id);
    }
    let startedHere = 0;
    for (const { c, id } of ids) {
      if (done.has(id)) continue;
      if (startedHere >= (deps.maxStarts ?? MAX_STARTS_PER_SCAN)) break;
      startedHere++;
      try {
        await deps.startRun({ workflowId: wf.id, organizationId: wf.organization_id, triggerPayload: { ...c.payload, time_event: config.event }, triggerEventId: id });
        out.started++;
      } catch {
        out.failed++;
      }
    }
  }
  return out;
}
