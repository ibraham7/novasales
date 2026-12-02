/**
 * When the agent starts the conversation from their own number, the chat becomes a ticket (in the first stage, owned by that
 * agent) with the first message. Only a RECENT message counts: when a number is connected, WhatsApp can replay old messages
 * (history), and each of those must not open a ticket. The window is three days, not minutes: a number that was disconnected
 * for hours delivers what the agent wrote meanwhile only once it is back, and those chats must still become tickets.
 */
export const AGENT_START_WINDOW_MS = 3 * 24 * 60 * 60_000;

export function isFreshMessage(occurredAt: string | undefined | null, now: Date = new Date()): boolean {
  if (!occurredAt) return false;
  const at = new Date(occurredAt).getTime();
  if (!Number.isFinite(at)) return false;
  const age = now.getTime() - at;
  return age >= -5 * 60_000 && age <= AGENT_START_WINDOW_MS;
}
