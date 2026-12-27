import { addAds, type AdSource } from "@/modules/messaging/ad-source";

/** Keeps on a ticket which ads its customer came from. A failure is only logged: it must never stop a message. */
export async function addTicketAds(db: any, organizationId: string, opportunityId: string, ads: AdSource[]): Promise<void> {
  if (!ads.length) return;
  try {
    const { data: opp, error } = await db.from("opp_opportunities").select("custom_fields").eq("id", opportunityId).eq("organization_id", organizationId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!opp) return;
    const fields = (opp.custom_fields ?? {}) as Record<string, unknown>;
    const before = Array.isArray(fields.ads) ? fields.ads.length : 0;
    const next = addAds(fields.ads, ads);
    if (next.length === before) return;
    const { error: saveError } = await db.from("opp_opportunities").update({ custom_fields: { ...fields, ads: next } }).eq("id", opportunityId).eq("organization_id", organizationId);
    if (saveError) throw new Error(saveError.message);
  } catch (e) {
    console.warn("[ads] ticket ad not saved", e instanceof Error ? e.message : e);
  }
}

export async function addChatAd(db: any, organizationId: string, sessionId: string, ad: AdSource): Promise<void> {
  const { data: link } = await db.from("crm_opportunity_sessions").select("opportunity_id").eq("organization_id", organizationId).eq("session_ref", sessionId).maybeSingle();
  if (link?.opportunity_id) await addTicketAds(db, organizationId, link.opportunity_id, [ad]);
}
