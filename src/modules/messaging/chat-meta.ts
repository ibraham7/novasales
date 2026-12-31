const MISSING = new Set(["42P01", "PGRST205"]);

/** One person's lists and their own settings for each chat. Used for the page's marks, and by the chat list to filter and count. */
export async function loadMyChatMeta(db: any, organizationId: string, userId: string) {
  const [labels, state] = await Promise.all([
    db.from("chat_labels").select("id,name,color").eq("organization_id", organizationId).eq("owner_user_id", userId).order("created_at", { ascending: true }),
    db.from("chat_user_state").select("session_id,pinned_at,muted,marked_unread").eq("organization_id", organizationId).eq("user_id", userId),
  ]);
  for (const r of [labels, state]) if (r.error) {
    if (MISSING.has(r.error.code)) return { installed: false, labels: [] as any[], chats: {} as Record<string, any> };
    throw new Error(r.error.message);
  }
  const ids = (labels.data ?? []).map((l: any) => l.id as string);
  const { data: links, error: linkError } = ids.length ? await db.from("chat_label_links").select("label_id,session_id").in("label_id", ids) : { data: [], error: null };
  if (linkError) throw new Error(linkError.message);
  const chats: Record<string, { pinned: boolean; muted: boolean; markedUnread: boolean; labelIds: string[] }> = {};
  const slot = (id: string) => (chats[id] ??= { pinned: false, muted: false, markedUnread: false, labelIds: [] });
  for (const s of state.data ?? []) Object.assign(slot(s.session_id), { pinned: !!s.pinned_at, muted: s.muted === true, markedUnread: s.marked_unread === true });
  for (const l of links ?? []) slot(l.session_id).labelIds.push(l.label_id);
  return { installed: true, labels: (labels.data ?? []) as { id: string; name: string; color: string }[], chats };
}
