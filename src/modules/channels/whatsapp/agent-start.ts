/**
 * When the agent starts the conversation from their own number, the chat becomes a ticket (in the first stage, owned by that
 * agent) with the first message. Only a FRESH message counts: when a number is connected, WhatsApp can replay old messages
 * (history), and each of those must not open a ticket.
 */
export const AGENT_START_WINDOW_MS = 15 * 60_000;

export function isFreshMessage(occurredAt: string | undefined | null, now: Date = new Date()): boolean {
  if (!occurredAt) return false;
  const at = new Date(occurredAt).getTime();
  if (!Number.isFinite(at)) return false;
  const age = now.getTime() - at;
  return age >= -5 * 60_000 && age <= AGENT_START_WINDOW_MS;
}
