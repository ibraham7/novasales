/**
 * Customers by pipeline stage: tickets that have stayed in their stage for at least N days (0 = everyone), one row per customer
 * (the longest wait). A ticket that is won or lost counts only in the stages made for that. Pure: rows in, rows out.
 */
const DAY = 86_400_000;

/**
 * A stage whose customers are finished: marked won or lost, or only named so. Many pipelines were made by hand, and the mark
 * cannot be set there, so «ربح» or «مهمل» would otherwise count as open and get an offer.
 */
const CLOSED_WORDS = /^(و?ال)?(ربح|رابح|رابحة|فوز|فاز|خسارة|خساره|خسر|خاسر|خاسرة|مهمل|مهملة|مهمله|مهملين|won|lost)$/i;
export const isClosedStage = (s: { name?: string | null; is_won?: boolean | null; is_lost?: boolean | null }): boolean =>
  !!s.is_won || !!s.is_lost || String(s.name ?? "").split(/[^\p{L}]+/u).some((word) => CLOSED_WORDS.test(word));

export type StuckTicket = { contactId: string; opportunityId: string; stageId: string | null; days: number };

export function stuckTickets(opps: any[], now: Date, minDays: number, closedStages: Set<string> = new Set()): StuckTicket[] {
  const best = new Map<string, StuckTicket>();
  for (const o of opps) {
    if (o.deleted_at || !o.contact_id || (o.outcome && !closedStages.has(o.stage_id))) continue;
    const entered = o.stage_entered_at ?? o.updated_at ?? o.opened_at ?? null;
    if (!entered) continue;
    const days = Math.max(0, Math.floor((now.getTime() - new Date(entered).getTime()) / DAY));
    if (days < minDays) continue;
    const have = best.get(o.contact_id);
    if (!have || days > have.days) best.set(o.contact_id, { contactId: o.contact_id, opportunityId: o.id, stageId: o.stage_id ?? null, days });
  }
  return [...best.values()].sort((a, b) => b.days - a.days);
}
