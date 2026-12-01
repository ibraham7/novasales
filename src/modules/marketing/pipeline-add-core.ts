/**
 * Adding discovered businesses to the sales pipeline (the «المراحل» board) as tickets in its FIRST stage. The ticket itself is
 * made by the CRM's own function (passed in), so its permissions, events and rules apply. A business on the stop list, already
 * moved, or whose number already has an open ticket is not added twice. The database is passed in.
 */
import { blockedPhones } from "./outbound-core.ts";

export const PIPELINE_SOURCE = "التسويق";
export type AddResult = { added: number; existing: number; already: number; blocked: number; notReady: number; failed: { name: string; error: string }[] };
type CreateTicket = (input: { stageId: string; name: string; phone?: string; title: string; notes: string }) => Promise<{ id: string }>;

const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "");

/** The first working stage (not «won» or «lost») of the default pipeline, or of the oldest one. */
export async function firstStageId(db: any, organizationId: string): Promise<string | null> {
  const { data: pipes, error } = await db.from("crm_pipelines").select("id,is_default,created_at").eq("organization_id", organizationId);
  if (error) throw new Error(error.message);
  const pipe = [...(pipes ?? [])].sort((a: any, b: any) => Number(b.is_default === true) - Number(a.is_default === true) || String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")))[0];
  if (!pipe) return null;
  const { data: stages, error: stageError } = await db.from("crm_pipeline_stages").select("id,ord,is_won,is_lost").eq("pipeline_id", pipe.id);
  if (stageError) throw new Error(stageError.message);
  const open = (stages ?? []).filter((s: any) => !s.is_won && !s.is_lost).sort((a: any, b: any) => (a.ord ?? 0) - (b.ord ?? 0));
  return open[0]?.id ?? null;
}

function ticketNotes(p: any): string {
  const lines = [`من التسويق${p.category ? ` · ${p.category}` : ""}`];
  if (p.address) lines.push(`العنوان: ${p.address}`);
  if (p.phone_raw || p.phone_e164) lines.push(`الهاتف: ${p.phone_raw ?? p.phone_e164}`);
  if (p.website) lines.push(`الموقع: ${p.website}`);
  if (p.emails?.length) lines.push(`البريد: ${p.emails.join("، ")}`);
  for (const s of Object.entries(p.socials ?? {})) lines.push(`${s[0]}: ${s[1]}`);
  if (p.site_whatsapp) lines.push(`واتساب الموقع: ${p.site_whatsapp}`);
  return lines.join("\n").slice(0, 1900);
}

export async function addProspectsToPipeline(db: any, organizationId: string, ids: string[], deps: { stageId: string; createTicket: CreateTicket }): Promise<AddResult> {
  const result: AddResult = { added: 0, existing: 0, already: 0, blocked: 0, notReady: 0, failed: [] };
  const { data, error } = await db
    .from("ob_prospects")
    .select("id,name,category,address,website,phone_raw,phone_e164,phone_kind,emails,socials,site_whatsapp,status,promoted_contact_id")
    .eq("organization_id", organizationId)
    .in("id", [...new Set(ids)]);
  if (error) throw new Error(error.message);
  const rows: any[] = data ?? [];
  const blocked = await blockedPhones(db, organizationId, rows.map((r) => r.phone_e164 ?? ""));
  const mark = (id: string, contactId: string | null) =>
    db.from("ob_prospects").update({ status: "converted", promoted_contact_id: contactId, updated_at: new Date().toISOString() }).eq("organization_id", organizationId).eq("id", id);

  for (const p of rows) {
    if (p.status === "opted_out" || (p.phone_e164 && blocked.has(p.phone_e164))) { result.blocked++; continue; }
    if (p.promoted_contact_id || p.status === "converted") { result.already++; continue; }
    if (p.status === "excluded" || p.status === "invalid") { result.notReady++; continue; }
    try {
      const phone = p.phone_kind === "landline" ? "" : digits(p.phone_e164);
      if (phone) {
        const { data: points } = await db.from("crm_contact_points").select("contact_id").eq("organization_id", organizationId).in("identifier", [phone, `+${phone}`]).limit(1);
        const contactId: string | undefined = points?.[0]?.contact_id;
        if (contactId) {
          const { data: open } = await db.from("opp_opportunities").select("id").eq("organization_id", organizationId).eq("contact_id", contactId).is("deleted_at", null).is("outcome", null).limit(1);
          if (open?.length) { await mark(p.id, contactId); result.existing++; continue; }
        }
      }
      const ticket = await deps.createTicket({ stageId: deps.stageId, name: p.name, ...(phone ? { phone } : {}), title: p.name, notes: ticketNotes(p) });
      const { data: made } = await db.from("opp_opportunities").select("contact_id").eq("id", ticket.id).eq("organization_id", organizationId).maybeSingle();
      await mark(p.id, made?.contact_id ?? null);
      result.added++;
    } catch (e) {
      result.failed.push({ name: p.name, error: e instanceof Error ? e.message : "تعذرت الإضافة" });
    }
  }
  return result;
}
