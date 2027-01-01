/**
 * Automatic assignment of new tickets. A worker round looks, for each organization that switched it on, at the open tickets in
 * the FIRST stage that nobody owns and that arrived AFTER it was switched on (never the old backlog), and gives each to an
 * agent: equally (everybody gets the same number), or by speed (the fastest responder gets the larger share, the rest split the
 * remainder equally). Optionally the agent's welcome message is queued, to go out slowly from the agent's own number.
 * The database and the effects are passed in, so this is tested without Supabase.
 */
import { skipTriggerEvents } from "../workflow/skip-events.ts";
import { enqueueSends, DEFAULT_REDISTRIBUTE_TEMPLATE } from "./redistribute-send-core.ts";

export type AutoAssignSettings = {
  enabled: boolean;
  enabledAt: string | null;
  mode: "equal" | "speed";
  /** Percent of the tickets the fastest agent gets in «speed» mode. */
  fastShare: number;
  /** Who takes part. Empty: every active sales agent. */
  participantIds: string[];
  sendMessage: boolean;
  message: string;
  gapMinutes: number;
  windowStart: string;
  windowEnd: string;
  dailyLimit: number;
};

export const SETTINGS_KEY = "auto_assign";
export const MIN_SPEED_SAMPLES = 5;
export const STATS_DAYS = 30;
export const PER_ROUND_LIMIT = 25;
export const DEFAULT_AUTO_ASSIGN: AutoAssignSettings = {
  enabled: false, enabledAt: null, mode: "equal", fastShare: 50, participantIds: [], sendMessage: false,
  message: DEFAULT_REDISTRIBUTE_TEMPLATE, gapMinutes: 20, windowStart: "09:00", windowEnd: "20:00", dailyLimit: 40,
};

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const clamp = (n: unknown, min: number, max: number, fallback: number) => (Number.isFinite(Number(n)) ? Math.min(max, Math.max(min, Math.round(Number(n)))) : fallback);

/** Anything stored or sent that is missing or malformed falls back to the safe default. */
export function normalizeAutoAssign(raw: unknown): AutoAssignSettings {
  const v: any = raw && typeof raw === "object" ? raw : {};
  const d = DEFAULT_AUTO_ASSIGN;
  const message = typeof v.message === "string" && v.message.trim() ? v.message.trim().slice(0, 900) : d.message;
  return {
    enabled: v.enabled === true,
    enabledAt: typeof v.enabledAt === "string" && !Number.isNaN(Date.parse(v.enabledAt)) ? v.enabledAt : null,
    mode: v.mode === "speed" ? "speed" : "equal",
    fastShare: clamp(v.fastShare, 40, 90, d.fastShare),
    participantIds: Array.isArray(v.participantIds) ? v.participantIds.filter((x: unknown): x is string => typeof x === "string" && /^[0-9a-f-]{36}$/i.test(x)).slice(0, 100) : [],
    sendMessage: v.sendMessage === true,
    message,
    gapMinutes: clamp(v.gapMinutes, 1, 240, d.gapMinutes),
    windowStart: typeof v.windowStart === "string" && TIME.test(v.windowStart) ? v.windowStart : d.windowStart,
    windowEnd: typeof v.windowEnd === "string" && TIME.test(v.windowEnd) ? v.windowEnd : d.windowEnd,
    dailyLimit: clamp(v.dailyLimit, 1, 500, d.dailyLimit),
  };
}

export type PickInput = {
  agents: string[];
  /** Tickets each agent was given by the automatic assignment in the recent period. */
  counts: Record<string, number>;
  /** Median minutes to first reply and the number of tickets it is based on. */
  speed: Record<string, { median: number; samples: number } | undefined>;
  mode: "equal" | "speed";
  fastShare: number;
};

/** Which agent gets the next ticket: the one furthest below their share (deterministic; ties go to who has less, then by id). */
export function pickAgent(input: PickInput): string | null {
  const agents = [...new Set(input.agents)].sort();
  if (!agents.length) return null;
  const count = (a: string) => input.counts[a] ?? 0;
  const total = agents.reduce((s, a) => s + count(a), 0);
  let share = (_a: string) => 1 / agents.length;
  if (input.mode === "speed" && agents.length >= 2) {
    const rated = agents.filter((a) => (input.speed[a]?.samples ?? 0) >= MIN_SPEED_SAMPLES);
    const fast = rated.sort((a, b) => input.speed[a]!.median - input.speed[b]!.median || a.localeCompare(b))[0];
    if (fast) {
      const top = Math.min(0.9, Math.max(0.4, input.fastShare / 100));
      share = (a) => (a === fast ? top : (1 - top) / (agents.length - 1));
    }
  }
  let best = agents[0]!;
  let bestScore = -Infinity;
  for (const a of agents) {
    const score = share(a) * (total + 1) - count(a);
    if (score > bestScore + 1e-9 || (Math.abs(score - bestScore) <= 1e-9 && count(a) < count(best))) { best = a; bestScore = score; }
  }
  return best;
}

