/**
 * The same person is typed in many ways: «+90 505 157 49 66», «0505 157 49 66», «00905051574966». WhatsApp always sends
 * 905051574966. When no saved number is identical, the last nine digits decide, but only if they point to ONE customer; a hidden
 * WhatsApp id (…@lid) is not a phone number and is never matched this way. Pure.
 */
export const PHONE_TAIL_LENGTH = 9;

/** Digits only, without the international «00» prefix. */
export const cleanPhoneDigits = (raw: string): string => String(raw ?? "").replace(/\D/g, "").replace(/^00+/, "");

/** A hidden WhatsApp id: 14–15 digits starting with 1 (never a real number). */
export const looksLikeHiddenId = (digits: string): boolean => /^1\d{13,14}$/.test(digits);

/** The last nine digits to compare by, or null when the number is too short or is not a phone. */
export function phoneTail(digits: string): string | null {
  if (digits.length < PHONE_TAIL_LENGTH || digits.length > 15 || looksLikeHiddenId(digits)) return null;
  return digits.slice(-PHONE_TAIL_LENGTH);
}

/** The one customer all these saved numbers belong to (hidden ids ignored); null when none, or when two customers share the tail. */
export function uniqueContact(rows: { contact_id: string; identifier: string }[]): string | null {
  const ids = new Set(rows.filter((r) => !looksLikeHiddenId(String(r.identifier ?? ""))).map((r) => r.contact_id));
  return ids.size === 1 ? [...ids][0]! : null;
}
