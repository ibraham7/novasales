/**
 * One phone number = one record, however often it is linked.
 *
 * When a number is logged out and linked again through a NEW session, it used to become a second number: its old chats stayed
 * on the dead record (replies from them failed) and the warning never went away. Now the phone number is kept on the record,
 * and as soon as a session connects, an older disconnected record of the same number in the same organization takes the new
 * link over, with all its chats, departments and campaigns (database routine `wa_join_numbers`, one transaction).
 *
 * The database is passed in (tested with a fake).
 */
type Db = any;

/** A deleted number: hidden everywhere, but its chats are kept for when the same number comes back. */
export const REMOVED = "removed";

export function phoneDigits(value: unknown): string | null {
  const digits = typeof value === "string" ? (value.split("@")[0] ?? "").split(":")[0]!.replace(/\D/g, "") : "";
  return digits.length >= 7 ? digits : null;
}

export type JoinTools = {
  /** Is this record's session really still linked? Asked unless our own record says it is unlinked or deleted. */
  isAlive: (accountId: string) => Promise<boolean>;
  /** A sales agent who linked the number becomes its owner; a manager who linked it for someone does not. */
  isAgent: (userId: string) => Promise<boolean>;
  forget: (accountId: string) => void;
};

/** Called when `accountId` is connected as `phone`. Returns the record that holds the number from now on. */
export async function rejoinSameNumber(db: Db, orgId: string, accountId: string, phone: string | null, tools: JoinTools): Promise<{ accountId: string; rejoined: boolean }> {
  const same = { accountId, rejoined: false };
  if (!phone) return same;
  const { data: rows, error } = await db.from("msg_channel_accounts").select("id,status,meta,owner_user_id,created_at").eq("organization_id", orgId);
  if (error) throw new Error(error.message);
  const all = (rows ?? []) as { id: string; status: string; meta: Record<string, unknown> | null; owner_user_id: string | null; created_at: string }[];
  const live = all.find((a) => a.id === accountId);
  if (!live) {
    // Two checks ran together (the engine's notice and the open linking screen): the other one has already joined it.
    const taken = recordAfterJoin(all, accountId);
    return taken ? { accountId: taken, rejoined: true } : same;
  }
  if (live.meta?.phone !== phone) {
    const { error: saveError } = await db.from("msg_channel_accounts").update({ meta: { ...(live.meta ?? {}), phone } }).eq("id", accountId).eq("organization_id", orgId);
    if (saveError) throw new Error(saveError.message);
  }

  const old: typeof all = [];
  for (const a of all) {
    if (a.id === accountId || a.meta?.phone !== phone) continue;
    if (a.status === "disconnected" || a.status === REMOVED || !(await tools.isAlive(a.id))) old.push(a);
  }
  if (!old.length) return same;
  old.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));

  const keep = old[0]!;
  const newOwner = live.owner_user_id && live.owner_user_id !== keep.owner_user_id && (await tools.isAgent(live.owner_user_id)) ? live.owner_user_id : null;
  let current = accountId;
  for (const [drop, takeLink] of [[accountId, true], ...old.slice(1).map((a) => [a.id, false])] as [string, boolean][]) {
    const { data, error: joinError } = await db.rpc("wa_join_numbers", { p_org: orgId, p_keep: keep.id, p_drop: drop, p_take_link: takeLink, p_owner: takeLink ? newOwner : null });
    if (joinError) {
      // Nothing was changed (one transaction): the number works as a separate record, as before.
      console.error("[same-number] could not join the two records (was the SQL file 20270101120000_same_number_relink.sql run?)", joinError.message);
      break;
    }
    tools.forget(drop);
    tools.forget(keep.id);
    current = keep.id;
    console.log(`[same-number] record ${drop} joined into ${keep.id}`, JSON.stringify(data ?? {}));
  }
  return { accountId: current, rejoined: current !== accountId };
}

/** The record that took over `accountId`, for a screen that still asks about the session it opened. */
export function recordAfterJoin(rows: { id: string; meta: Record<string, unknown> | null }[], accountId: string): string | null {
  return rows.find((a) => Array.isArray(a.meta?.joined) && (a.meta.joined as unknown[]).includes(accountId))?.id ?? null;
}

/** The engine answered that it does not know this session (as opposed to not answering at all). */
export const isSessionGone = (e: unknown) => /does not exist|not found|\b404\b/i.test(e instanceof Error ? e.message : String(e));

/** «connecting» is a short drop of a live session, unless a QR code is waiting to be scanned: then it was logged out. */
export const stillLinked = (state: string, qrWaiting: boolean) => state !== "disconnected" && !(state === "connecting" && qrWaiting);

/**
 * Takes a number off the site. Deleting its row would delete its chats and messages with it, so a number that was ever linked
 * (or has chats) is only hidden; when the same number is linked again, it goes back to this record.
 */
export async function removeNumber(db: Db, orgId: string, accountId: string): Promise<{ kept: boolean }> {
  const [{ data: acc, error: readError }, { count, error: countError }] = await Promise.all([
    db.from("msg_channel_accounts").select("meta").eq("id", accountId).eq("organization_id", orgId).maybeSingle(),
    db.from("msg_sessions").select("id", { count: "exact", head: true }).eq("channel_account_id", accountId),
  ]);
  if (readError || countError) throw new Error((readError ?? countError).message);
  if (!acc) throw new Error("جلسة غير موجودة");
  if (!count && !acc.meta?.phone) {
    const { error } = await db.from("msg_channel_accounts").delete().eq("id", accountId).eq("organization_id", orgId);
    if (!error) return { kept: false };
    // Something else still needs it (a campaign): keep it, hidden.
    if (error.code !== "23503") throw new Error(error.message);
  }
  const { error } = await db.from("msg_channel_accounts").update({ status: REMOVED }).eq("id", accountId).eq("organization_id", orgId);
  if (error) throw new Error(error.message);
  return { kept: true };
}
