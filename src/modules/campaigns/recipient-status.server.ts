import { supabaseAdmin } from "@/integrations/supabase/client.server";

/**
 * The customer's phone can confirm a message before its recipient row carries the message id, and that confirmation then finds
 * nobody to mark. The chat message has it: copy it over right after the row is saved. Never undoes a sent message.
 */
export async function catchUpStatus(org: string, recipientId: string, externalId: string | null | undefined): Promise<void> {
  if (!externalId) return;
  const db = supabaseAdmin as any;
  try {
    const { data } = await db.from("msg_messages").select("status").eq("organization_id", org).eq("external_id", externalId).limit(5);
    const seen = ((data ?? []) as { status: string }[]).map((m) => m.status);
    const at = new Date().toISOString();
    const row = () => db.from("cmp_recipients");
    if (seen.includes("read")) await row().update({ status: "read", read_at: at }).eq("id", recipientId).eq("organization_id", org).in("status", ["sent", "delivered"]);
    else if (seen.includes("delivered")) await row().update({ status: "delivered", delivered_at: at }).eq("id", recipientId).eq("organization_id", org).in("status", ["sent"]);
  } catch (e) {
    console.warn("[campaigns] status not copied", e instanceof Error ? e.message : e);
  }
}
