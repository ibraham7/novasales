import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const arabicDateTime = new Intl.DateTimeFormat("ar-u-nu-latn", {
  day: "numeric",
  month: "long",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

/**
 * Date and time for Arabic screens, e.g. "28 سبتمبر 2026، 5:41 م". The month is a word, so there are
 * no slashes for right-to-left text to reorder (toLocaleString("ar") showed "2026/9/28" jumbled).
 */
export function formatDateTime(value: string | number | Date) {
  return arabicDateTime.format(new Date(value));
}

/** Arabic-Indic and Persian digits to 0-9 and the Arabic decimal separator to a dot, for number fields. */
export function toLatinDigits(value: string) {
  return value
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
    .replace(/٫/g, ".")
    .replace(/٬/g, "");
}

const arabicDate = new Intl.DateTimeFormat("ar-u-nu-latn", { day: "numeric", month: "long", year: "numeric" });

/** A date for Arabic screens, e.g. "8 ديسمبر 2026": the month is a word, so «12/08» can never be read as August. */
export function formatDate(value: string | number | Date) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : arabicDate.format(date);
}

/**
 * An amount of money for a card: millions are written short («1.28 مليون US$» instead of «1,284,950.75 US$»), and amounts from a
 * thousand up carry no cents. Small amounts keep up to two decimals. Falls back to «12 USD» for a currency code the browser does not know.
 */
export function formatMoneyShort(value: number, currency: string) {
  const amount = Number(value) || 0;
  try {
    const big = Math.abs(amount) >= 1_000_000;
    return new Intl.NumberFormat("ar", {
      style: "currency",
      currency,
      ...(big ? { notation: "compact", compactDisplay: "long" } : {}),
      maximumFractionDigits: big ? 2 : Math.abs(amount) >= 1000 ? 0 : 2,
    } as Intl.NumberFormatOptions).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}
