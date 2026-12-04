/**
 * Importing a list of numbers (from Excel/CSV) as tickets in one stage. The ticket itself is made by the CRM's own function
 * (passed in), so permissions, events and rules apply. A number whose customer already has an OPEN ticket is left alone (no
 * duplicate); a customer that exists without an open ticket gets a new one. Nothing is sent to anyone. The database is passed in.
 */
export const IMPORT_MAX_ROWS = 200;
export type ImportRow = { phone: string; name: string | null };
export type ImportResult = { added: number; existing: number; failed: { phone: string; error: string }[] };
type CreateTicket = (input: { stageId: string; name: string; phone: string; title: string }) => Promise<{ id: string }>;

const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "");
const chunks = <T>(items: T[], size = 100) => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));

export async function importTickets(
  db: any,
  organizationId: string,
  rows: ImportRow[],
  deps: { stageId: string; createTicket: CreateTicket; setOwner?: (opportunityId: string) => Promise<void> },
): Promise<ImportResult> {
  const result: ImportResult = { added: 0, existing: 0, failed: [] };
  const seen = new Set<string>();
  const list = rows
    .map((r) => ({ phone: digits(r.phone), name: r.name?.trim() || null }))
    .filter((r) => r.phone.length >= 7 && r.phone.length <= 15 && !seen.has(r.phone) && (seen.add(r.phone), true))
    .slice(0, IMPORT_MAX_ROWS);

  // Which numbers already belong to a customer, and which of those customers have an open ticket.
  const contactOf = new Map<string, string>();
  for (const part of chunks(list.map((r) => r.phone))) {
    const { data, error } = await db.from("crm_contact_points").select("contact_id,identifier").eq("organization_id", organizationId).in("identifier", part.flatMap((p) => [p, `+${p}`]));
    if (error) throw new Error(error.message);
    for (const p of data ?? []) contactOf.set(digits(p.identifier), p.contact_id);
  }
  const withOpen = new Set<string>();
  for (const part of chunks([...new Set(contactOf.values())])) {
    const { data, error } = await db.from("opp_opportunities").select("contact_id").eq("organization_id", organizationId).in("contact_id", part).is("deleted_at", null).is("outcome", null);
    if (error) throw new Error(error.message);
    for (const o of data ?? []) withOpen.add(o.contact_id);
  }

  for (const r of list) {
    const contact = contactOf.get(r.phone);
    if (contact && withOpen.has(contact)) { result.existing++; continue; }
    try {
      const name = r.name ?? r.phone;
      const ticket = await deps.createTicket({ stageId: deps.stageId, name, phone: r.phone, title: name });
      if (deps.setOwner) await deps.setOwner(ticket.id);
      result.added++;
    } catch (e) {
      result.failed.push({ phone: r.phone, error: e instanceof Error ? e.message : "تعذرت الإضافة" });
    }
  }
  return result;
}
