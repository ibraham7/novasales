/**
 * A customer who writes from a hidden WhatsApp id (…@lid) is saved under that id's digits, which are not a phone number. When
 * the provider also gives the real number, it is remembered on the same customer and becomes their main number (so a booking,
 * an automatic message or a campaign reaches the real line, and the test-mode check can recognise it). The hidden id stays
 * saved too, so the customer's chat is still found. If the real number already belongs to another customer, nothing is
 * merged or changed. The database is passed in.
 */
export async function rememberRealPhone(db: any, organizationId: string, contactId: string, hiddenDigits: string, realDigits: string): Promise<"added" | "exists" | "other_contact" | "ignored"> {
  const real = realDigits.replace(/\D/g, "");
  if (!contactId || !hiddenDigits || real.length < 7 || real.length > 15 || real === hiddenDigits) return "ignored";
  const { data: holder, error } = await db.from("crm_contact_points").select("contact_id").eq("organization_id", organizationId).eq("channel_type", "whatsapp").eq("identifier", real).maybeSingle();
  if (error) throw new Error(error.message);
  if (holder) return holder.contact_id === contactId ? "exists" : "other_contact";
  const { error: insertError } = await db.from("crm_contact_points").insert({ organization_id: organizationId, contact_id: contactId, channel_type: "whatsapp", identifier: real, is_primary: false, verified: true });
  if (insertError) throw new Error(insertError.message);
  // The real number leads; the hidden id is kept as a secondary point.
  await db.from("crm_contact_points").update({ is_primary: false }).eq("organization_id", organizationId).eq("contact_id", contactId).eq("channel_type", "whatsapp").eq("identifier", hiddenDigits);
  await db.from("crm_contact_points").update({ is_primary: true }).eq("organization_id", organizationId).eq("contact_id", contactId).eq("channel_type", "whatsapp").eq("identifier", real);
  return "added";
}
