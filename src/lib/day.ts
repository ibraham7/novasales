import { format, parse } from "date-fns";

const FORMAT = "yyyy-MM-dd";
/** «2026-12-04» → a local date (never shifted by the time zone); anything else → undefined. */
export const parseDay = (value: string | null | undefined): Date | undefined => {
  if (!value) return undefined;
  const d = parse(value, FORMAT, new Date());
  return Number.isNaN(d.getTime()) ? undefined : d;
};
export const formatDay = (date: Date): string => format(date, FORMAT);
