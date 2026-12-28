/**
 * A campaign that sends from several numbers: which number writes to which customer. Every customer gets the message from the
 * number they already talk to, so nobody ends up with a second chat with another agent. Pure, so it is tested without a database.
 */
export type SenderAccount = { id: string; ownerUserId: string | null };
export type CustomerChat = { contactId: string; accountId: string; at: string | null };

export type SenderChoice = { accountId: string; why: "chat" | "agent" | "shared" };

export function chooseSenders(
  contactIds: string[],
  accounts: SenderAccount[],
  chats: CustomerChat[],
  /** The agent of the customer's open ticket. */
  agentOf: Map<string, string>,
): Map<string, SenderChoice> {
  const chosen = new Set(accounts.map((a) => a.id));
  const ownerOf = new Map(accounts.map((a) => [a.id, a.ownerUserId]));
  const talksTo = new Map<string, CustomerChat[]>();
  for (const chat of chats) if (chosen.has(chat.accountId)) talksTo.set(chat.contactId, [...(talksTo.get(chat.contactId) ?? []), chat]);
  const out = new Map<string, SenderChoice>();
  let turn = 0;
  for (const id of contactIds) {
    const agent = agentOf.get(id);
    const own = (talksTo.get(id) ?? []).sort((a, b) => String(b.at ?? "").localeCompare(String(a.at ?? "")));
    // Chats with several of the numbers: the one of the agent who has the ticket, else the latest one.
    const chat = own.find((c) => agent && ownerOf.get(c.accountId) === agent) ?? own[0];
    const agentNumber = agent ? accounts.find((a) => a.ownerUserId === agent) : undefined;
    if (chat) out.set(id, { accountId: chat.accountId, why: "chat" });
    else if (agentNumber) out.set(id, { accountId: agentNumber.id, why: "agent" });
    else if (accounts.length) out.set(id, { accountId: accounts[turn++ % accounts.length]!.id, why: "shared" });
  }
  return out;
}

/** The numbers a campaign sends from; one number is the usual campaign and works as it always did. */
export function senderIds(campaign: { channel_account_id: string; audience_filter?: any }): string[] {
  const several = campaign.audience_filter?.send_from;
  return Array.isArray(several) && several.length > 1 ? several : [campaign.channel_account_id];
}

/** Takes turns between the numbers, so the messages of one minute are spread over all of them. */
export function takeTurns<T>(lists: T[][], limit: number): T[] {
  const out: T[] = [];
  for (let i = 0; out.length < limit && lists.some((l) => i < l.length); i++)
    for (const list of lists) if (i < list.length && out.length < limit) out.push(list[i]!);
  return out;
}
