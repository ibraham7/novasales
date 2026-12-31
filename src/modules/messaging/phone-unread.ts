type Last = { key: { id: string; remoteJid: string; fromMe: boolean }; at: number };

/** The chat's last message that is really on WhatsApp (no internal note, nothing failed or deleted), or null. */
export async function lastOnWhatsApp(db: any, organizationId: string, session: { id: string; peer_identifier: string }): Promise<Last | null> {
  const { data, error } = await db
    .from("msg_messages")
    .select("external_id, direction, status, is_internal, created_at")
    .eq("organization_id", organizationId)
    .eq("session_id", session.id)
    .not("external_id", "is", null)
    .order("created_at", { ascending: false })
    .limit(10);
  if (error) throw new Error(error.message);
  const last = (data ?? []).find((m: any) => m.external_id && !m.is_internal && m.status !== "failed" && m.status !== "deleted");
  if (!last) return null;
  return { key: { id: last.external_id, remoteJid: session.peer_identifier, fromMe: last.direction === "outbound" }, at: Math.floor(new Date(last.created_at).getTime() / 1000) };
}
