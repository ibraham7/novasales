import { cleanPhoneDigits, phoneTail, uniqueContact } from "./phone-match";

/**
 * The customer behind a phone number, whatever way it was typed: the identical saved number first, otherwise the one customer
 * whose saved number ends with the same nine digits. `exact` is false for the second case, so the caller can save the number
 * WhatsApp uses next to the typed one and match exactly from then on.
 */
export async function findContactByPhone(db: any, organizationId: string, channelType: string, raw: string): Promise<{ contactId: string; exact: boolean } | null> {
  const digits = cleanPhoneDigits(raw);
  if (!digits) return null;
  const { data: exact } = await db
    .from("crm_contact_points")
    .select("contact_id")
    .eq("organization_id", organizationId)
    .eq("channel_type", channelType)
    .eq("identifier", digits)
    .maybeSingle();
  if (exact?.contact_id) return { contactId: exact.contact_id as string, exact: true };
  const tail = phoneTail(digits);
  if (!tail) return null;
  const { data: rows } = await db
    .from("crm_contact_points")
    .select("contact_id,identifier")
    .eq("organization_id", organizationId)
    .eq("channel_type", channelType)
    .like("identifier", `%${tail}`)
    .limit(6);
  const contactId = uniqueContact(rows ?? []);
  return contactId ? { contactId, exact: false } : null;
}
