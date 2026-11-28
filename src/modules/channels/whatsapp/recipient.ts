/**
 * Where to send to a chat. A normal chat is answered at its phone number. A chat whose customer
 * reached us from a hidden WhatsApp id (…@lid, which holds no phone number) must be answered at that
 * full id; sending to its digits alone makes WhatsApp reject the message (HTTP 400 «Bad Request»).
 */
export function sendTarget(peer: unknown): string {
  const id = String(peer ?? "").trim();
  if (/@lid$/i.test(id)) return id;
  return id.split("@")[0] ?? "";
}

/**
 * Where an automatic message to a customer goes. The customer's saved number may really be a hidden id (a chat that started
 * from «…@lid» is saved under those digits): when this account has such a chat, the message goes to the full hidden id, exactly
 * like a reply typed in the chat. Otherwise it goes to the phone number. `jid` is the chat's peer id, `number` what the provider is given.
 */
export function automaticTarget(digits: string, hasHiddenChat: boolean): { jid: string; number: string } {
  return hasHiddenChat ? { jid: `${digits}@lid`, number: `${digits}@lid` } : { jid: `${digits}@s.whatsapp.net`, number: digits };
}
