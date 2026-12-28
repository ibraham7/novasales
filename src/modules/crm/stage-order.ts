/** The order of the stages on the board: who may change it, and what a new order means. Pure, so the page and the server share it. */

type Access = { isSuperAdmin?: boolean; roleKeys?: string[] };
type Stage = { id: string; name: string; is_won?: boolean | null; is_lost?: boolean | null };

/** The platform's super admin, and the organization's owner and general supervisor. */
const ORDERING_ROLES = ["owner", "org_owner", "supervisor"];
export const canOrderStages = (access: Access | null | undefined): boolean =>
  access?.isSuperAdmin === true || (access?.roleKeys ?? []).some((role) => ORDERING_ROLES.includes(role));

const isOpen = (s: Stage) => !s.is_won && !s.is_lost;
// The first two places do a job: a new customer's ticket starts in the first stage, and moves to the second after the agent's first message.
const closedAtStart = (stages: Stage[]) => stages.slice(0, Math.min(2, stages.filter(isOpen).length)).filter((s) => !isOpen(s)).length;

/** Why this order cannot be used, or null. An order that was already wrong may still be improved. */
export function stageOrderProblem(before: Stage[], after: Stage[]): string | null {
  return closedAtStart(after) > closedAtStart(before)
    ? "أول مرحلتين للزبائن الجدد، فلا يمكن وضع مرحلة فوز أو خسارة فيهما"
    : null;
}

/** What changes for new customers with this order, to be confirmed first; null when nothing does. */
export function stageOrderEffect(before: Stage[], after: Stage[]): string | null {
  const [oldFirst, oldSecond] = before.filter(isOpen);
  const [first, second] = after.filter(isOpen);
  const lines: string[] = [];
  if (first && first.id !== oldFirst?.id) lines.push(`كل زبون جديد سينزل في «${first.name}» بدل «${oldFirst?.name ?? ""}».`);
  if (second && (second.id !== oldSecond?.id || lines.length)) lines.push(`بعد أول رسالة من المندوب تنتقل التذكرة من «${first!.name}» إلى «${second.name}».`);
  return lines.length ? lines.join("\n") : null;
}
