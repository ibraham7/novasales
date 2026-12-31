/** The chat list's own rules (pure): which chats a filter shows, and that pinned chats stay on top. */
export type ChatMeta = { pinned: boolean; muted: boolean; markedUnread: boolean; labelIds: string[] };
export type ChatMetaMap = Record<string, ChatMeta | undefined>;
export type ListFilter = "all" | "unread" | `label:${string}`;

export function passesFilter(chat: { id: string; unread_count?: number | null }, meta: ChatMetaMap, filter: ListFilter): boolean {
  const mine = meta[chat.id];
  if (filter === "unread") return Number(chat.unread_count ?? 0) > 0 || !!mine?.markedUnread;
  if (filter.startsWith("label:")) return !!mine?.labelIds.includes(filter.slice(6));
  return true;
}

/** Pinned chats first; everything else keeps its order. */
export function pinnedFirst<T extends { id: string }>(chats: T[], meta: ChatMetaMap): T[] {
  return [...chats].sort((a, b) => Number(!!meta[b.id]?.pinned) - Number(!!meta[a.id]?.pinned));
}

type Listed = { id: string; unread_count?: number | null; owner_agent_id: string | null; owner_name: string | null };
export type ChatCounts = {
  total: number;
  unreadChats: number;
  unreadMessages: number;
  owners: { id: string; name: string | null; count: number }[];
  labels: Record<string, number>;
};

/**
 * One screenful of the list: the filter and the order are applied to every chat this person may see, and only then is it cut to `limit`.
 * The numbers on the page count all of them, not only the ones sent. `owner`: an agent's id, "none" for unassigned chats, or "all".
 */
export function listPage<T extends Listed>(chats: T[], meta: ChatMetaMap, want: { filter: ListFilter; owner: string; limit: number }): { rows: T[]; matching: number; counts: ChatCounts } {
  // A chat with two tickets comes twice; it is one chat.
  const seen = new Set<string>();
  const all = chats.filter((c) => !seen.has(c.id) && !!seen.add(c.id));
  const counts: ChatCounts = { total: all.length, unreadChats: 0, unreadMessages: 0, owners: [], labels: {} };
  const owners = new Map<string, ChatCounts["owners"][number]>();
  for (const c of all) {
    if (passesFilter(c, meta, "unread")) counts.unreadChats++;
    counts.unreadMessages += Number(c.unread_count ?? 0);
    for (const label of meta[c.id]?.labelIds ?? []) counts.labels[label] = (counts.labels[label] ?? 0) + 1;
    const id = c.owner_agent_id ?? "none";
    const owner = owners.get(id) ?? { id, name: c.owner_name, count: 0 };
    owner.count++;
    owners.set(id, owner);
  }
  counts.owners = [...owners.values()];
  const matching = all.filter((c) => passesFilter(c, meta, want.filter) && (want.owner === "all" || (c.owner_agent_id ?? "none") === want.owner));
  return { rows: pinnedFirst(matching, meta).slice(0, want.limit), matching: matching.length, counts };
}
