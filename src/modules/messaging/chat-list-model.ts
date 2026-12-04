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
