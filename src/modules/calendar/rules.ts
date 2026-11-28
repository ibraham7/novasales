/**
 * Is this time acceptable for this agent? The same rules, in the same order, as the database trigger
 * (cal_meetings_before_write), so the form can answer instantly and the database stays the last word:
 *   busy elsewhere → crosses midnight → time off → no working day → outside hours → on a break.
 * The agent's own schedule replaces the organization's hours when it has any rows. A shift may run past midnight
 * (the early hours of a day then belong to the previous day's shift), and a meeting may run across midnight inside it. Pure.
 */
import { BUSY_STATUSES } from "./status.ts";
import { addDays, localParts, toMinutes } from "./time.ts";

export type CalendarContext = {
  /** The organization's zone, and the agent's own zone if they set one. */
  timezone: string;
  agentTimezone?: string | null;
  /** The organization's default week: weekdays (0 = Sunday) and hours. */
  workingDays: number[];
  workStart: string;
  workEnd: string;
  /** The agent's own schedule: one row per working weekday. Empty = use the organization's. */
  availability: { weekday: number; start: string; end: string }[];
  breaks: { weekday: number; start: string; end: string }[];
  /** Whole days off (inclusive local dates, YYYY-MM-DD). */
  timeOff: { from: string; to: string }[];
};

export type RuleCode = "CAL_BAD_RANGE" | "CAL_OWNER_BUSY" | "CAL_OUTSIDE_HOURS" | "CAL_TIME_OFF" | "CAL_OFF_DAY" | "CAL_CLOSED_DAY" | "CAL_ON_BREAK";
export type Busy = { id?: string; starts_at: string | number | Date; ends_at: string | number | Date; status?: string };

export const effectiveTimezone = (ctx: Pick<CalendarContext, "timezone" | "agentTimezone">) => ctx.agentTimezone || ctx.timezone || "Europe/Istanbul";
const DAY_MS = 86_400_000;
const endOfDay = (end: string) => (toMinutes(end) === 0 ? 1440 : toMinutes(end));
/**
 * A shift that ends earlier than it starts (08:00 → 03:00) runs past midnight: that day it covers start → midnight, and the next
 * morning it covers midnight → end (the «tail»). An end of 00:00 is the end of the day, never a tail. A meeting itself still cannot cross midnight.
 */
const isOvernight = (start: string, end: string) => toMinutes(end) !== 0 && toMinutes(end) < toMinutes(start);
const ms = (v: string | number | Date) => new Date(v).getTime();

/** Does [from, to) overlap one of the agent's busy meetings? Cancelled and no-show meetings do not count. */
export function overlapsBusy(busy: Busy[], from: number, to: number, ignoreId?: string): boolean {
  return busy.some((b) => (!b.status || (BUSY_STATUSES as readonly string[]).includes(b.status)) && (ignoreId === undefined || b.id !== ignoreId) && ms(b.starts_at) < to && ms(b.ends_at) > from);
}

export function validateMeetingTime(ctx: CalendarContext, startsAt: number, endsAt: number, busy: Busy[] = [], ignoreId?: string): RuleCode | null {
  if (!(endsAt > startsAt) || endsAt - startsAt > DAY_MS) return "CAL_BAD_RANGE";
  if (overlapsBusy(busy, startsAt, endsAt, ignoreId)) return "CAL_OWNER_BUSY";
  const tz = effectiveTimezone(ctx);
  const s = localParts(startsAt, tz);
  const e = localParts(endsAt, tz);
  const nextDay = e.date > s.date;
  const endsAtMidnight = e.date === addDays(s.date, 1) && e.minutes === 0;
  // A meeting that runs past midnight is allowed inside an overnight shift (checked below); otherwise it may only end exactly at midnight.
  const crossing = nextDay && !endsAtMidnight;
  const endMinutes = nextDay ? 1440 : e.minutes;
  if (ctx.timeOff.some((t) => s.date >= t.from && s.date <= t.to)) return "CAL_TIME_OFF";
  const previous = (s.weekday + 6) % 7;
  // The window of this day (null when it is not a working day) and the tail of the previous day's overnight shift (null when none).
  let head: { from: number; to: number } | null = null;
  let tail: number | null = null;
  // The end (next morning) of this day's own overnight shift: how far a meeting that starts today may run past midnight.
  let ownTail: number | null = null;
  if (ctx.availability.length) {
    const day = ctx.availability.find((a) => a.weekday === s.weekday);
    if (day) head = { from: toMinutes(day.start), to: isOvernight(day.start, day.end) ? 1440 : endOfDay(day.end) };
    if (day && isOvernight(day.start, day.end)) ownTail = toMinutes(day.end);
    const before = ctx.availability.find((a) => a.weekday === previous);
    if (before && isOvernight(before.start, before.end)) tail = toMinutes(before.end);
    if (!head && tail === null) return "CAL_OFF_DAY";
  } else {
    if (ctx.workingDays.includes(s.weekday)) head = { from: toMinutes(ctx.workStart), to: isOvernight(ctx.workStart, ctx.workEnd) ? 1440 : endOfDay(ctx.workEnd) };
    if (ctx.workingDays.includes(s.weekday) && isOvernight(ctx.workStart, ctx.workEnd)) ownTail = toMinutes(ctx.workEnd);
    if (ctx.workingDays.includes(previous) && isOvernight(ctx.workStart, ctx.workEnd)) tail = toMinutes(ctx.workEnd);
    if (!head && tail === null) return "CAL_CLOSED_DAY";
  }
  if (crossing) {
    if (!(head !== null && ownTail !== null && s.minutes >= head.from && e.minutes <= ownTail)) return "CAL_OUTSIDE_HOURS";
  } else {
    const inHead = head !== null && s.minutes >= head.from && endMinutes <= head.to;
    const inTail = tail !== null && endMinutes <= tail;
    if (!inHead && !inTail) return "CAL_OUTSIDE_HOURS";
  }
  if (ctx.breaks.some((b) => b.weekday === s.weekday && toMinutes(b.start) < endMinutes && toMinutes(b.end) > s.minutes)) return "CAL_ON_BREAK";
  return null;
}
