/** What was typed in a number field, in 0-9 digits, and its number: null while it is empty or still too small. */
export function wholeNumber(typed: string, min: number, max: number): { text: string; value: number | null } {
  const digits = typed
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
    .replace(/\D/g, "")
    .slice(0, 9);
  if (!digits) return { text: "", value: null };
  const n = Math.min(max, Number(digits));
  return { text: String(n), value: n < min ? null : n };
}
