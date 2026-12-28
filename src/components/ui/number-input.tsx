import { useState, type ComponentProps } from "react";
import { Input } from "@/components/ui/input";
import { wholeNumber } from "@/lib/whole-number";

/**
 * A whole number between `min` and `max`. A text field on purpose: on some devices the browser writes `type="number"` with Arabic
 * digits (٢٠) while the rest of the page says 20. Arabic digits can be typed; the field may be empty while typing, and leaving it
 * brings back the last good number.
 */
export function NumberInput({ value, onChange, min, max, ...props }: { value: number; onChange: (value: number) => void; min: number; max: number } & Omit<ComponentProps<"input">, "value" | "onChange" | "min" | "max" | "type">) {
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <Input
      {...props}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      value={typed ?? String(value)}
      onChange={(e) => {
        const next = wholeNumber(e.target.value, min, max);
        setTyped(next.text);
        if (next.value !== null) onChange(next.value);
      }}
      onBlur={() => setTyped(null)}
    />
  );
}
