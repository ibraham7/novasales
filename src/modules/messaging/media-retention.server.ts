/**
 * Videos WE sent are removed from storage after a few days to save space (what a customer sends is never touched).
 * The message stays in the chat; it just no longer has a playable file.
 */
export const OUTBOUND_VIDEO_KEEP_DAYS = 7;
let lastRun = 0;

export async function purgeOldOutboundVideos(now = Date.now(), force = false): Promise<{ removed: number }> {
  if (!force && now - lastRun < 60 * 60 * 1000) return { removed: 0 };
  lastRun = now;
  const { supabaseAdmin } = await import("@/platform/workspace/workspace.server");
  const db = supabaseAdmin as any;
  const cutoff = new Date(now - OUTBOUND_VIDEO_KEEP_DAYS * 86_400_000).toISOString();
  const { data: rows, error } = await db
    .from("msg_messages")
    .select("id, media_url, media_meta")
    .eq("direction", "outbound")
    .eq("message_type", "video")
    .like("media_url", "crm-files/chat-media/%")
    .lt("created_at", cutoff)
    .order("created_at", { ascending: true })
    .limit(100);
  if (error) throw new Error(error.message);
  let removed = 0;
  for (const m of (rows ?? []) as any[]) {
    const path = String(m.media_url).replace(/^crm-files\//, "");
    const { error: rmErr } = await db.storage.from("crm-files").remove([path]);
    if (rmErr) continue;
    await db
      .from("msg_messages")
      .update({ media_url: null, media_meta: { ...(m.media_meta ?? {}), expired: true } })
      .eq("id", m.id);
    removed++;
  }
  return { removed };
}
