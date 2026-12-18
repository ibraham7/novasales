// Server-only: the real storage, network and WhatsApp behind avatar-core.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { AVATAR_BUCKET, MAX_AVATAR_BYTES, refreshDueAvatars, signedAvatarMap, storeAvatar, type AvatarStorage, type FetchBytes } from "./avatar-core";

const db = supabaseAdmin as any;

export const avatarStorage: AvatarStorage = {
  upload: async (path, bytes, contentType) => {
    const { error } = await db.storage.from(AVATAR_BUCKET).upload(path, bytes, { contentType, upsert: true });
    return { error };
  },
  signed: async (paths) => {
    const { data } = await db.storage.from(AVATAR_BUCKET).createSignedUrls(paths, 3600);
    return ((data ?? []) as any[]).filter((d) => d.signedUrl && d.path).map((d) => ({ path: d.path as string, url: d.signedUrl as string }));
  },
};

export const fetchBytes: FetchBytes = async (url) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(url, { signal: controller.signal, redirect: "error" });
    const contentType = res.headers.get("content-type") ?? "";
    const length = Number(res.headers.get("content-length") ?? 0);
    if (!res.ok || length > MAX_AVATAR_BYTES) return { ok: false, contentType, bytes: new Uint8Array() };
    return { ok: res.ok, contentType, bytes: new Uint8Array(await res.arrayBuffer()) };
  } finally {
    clearTimeout(timer);
  }
};

/** Signed links for stored pictures, by path. */
export const signedAvatars = (paths: (string | null | undefined)[]) => signedAvatarMap(avatarStorage, paths);

/** Saves a customer's picture right away (after we just read it from WhatsApp). Never throws. */
export async function saveAvatarFromUrl(organizationId: string, contactId: string, sourceUrl: string): Promise<void> {
  await storeAvatar(db, avatarStorage, fetchBytes, { organizationId, contactId, sourceUrl }).catch(() => null);
}

async function pictureUrlFor({ organizationId, phone }: { organizationId: string; phone: string }): Promise<string | null> {
  const { opGetProfilePicture } = await import("@/modules/channels/whatsapp/channel-ops.server");
  // First the account that already talks with this customer, then any other connected account of the organization.
  const { data: sessions } = await db.from("msg_sessions").select("channel_account_id").eq("organization_id", organizationId).like("peer_identifier", `${phone.split("@")[0]}@%`).not("channel_account_id", "is", null).order("last_message_at", { ascending: false, nullsFirst: false }).limit(3);
  const ids: string[] = [...new Set<string>((sessions ?? []).map((s: any) => s.channel_account_id))];
  const { data: others } = await db.from("msg_channel_accounts").select("id").eq("organization_id", organizationId).eq("status", "connected").limit(5);
  for (const o of others ?? []) if (!ids.includes(o.id)) ids.push(o.id);
  for (const id of ids) {
    const { data: acc } = await db.from("msg_channel_accounts").select("id,status").eq("id", id).eq("organization_id", organizationId).maybeSingle();
    if (acc?.status !== "connected") continue;
    const url = await opGetProfilePicture(acc.id, phone);
    if (url) return url;
  }
  console.info(`[avatar] no picture for ...${phone.split("@")[0].slice(-4)}${phone.includes("@lid") ? " (hidden id)" : ""} (hidden by the customer, or no connected account could read it)`);
  return null;
}

const avatarDeps = () => ({ storage: avatarStorage, fetchBytes, pictureUrl: pictureUrlFor });

/** The worker's round: a few customers at a time, from the account that already talks with them. */
export async function tickAvatars(): Promise<{ saved: number }> {
  const r = await refreshDueAvatars(db, avatarDeps());
  return { saved: r.saved };
}

const lastAsked = new Map<string, number>();
const ASK_AGAIN_MS = 15 * 60_000;

/** Customers shown on screen without a picture: ask WhatsApp for a few of them now, in the background (never slows the page, never throws). */
export function requestMissingAvatars(organizationId: string, contactIds: (string | null | undefined)[], max = 3): void {
  const now = Date.now();
  const todo = [...new Set(contactIds.filter((x): x is string => !!x))].filter((id) => now - (lastAsked.get(id) ?? 0) > ASK_AGAIN_MS).slice(0, max);
  if (!todo.length) return;
  for (const id of todo) lastAsked.set(id, now);
  if (lastAsked.size > 5000) lastAsked.clear();
  void (async () => {
    const { refreshContactAvatar } = await import("./avatar-core");
    for (const id of todo) await refreshContactAvatar(db, avatarDeps(), { id, organization_id: organizationId }).catch(() => false);
  })().catch(() => null);
}
