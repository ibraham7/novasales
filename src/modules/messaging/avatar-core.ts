import { looksLikeHiddenId } from "../crm/phone-match";
/**
 * Customers' WhatsApp profile pictures. WhatsApp gives a temporary link; the picture is copied into our storage so it keeps
 * showing. Only WhatsApp/Meta picture hosts are fetched (never an address of someone else's choosing), at most 1.5 MB, images only.
 * The database, the storage and the network are passed in, so this is tested without any of them.
 */
export const AVATAR_BUCKET = "crm-files";
export const MAX_AVATAR_BYTES = 1_500_000;
export const RECHECK_DAYS = 14;
const HOSTS = [".whatsapp.net", ".whatsapp.com", ".fbcdn.net"];

export function isAllowedAvatarUrl(raw: string | null | undefined): boolean {
  try {
    const u = new URL(String(raw ?? ""));
    return u.protocol === "https:" && !u.username && !u.password && HOSTS.some((h) => u.hostname.toLowerCase().endsWith(h));
  } catch {
    return false;
  }
}

export const avatarPath = (organizationId: string, contactId: string) => `avatars/${organizationId}/${contactId}.jpg`;

export type AvatarStorage = {
  upload: (path: string, bytes: Uint8Array, contentType: string) => Promise<{ error?: { message: string } | null }>;
  signed: (paths: string[]) => Promise<{ path: string; url: string }[]>;
};
export type FetchBytes = (url: string) => Promise<{ ok: boolean; contentType: string; bytes: Uint8Array }>;

/** Copies the picture at `sourceUrl` into storage and records where; returns the storage path, or null when it was not usable. */
export async function storeAvatar(db: any, storage: AvatarStorage, fetchBytes: FetchBytes, input: { organizationId: string; contactId: string; sourceUrl: string; now?: Date }): Promise<string | null> {
  if (!isAllowedAvatarUrl(input.sourceUrl)) return null;
  const res = await fetchBytes(input.sourceUrl).catch(() => null);
  if (!res?.ok || !res.contentType.startsWith("image/") || res.bytes.length === 0 || res.bytes.length > MAX_AVATAR_BYTES) return null;
  const path = avatarPath(input.organizationId, input.contactId);
  const { error } = await storage.upload(path, res.bytes, res.contentType);
  if (error) return null;
  await db.from("crm_contacts").update({ avatar_path: path, avatar_checked_at: (input.now ?? new Date()).toISOString() }).eq("id", input.contactId).eq("organization_id", input.organizationId);
  return path;
}

/** Short-lived links for a list of stored pictures (one call). */
export async function signedAvatarMap(storage: AvatarStorage, paths: (string | null | undefined)[]): Promise<Map<string, string>> {
  const unique = [...new Set(paths.filter((p): p is string => !!p))];
  if (!unique.length) return new Map();
  const signed = await storage.signed(unique).catch(() => []);
  return new Map(signed.map((s) => [s.path, s.url]));
}

export type AvatarJobDeps = {
  /** The WhatsApp picture link for this number, from the account that talks with the customer; null when hidden or unavailable. */
  pictureUrl: (input: { organizationId: string; contactId: string; phone: string }) => Promise<string | null>;
  storage: AvatarStorage;
  fetchBytes: FetchBytes;
  now?: Date;
  limit?: number;
};

/** One round: a few customers whose picture was never asked for (or not for a while). Returns how many pictures were saved. */
export async function refreshDueAvatars(db: any, deps: AvatarJobDeps): Promise<{ checked: number; saved: number }> {
  const now = deps.now ?? new Date();
  const stale = new Date(now.getTime() - RECHECK_DAYS * 86_400_000).toISOString();
  const limit = deps.limit ?? 5;
  const missing = (error: any) => ["42703", "PGRST204"].includes(error?.code); // the SQL is not installed yet
  // Customers never asked about first, then the ones not asked about for a while.
  const never = await db.from("crm_contacts").select("id,organization_id,avatar_checked_at").is("avatar_checked_at", null).limit(limit);
  if (never.error) {
    if (missing(never.error)) return { checked: 0, saved: 0 };
    throw new Error(never.error.message);
  }
  const due: any[] = [...(never.data ?? [])];
  if (due.length < limit) {
    const old = await db.from("crm_contacts").select("id,organization_id,avatar_checked_at").lt("avatar_checked_at", stale).order("avatar_checked_at", { ascending: true }).limit(limit - due.length);
    if (old.error) throw new Error(old.error.message);
    due.push(...(old.data ?? []));
  }
  const out = { checked: 0, saved: 0 };
  for (const c of due) {
    out.checked++;
    if (await refreshContactAvatar(db, deps, c, now)) out.saved++;
  }
  return out;
}

/**
 * Which of a customer's WhatsApp ids to ask the picture for: their real number (the main one first), else their hidden id as a
 * full address (…@lid). A hidden id's bare digits are not a phone number: WhatsApp answers nothing for them.
 */
export function pictureAddress(points: { identifier: string | null; is_primary?: boolean | null }[]): string | null {
  const digits = (p: { identifier: string | null }) => String(p.identifier ?? "").split("@")[0].replace(/\D/g, "");
  const ordered = [...points].sort((a, b) => Number(!!b.is_primary) - Number(!!a.is_primary)).filter((p) => digits(p) && !/[a-zA-Z]/.test(String(p.identifier ?? "").split("@")[0]));
  const real = ordered.find((p) => !looksLikeHiddenId(digits(p)));
  if (real) return digits(real);
  const hidden = ordered[0];
  return hidden ? `${digits(hidden)}@lid` : null;
}

/** Asks WhatsApp for one customer's picture and saves it. A miss is retried after a day (not two weeks): it is often a passing failure. */
export async function refreshContactAvatar(db: any, deps: AvatarJobDeps, c: { id: string; organization_id: string }, now: Date = deps.now ?? new Date()): Promise<boolean> {
  const { data: points } = await db.from("crm_contact_points").select("identifier, is_primary").eq("organization_id", c.organization_id).eq("contact_id", c.id).eq("channel_type", "whatsapp");
  const phone = pictureAddress((points ?? []) as { identifier: string | null; is_primary?: boolean | null }[]);
  let saved = false;
  if (phone) {
    const url = await deps.pictureUrl({ organizationId: c.organization_id, contactId: c.id, phone }).catch(() => null);
    if (url) saved = !!(await storeAvatar(db, deps.storage, deps.fetchBytes, { organizationId: c.organization_id, contactId: c.id, sourceUrl: url, now }));
  }
  if (!saved) {
    const retryAt = new Date(now.getTime() - (RECHECK_DAYS - 1) * 86_400_000).toISOString();
    await db.from("crm_contacts").update({ avatar_checked_at: retryAt }).eq("id", c.id).eq("organization_id", c.organization_id);
  }
  return saved;
}