const median = (values: number[]) => {
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

export type AssignDeps = {
  /** The agents who may receive tickets now (active, available, in the participants list). */
  agents: (organizationId: string, settings: AutoAssignSettings) => Promise<string[]>;
  /** The first working stage of the organization's pipeline. */
  firstStage: (organizationId: string) => Promise<string | null>;
  /** May a welcome message be queued for this contact? (the sending switch, test mode, the stop list.) */
  welcomeAllowed: (organizationId: string, contactId: string) => Promise<boolean>;
  notify?: (input: { organizationId: string; toUserId: string; opportunityId: string; contactId: string | null }) => Promise<void>;
  now?: Date;
};

export type AssignSummary = { assigned: number; queuedMessages: number; noAgents: boolean };

const iso = (d: Date) => d.toISOString();

async function openedLate(db: any, organizationId: string, ticketId: string): Promise<boolean> {
  const { data: links, error: linksError } = await db.from("crm_opportunity_sessions").select("session_ref").eq("organization_id", organizationId).eq("opportunity_id", ticketId);
  if (linksError) return true; // Not known: better no message than a wrong one.
  const sessions = ((links ?? []) as { session_ref: string }[]).map((l) => l.session_ref);
  if (!sessions.length) return false;
  const { data, error } = await db.from("msg_messages").select("id").eq("organization_id", organizationId).in("session_id", sessions).eq("media_meta->>caught_up", "true").limit(1);
  return Boolean(error || data?.length);
}

export async function assignNewTickets(db: any, organizationId: string, settings: AutoAssignSettings, deps: AssignDeps): Promise<AssignSummary> {
  const out: AssignSummary = { assigned: 0, queuedMessages: 0, noAgents: false };
  if (!settings.enabled || !settings.enabledAt) return out;
  const now = deps.now ?? new Date();
  const stageId = await deps.firstStage(organizationId);
  if (!stageId) return out;
  const { data: tickets, error } = await db.from("opp_opportunities").select("id,contact_id,opened_at").eq("organization_id", organizationId).eq("stage_id", stageId)
    .is("owner_agent_id", null).is("outcome", null).is("deleted_at", null).gte("opened_at", settings.enabledAt).order("opened_at", { ascending: true }).limit(PER_ROUND_LIMIT);
  if (error) throw new Error(error.message);
  if (!(tickets ?? []).length) return out;
  const agents = await deps.agents(organizationId, settings);
  if (!agents.length) { out.noAgents = true; return out; }

  const since = iso(new Date(now.getTime() - STATS_DAYS * 86_400_000));
  const counts: Record<string, number> = {};
  const { data: log, error: logError } = await db.from("crm_auto_assign_log").select("to_user_id").eq("organization_id", organizationId).gte("created_at", since);
  if (logError) throw new Error(logError.message);
  for (const r of log ?? []) counts[r.to_user_id] = (counts[r.to_user_id] ?? 0) + 1;

  const speed: Record<string, { median: number; samples: number }> = {};
  if (settings.mode === "speed") {
    const { data: owned, error: speedError } = await db.from("opp_opportunities").select("owner_agent_id,opened_at,first_response_at").eq("organization_id", organizationId).in("owner_agent_id", agents).gte("opened_at", since).not("first_response_at", "is", null).limit(5000);
    if (speedError) throw new Error(speedError.message);
    const minutes = new Map<string, number[]>();
    for (const o of owned ?? []) {
      const m = (Date.parse(o.first_response_at) - Date.parse(o.opened_at)) / 60_000;
      if (Number.isFinite(m) && m >= 0) minutes.set(o.owner_agent_id, [...(minutes.get(o.owner_agent_id) ?? []), m]);
    }
    for (const [a, list] of minutes) speed[a] = { median: median(list), samples: list.length };
  }

  const moves: { ticketId: string; contactId: string | null; to: string }[] = [];
  for (const t of tickets as any[]) {
    const to = pickAgent({ agents, counts, speed, mode: settings.mode, fastShare: settings.fastShare });
    if (!to) break;
    // Only a ticket still without an owner is taken (another worker or a person may have just assigned it).
    const { data: claimed, error: claimError } = await db.from("opp_opportunities").update({ owner_agent_id: to }).eq("id", t.id).eq("organization_id", organizationId).is("owner_agent_id", null).select("id");
    if (claimError) throw new Error(claimError.message);
    if (!claimed?.length) continue;
    counts[to] = (counts[to] ?? 0) + 1;
    out.assigned++;
    await db.from("crm_auto_assign_log").insert({ organization_id: organizationId, opportunity_id: t.id, to_user_id: to, mode: settings.mode, created_at: iso(now) });
    // A ticket opened from an old message (the number was unlinked when it was written): the agent is told, but nothing is sent to the customer.
    const old = await openedLate(db, organizationId, t.id);
    // The database records the new owner as an event by itself (wf_opportunity_events).
    if (old) await skipTriggerEvents(db, { organizationId, opportunityIds: [t.id], types: ["crm.opportunity.assigned"], since: iso(new Date(Date.now() - 60_000)) });
    else await db.from("domain_events").insert({ organization_id: organizationId, event_type: "crm.opportunity.assigned", aggregate_type: "opportunity", aggregate_id: t.id, payload: { opportunity_id: t.id, to_user_id: to, source: "auto_assign", mode: settings.mode } });
    if (deps.notify) await deps.notify({ organizationId, toUserId: to, opportunityId: t.id, contactId: t.contact_id ?? null }).catch(() => {});
    if (!old && settings.sendMessage && t.contact_id && (await deps.welcomeAllowed(organizationId, t.contact_id))) moves.push({ ticketId: t.id, contactId: t.contact_id, to });
  }
  if (moves.length) {
    const plan = { body: settings.message, schedule: { dailyLimit: settings.dailyLimit, windowStart: settings.windowStart, windowEnd: settings.windowEnd, timezone: "Europe/Istanbul", ramp: null, gapMinutes: settings.gapMinutes } };
    const r = await enqueueSends(db, { organizationId, actorId: null, moves, plan, now });
    out.queuedMessages = r.queued;
  }
  return out;
}
