import { DatePicker } from "@/components/ui/date-picker";
import { Input } from "@/components/ui/input";
import { formatDay } from "@/lib/day";

/** The hour offered with a freshly chosen day: 10:00, or the next full hour when that has already passed today. */
export function firstTime(day: string, now = new Date()): string {
  if (day !== formatDay(now) || now.getHours() < 10) return "10:00";
  return now.getHours() < 23 ? `${String(now.getHours() + 1).padStart(2, "0")}:00` : "23:59";
}

/**
 * A day from the Arabic calendar and an hour next to it. The value is the same «YYYY-MM-DDTHH:mm» text a `datetime-local` input
 * gives (empty = not chosen); that input shows its placeholder with the Arabic letters reversed in Chrome. `future`: no past days.
 */
export function DateTimePicker({ value, onChange, future = false, "aria-label": ariaLabel }: {
  value: string;
  onChange: (value: string) => void;
  future?: boolean;
  "aria-label"?: string;
}) {
  const [day = "", time = ""] = value.split("T");
  return (
    <div className="flex flex-wrap gap-2" dir="rtl">
      <div className="min-w-40 flex-1">
        <DatePicker clearable aria-label={ariaLabel} value={day} min={future ? formatDay(new Date()) : undefined} onChange={(d) => onChange(d ? `${d}T${time || firstTime(d)}` : "")} />
      </div>
      {day && (
        <div className="w-32 shrink-0">
          <Input type="time" aria-label="الساعة" value={time} onChange={(e) => e.target.value && onChange(`${day}T${e.target.value}`)} />
        </div>
      )}
    </div>
  );
}
