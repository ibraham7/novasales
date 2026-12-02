/**
 * Chats that exist but have no ticket (so a rep, who only sees their own tickets, never sees them). Normally a message opens
 * the ticket the moment it arrives; this picks out the chats where that did not happen (a message that arrived late, a failed
 * save) so a periodic job can open them. Pure: rows in, rows out.
 */
export type RecentSession = {
  id: string;
  organization_id?: string | null;
  channel_account_id: string | null;
  peer_identifier: string | null;
  last_message_at: string | null;
};

/** WhatsApp chats: a normal number («…@s.whatsapp.net») or a hidden id («…@lid»). Instagram and others are left alone. */
export const isWhatsappPeer = (peer: string | null | undefined) => /@(s\.whatsapp\.net|lid)$/i.test(String(peer ?? ""));

/** The digits before the «@» of a chat id. */
export const peerDigits = (peer: string) => peer.split("@")[0] ?? "";

/** The recent WhatsApp chats that belong to a connected account and are not linked to any ticket yet, newest first. */
export function chatsWithoutTicket(sessions: RecentSession[], linkedSessionIds: Set<string>): RecentSession[] {
  return sessions
    .filter((s) => s.channel_account_id && isWhatsappPeer(s.peer_identifier) && !linkedSessionIds.has(s.id))
    .sort((a, b) => String(b.last_message_at ?? "").localeCompare(String(a.last_message_at ?? "")));
}
