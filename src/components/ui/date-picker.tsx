"use client";

import { useState } from "react";
import { format } from "date-fns";
import { formatDay, parseDay } from "@/lib/day";
import { ar } from "date-fns/locale";
import { CalendarDays, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";


/**
 * A date chosen from a calendar that opens on click (instead of typing it). The value is the same «YYYY-MM-DD» text a date
 * input gives, so it replaces `<input type="date">` as it is. `min` / `max` are «YYYY-MM-DD» too.
 */
export function DatePicker({ value, onChange, min, max, placeholder = "اختر التاريخ", clearable = false, className, "aria-label": ariaLabel, disabled }: {
  value: string;
  onChange: (value: string) => void;
  min?: string;
  max?: string;
  placeholder?: string;
  clearable?: boolean;
  className?: string;
  "aria-label"?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const selected = parseDay(value);
  const from = parseDay(min);
  const to = parseDay(max);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div className="relative" dir="rtl">
        <PopoverTrigger asChild>
          <Button type="button" variant="outline" disabled={disabled} aria-label={ariaLabel} className={cn("w-full justify-between gap-2 px-3 font-normal", !selected && "text-muted-foreground", clearable && selected && "pl-8", className)}>
            <span className="truncate">{selected ? format(selected, "d MMMM yyyy", { locale: ar }) : placeholder}</span>
            <CalendarDays className="h-4 w-4 shrink-0 opacity-60" />
          </Button>
        </PopoverTrigger>
        {clearable && selected && !disabled && (
          <button type="button" aria-label="مسح التاريخ" className="absolute left-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:bg-accent" onClick={() => onChange("")}>
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      <PopoverContent className="w-auto p-0" align="start" dir="rtl">
        <Calendar
          mode="single"
          dir="rtl"
          locale={ar}
          // One letter per day: the full names («أربعاء», «خميس») ran into each other.
          formatters={{ formatWeekdayName: (day) => format(day, "EEEEE", { locale: ar }) }}
          weekStartsOn={6}
          selected={selected}
          defaultMonth={selected ?? to ?? from}
          disabled={[...(from ? [{ before: from }] : []), ...(to ? [{ after: to }] : [])]}
          onSelect={(day) => {
            if (!day) return;
            onChange(formatDay(day));
            setOpen(false);
          }}
          autoFocus
        />
      </PopoverContent>
    </Popover>
  );
}
