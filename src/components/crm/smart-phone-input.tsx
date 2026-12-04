import { useState } from "react";
import { Input } from "@/components/ui/input";
import { COUNTRIES, readPhone, type PhoneRead } from "@/modules/crm/smart-phone";

const KEY = "novasales:phone-country";

/** The country a number without a code belongs to; the last choice is remembered on this device. */
export function usePhoneCountry(): [string, (iso: string) => void] {
  const [iso, setIso] = useState(() => (typeof window !== "undefined" && window.localStorage.getItem(KEY)) || "TR");
  return [
    iso,
    (next: string) => {
      setIso(next);
      window.localStorage.setItem(KEY, next);
    },
  ];
}

/** A phone field that shows, while typing, the number that will actually be saved. */
export function SmartPhoneInput({ value, onChange, country, onCountry, autoFocus, optional }: {
  value: string;
  onChange: (value: string) => void;
  country: string;
  onCountry: (iso: string) => void;
  autoFocus?: boolean;
  optional?: boolean;
}) {
  const read: PhoneRead | null = value.trim() ? readPhone(value, country) : null;
  return (
    <div className="space-y-1.5">
      <div className="flex gap-2" dir="ltr">
        <select
          aria-label="الدولة"
          value={country}
          onChange={(e) => onCountry(e.target.value)}
          className="h-9 w-28 shrink-0 rounded-md border border-input bg-background px-2 text-sm"
        >
          {COUNTRIES.map((x) => (
            <option key={x.iso} value={x.iso}>{x.flag} +{x.code} {x.name}</option>
          ))}
        </select>
        <Input
          aria-label="رقم الواتساب"
          dir="ltr"
          inputMode="tel"
          autoFocus={autoFocus}
          placeholder={optional ? "رقم الواتساب (اختياري)" : "اكتب الرقم أو الصقه"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      </div>
      {read?.ok && (
        <p className="text-xs text-primary">
          ✓ سيُحفظ: <span dir="ltr" className="font-semibold inline-block">{read.display}</span>
          {read.country ? ` ${read.country.flag}` : ""}
          {read.note ? <span className="text-muted-foreground"> — {read.note}</span> : null}
        </p>
      )}
      {read && !read.ok && (
        <p className="text-xs text-amber-700">
          {read.error}
          {read.suggestions.map((x) => (
            <button key={x.iso} type="button" className="mr-2 underline" onClick={() => onCountry(x.iso)}>
              هل هو من {x.name}؟
            </button>
          ))}
        </p>
      )}
    </div>
  );
}
