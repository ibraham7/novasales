/**
 * When the phone owner reads a customer message on their phone, the counter may be cleared only if that was the LATEST
 * incoming message of the chat. Reading an older one says nothing about the newer messages.
 */
export function shouldClearOnPhoneRead(input: { readMessageId: string; latestInboundId: string | null }): boolean {
  return Boolean(input.latestInboundId) && input.latestInboundId === input.readMessageId;
}
