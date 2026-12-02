/**
 * The date filter of the board: which tickets, by the day they were opened, are shown. «آخر يوم» is the last 24 hours, «آخر 7 أيام»
 * the last seven days, «آخر شهر» the last 30 days; «مخصص» is a from/to pair of local dates (either may be empty). Pure.
 */
export type DatePreset = "all" | "day" | "week" | "month" | "custom";

export const DATE_PRESET_LABELS: Record<DatePreset, string> = {
  all: "كل التواريخ",
  day: "آخر يوم",
  week: "آخر 7 أيام",
  month: "آخر شهر",
  custom: "مخصص",
};

const DAY_MS = 86_400_000;
const SPAN: Partial<Record<DatePreset, number>> = { day: DAY_MS, week: 7 * DAY_MS, month: 30 * DAY_MS };

/** True when the filter narrows anything (a custom range needs at least one date). */
export function dateFilterActive(preset: DatePreset, from: string, to: string): boolean {
  if (preset === "all") return false;
  if (preset === "custom") return Boolean(from || to);
  return true;
}

const localStart = (date: string) => new Date(`${date}T00:00:00`).getTime();
const localEnd = (date: string) => new Date(`${date}T23:59:59.999`).getTime();

/** Is a ticket opened at `openedAt` inside the chosen range? A ticket without an opening date is never filtered out. */
export function inDateRange(openedAt: string | null | undefined, preset: DatePreset, from: string, to: string, now: number = Date.now()): boolean {
  if (!dateFilterActive(preset, from, to)) return true;
  const time = openedAt ? new Date(openedAt).getTime() : NaN;
  if (Number.isNaN(time)) return true;
  if (preset === "custom") {
    if (from && time < localStart(from)) return false;
    if (to && time > localEnd(to)) return false;
    return true;
  }
  return time >= now - (SPAN[preset] ?? 0) && time <= now;
}
