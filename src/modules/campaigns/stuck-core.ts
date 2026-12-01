/**
 * «Stuck in a stage»: open tickets that have stayed in one stage for at least N days, one row per customer (the longest wait).
 * Pure: rows in, rows out.
 */
const DAY = 86_400_000;

export type StuckTicket = { contactId: string; opportunityId: string; days: number };

export function stuckTickets(opps: any[], now: Date, minDays: number): StuckTicket[] {
  const best = new Map<string, StuckTicket>();
  for (const o of opps) {
    if (o.deleted_at || o.outcome || !o.contact_id) continue;
    const entered = o.stage_entered_at ?? o.updated_at ?? o.opened_at ?? null;
    if (!entered) continue;
    const days = Math.floor((now.getTime() - new Date(entered).getTime()) / DAY);
    if (days < minDays) continue;
    const have = best.get(o.contact_id);
    if (!have || days > have.days) best.set(o.contact_id, { contactId: o.contact_id, opportunityId: o.id, days });
  }
  return [...best.values()].sort((a, b) => b.days - a.days);
}
