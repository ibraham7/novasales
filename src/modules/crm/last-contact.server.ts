// Every row of a query, a page at a time (the database returns at most 1000 per read).
export async function readPages(page: () => any): Promise<any[]> {
  const out: any[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await page().order("id").range(offset, offset + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if ((data ?? []).length < 1000) return out;
  }
}

/** When each ticket's customer last wrote or was written to: the latest message over all the ticket's chats. */
export async function lastContactByTicket(db: any, organizationId: string): Promise<Map<string, string>> {
  const [links, sessions] = await Promise.all([
    readPages(() => db.from("crm_opportunity_sessions").select("opportunity_id,session_ref").eq("organization_id", organizationId)),
    readPages(() => db.from("msg_sessions").select("id,last_message_at").eq("organization_id", organizationId)),
  ]);
  const at = new Map<string, string>(sessions.filter((s) => s.last_message_at).map((s) => [s.id, s.last_message_at]));
  const last = new Map<string, string>();
  for (const l of links) {
    const time = at.get(l.session_ref);
    const had = last.get(l.opportunity_id);
    if (time && (!had || Date.parse(time) > Date.parse(had))) last.set(l.opportunity_id, time);
  }
  return last;
}
