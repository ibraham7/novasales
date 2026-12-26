/**
 * How much of a stretch of time fell inside an agent's working hours. Used by the performance report, so a message that
 * waited overnight is not charged to the agent. Same reading of the week as validateMeetingTime (rules.ts): the agent's
 * own schedule replaces the organization's, a shift may run past midnight, days off and breaks do not count. Pure.
 */
import { effectiveTimezone, type CalendarContext } from "./rules.ts";
import { addDays, fromMinutes, localParts, toMinutes, zonedToUtc } from "./time.ts";

type Range = [number, number];

/** The working ranges of one local day, in minutes since its midnight, without breaks. */
function dayRanges(ctx: CalendarContext, date: string, weekday: number): Range[] {
  if (ctx.timeOff.some((t) => date >= t.from && date <= t.to)) return [];
  const shift = (day: number) =>
    ctx.availability.length
      ? ctx.availability.find((a) => a.weekday === day)
      : ctx.workingDays.includes(day) ? { start: ctx.workStart, end: ctx.workEnd } : undefined;
  const overnight = (s: { start: string; end: string }) => toMinutes(s.end) !== 0 && toMinutes(s.end) < toMinutes(s.start);
  let ranges: Range[] = [];
  const before = shift((weekday + 6) % 7);
  if (before && overnight(before)) ranges.push([0, toMinutes(before.end)]);
  const today = shift(weekday);
  if (today) ranges.push([toMinutes(today.start), overnight(today) || toMinutes(today.end) === 0 ? 1440 : toMinutes(today.end)]);
  for (const b of ctx.breaks) {
    if (b.weekday !== weekday) continue;
    const [from, to] = [toMinutes(b.start), toMinutes(b.end)];
    ranges = ranges.flatMap(([s, e]): Range[] => [[s, Math.min(e, from)], [Math.max(s, to), e]]).filter(([s, e]) => e > s);
  }
  return ranges;
}

export type WorkingTime = {
  /** Working minutes between two moments (ms). */
  minutesBetween(from: number, to: number): number;
  /** Is this moment inside working hours? */
  isWorking(at: number): boolean;
};

/** Prepares the agent's working time once for [from, to]; the answers are only valid inside that range. */
export function workingTime(ctx: CalendarContext, from: number, to: number): WorkingTime {
  const tz = effectiveTimezone(ctx);
  // A local time skipped by daylight saving starts an hour later.
  const utc = (date: string, minutes: number): number => {
    const [day, m] = minutes === 1440 ? [addDays(date, 1), 0] : [date, minutes];
    return zonedToUtc(day, fromMinutes(m), tz) ?? zonedToUtc(day, fromMinutes(m + 60), tz) ?? Date.parse(`${day}T00:00:00Z`) + m * 60_000;
  };
  const ranges: Range[] = [];
  const last = localParts(to, tz).date;
  let { date, weekday } = localParts(from, tz);
  for (; date <= last; date = addDays(date, 1), weekday = (weekday + 1) % 7)
    for (const [s, e] of dayRanges(ctx, date, weekday)) ranges.push([utc(date, s), utc(date, e)]);
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: Range[] = [];
  for (const r of ranges) {
    const prev = merged[merged.length - 1];
    if (prev && r[0] <= prev[1]) prev[1] = Math.max(prev[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  /** The first range that ends at or after this moment. */
  const firstFrom = (at: number) => {
    let lo = 0, hi = merged.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (merged[mid]![1] < at) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  return {
    minutesBetween(a, b) {
      let total = 0;
      for (let i = firstFrom(a); i < merged.length && merged[i]![0] < b; i++) total += Math.max(0, Math.min(b, merged[i]![1]) - Math.max(a, merged[i]![0]));
      return total / 60_000;
    },
    isWorking(at) {
      const r = merged[firstFrom(at)];
      return !!r && r[0] <= at;
    },
  };
}
