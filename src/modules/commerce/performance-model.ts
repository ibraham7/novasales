import type { WorkingTime } from "../calendar/working-time.ts";

export function visiblePerformanceRep(
  id: string,
  scope: string,
  userId: string,
  departmentUsers: Set<string>,
) {
  return scope === "all" || (scope === "own" ? id === userId : departmentUsers.has(id));
}
/** A customer waited from `from` until the agent answered at `to` (ms). */
export type Wait = { from: number; to: number };

// «received»: chat history imported from the phone keeps that status for both directions.
const SENT = ["sent", "delivered", "read", "received"];

/** Who wrote an outgoing message: from the system, or from their own phone. Null: failed, internal, automatic or unknown. */
const humanSender = (msg: any): string | null =>
  msg.direction !== "outbound" || msg.is_internal || msg.automatic === "true" || !SENT.includes(msg.status)
    ? null
    : (msg.sent_by_user_id ?? msg.phone_sender_id ?? null);

const push = (map: Map<string, Wait[]>, id: string, wait: Wait) => {
  const list = map.get(id);
  if (list) list.push(wait);
  else map.set(id, [wait]);
};
const groupBySession = (messages: any[]) => {
  const map = new Map<string, any[]>();
  for (const msg of messages) {
    const list = map.get(msg.session_id);
    if (list) list.push(msg);
    else map.set(msg.session_id, [msg]);
  }
  return map;
};

/** First contact: from the ticket's opening to the first message of the agent who owns it now. */
export function firstReplyWaits(opps: any[], links: any[], messages: any[], until: string) {
  const bySession = groupBySession(messages);
  const sessions = new Map<string, Set<string>>();
  for (const link of links)
    sessions.set(link.opportunity_id, (sessions.get(link.opportunity_id) ?? new Set<string>()).add(link.session_ref));
  const end = Date.parse(until);
  const result = new Map<string, Wait[]>();
  for (const opp of opps) {
    // A ticket the agent started by writing first had no customer waiting: it says nothing about response speed.
    if (opp.source === "whatsapp_outbound") continue;
    const opened = Date.parse(opp.opened_at);
    let first = Infinity;
    for (const session of sessions.get(opp.id) ?? [])
      for (const msg of bySession.get(session) ?? []) {
        if (humanSender(msg) !== opp.owner_agent_id) continue;
        const time = Date.parse(msg.created_at);
        if (time >= opened && time < end) first = Math.min(first, time);
      }
    if (Number.isFinite(first)) push(result, opp.owner_agent_id, { from: opened, to: first });
  }
  return result;
}

/**
 * Every reply: from the customer's first unanswered message to the next answer. Several customer messages in a row are
 * one wait. An answer from someone who does not own a ticket of this chat (a supervisor) ends the wait without counting
 * for anyone; an automatic message does not end it. A message still waiting is not counted.
 */
export function messageReplyWaits(opps: any[], links: any[], messages: any[], from: string | null, until: string) {
  const ownerOf = new Map(opps.map((o) => [o.id, o.owner_agent_id]));
  const owners = new Map<string, Set<string>>();
  for (const link of links) {
    const owner = ownerOf.get(link.opportunity_id);
    if (owner) owners.set(link.session_ref, (owners.get(link.session_ref) ?? new Set<string>()).add(owner));
  }
  const start = from ? Date.parse(from) : -Infinity;
  const end = Date.parse(until);
  const result = new Map<string, Wait[]>();
  for (const [session, list] of groupBySession(messages)) {
    const team = owners.get(session);
    if (!team) continue;
    // A message that reached us late (the number was disconnected) carries the time it was really written.
    const timed = list
      .map((msg) => ({ msg, at: Date.parse(msg.occurred_at ?? msg.created_at) }))
      .filter(({ at }) => at >= start && at < end)
      .sort((a, b) => a.at - b.at);
    let waitingSince: number | null = null;
    for (const { msg, at } of timed) {
      if (msg.direction === "inbound") {
        if (!msg.is_internal) waitingSince ??= at;
        continue;
      }
      const sender = humanSender(msg);
      if (!sender || waitingSince === null) continue;
      if (team.has(sender)) push(result, sender, { from: waitingSince, to: at });
      waitingSince = null;
    }
  }
  return result;
}

export type ReplyStats = {
  /** Average working minutes until the reply. Null when nothing was counted. */
  average: number | null;
  /** Half of the replies were at least this fast: shows when a few long waits pull the average up. */
  median: number | null;
  counted: number;
  /** The whole wait, reply included, was outside working hours: shown, but in neither figure. */
  offHours: number;
};

export function replyStats(waits: Wait[], work: WorkingTime): ReplyStats {
  const minutes: number[] = [];
  let offHours = 0;
  for (const { from, to } of waits) {
    const value = work.minutesBetween(from, to);
    if (value === 0 && !work.isWorking(to)) offHours++;
    else minutes.push(value);
  }
  minutes.sort((a, b) => a - b);
  const n = minutes.length;
  return {
    average: n ? minutes.reduce((sum, m) => sum + m, 0) / n : null,
    median: n ? (minutes[(n - 1) >> 1]! + minutes[n >> 1]!) / 2 : null,
    counted: n,
    offHours,
  };
}

/** Arabic count: 1 رد, 2 ردّان, 3–10 ردود, 11+ ردًا (100 رد). */
export function arabicCount(n: number, forms: { one: string; two: string; few: string; many: string; other: string }) {
  if (n === 1) return forms.one;
  if (n === 2) return forms.two;
  const rest = n % 100;
  return `${n} ${rest >= 3 && rest <= 10 ? forms.few : rest >= 11 ? forms.many : forms.other}`;
}
export const repliesLabel = (n: number) =>
  arabicCount(n, { one: "رد واحد", two: "ردّان", few: "ردود", many: "ردًا", other: "رد" });

/** Working minutes in words. Hours never turn into days: 24 working hours are not one day. */
export function replyTimeLabel(minutes: number) {
  if (minutes < 1) return "أقل من دقيقة";
  const total = Math.round(minutes);
  if (total < 60)
    return arabicCount(total, { one: "دقيقة واحدة", two: "دقيقتان", few: "دقائق", many: "دقيقة", other: "دقيقة" });
  const rest = total % 60;
  return `${Math.floor(total / 60)} س${rest ? ` ${rest} د` : ""}`;
}

export function performanceSortKey(sort: string, mixed: boolean) {
  return sort === "revenue" && mixed ? "orders" : sort;
}
const SPEEDS = ["firstReply", "replies"];
const performanceValue = (r: any, sort: string): number | null =>
  SPEEDS.includes(sort)
    ? (r[sort]?.average ?? null)
    : sort === "revenue"
      ? r.revenue
      : sort === "products"
        ? r.productsSold
        : sort === "customers"
          ? r.customers
          : r.confirmedOrders;
/** Best first: the fastest for the two reply speeds (no data goes last), the highest for the rest. */
export function comparePerformance(a: any, b: any, sort: string) {
  const [x, y] = [performanceValue(a, sort), performanceValue(b, sort)];
  if (x === y) return 0;
  if (x === null) return 1;
  if (y === null) return -1;
  return SPEEDS.includes(sort) ? x - y : y - x;
}
export function performanceLeader(rows: any[], sort: string) {
  if (!rows.length) return false;
  const top = performanceValue(rows[0], sort);
  if (top == null || (!SPEEDS.includes(sort) && top <= 0)) return false;
  return rows.length === 1 || top !== performanceValue(rows[1], sort);
}
