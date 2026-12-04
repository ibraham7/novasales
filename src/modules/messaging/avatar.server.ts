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

/** The worker's round: a few customers at a time, from the account that already talks with them. */
export async function tickAvatars(): Promise<{ saved: number }> {
  const { opGetProfilePicture } = await import("@/modules/channels/whatsapp/channel-ops.server");
  const r = await refreshDueAvatars(db, {
    storage: avatarStorage,
    fetchBytes,
    pictureUrl: async ({ organizationId, phone }) => {
      const { data: sessions } = await db.from("msg_sessions").select("channel_account_id").eq("organization_id", organizationId).like("peer_identifier", `${phone}@%`).not("channel_account_id", "is", null).order("last_message_at", { ascending: false, nullsFirst: false }).limit(3);
      for (const s of sessions ?? []) {
        const { data: acc } = await db.from("msg_channel_accounts").select("id,status").eq("id", s.channel_account_id).eq("organization_id", organizationId).maybeSingle();
        if (acc?.status !== "connected") continue;
        const url = await opGetProfilePicture(acc.id, phone);
        if (url) return url;
      }
      return null;
    },
  });
  return { saved: r.saved };
}
