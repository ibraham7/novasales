// Server-only helper for Evolution API. Never import from client code.
// Filename `.server.ts` blocks client bundling.

const jsonHeaders = (apiKey: string) => ({
  "Content-Type": "application/json",
  apikey: apiKey,
});

function getConfig() {
  const url = process.env.EVOLUTION_API_URL;
  const key = process.env.EVOLUTION_API_KEY;
  if (!url || !key) {
    throw new Error(
      "Evolution API غير مُهيأ. يرجى إضافة EVOLUTION_API_URL و EVOLUTION_API_KEY في الأسرار."
    );
  }
  return { url: url.replace(/\/$/, ""), key };
}

/** The reason inside Evolution's error body, wherever this version puts it (message, response.message, output.payload.message, error). */
export function providerReason(body: unknown): string | null {
  const text = (v: unknown): string | null => {
    if (typeof v === "string") return v.trim() || null;
    if (Array.isArray(v)) return v.map((x) => text(x)).filter(Boolean).join("؛ ") || null;
    if (v && typeof v === "object") {
      const o = v as any;
      // Evolution answers «Bad Request» with the numbers it could not find on WhatsApp.
      if (o.exists === false) return `الرقم ${String(o.number ?? o.jid ?? "").split("@")[0]} غير مسجّل على واتساب`;
      return text(o.message) ?? text(o.error);
    }
    return null;
  };
  if (!body || typeof body !== "object") return typeof body === "string" ? text(body)?.slice(0, 200) ?? null : null;
  const b = body as any;
  return (text(b.response?.message) ?? text(b.output?.payload?.message) ?? text(b.message) ?? text(b.error) ?? text(b.response) ?? null)?.slice(0, 300) ?? null;
}

const DEFAULT_TIMEOUT_MS = 8000;
/** Evolution fetches the file and uploads it to WhatsApp before it answers: seconds for a photo, longer for a video. */
const MEDIA_TIMEOUT_MS = 90_000;
/** For evoFetch's `attempt`: no second try. After a timeout the file may have been sent, and a retry would send it twice. */
const NO_RETRY = 1;

async function evoFetch(path: string, init: RequestInit = {}, attempt = 0, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<unknown> {
  const { url, key } = getConfig();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(`${url}${path}`, {
      ...init,
      signal: controller.signal,
      headers: { ...jsonHeaders(key), ...(init.headers as Record<string, string> | undefined) },
    });
  } catch (e) {
    clearTimeout(timer);
    // One retry for timeouts / transient network failures (weak networks).
    if (attempt < 1) return evoFetch(path, init, attempt + 1, timeoutMs);
    throw new Error(
      (e as Error)?.name === "AbortError"
        ? "Evolution API لم يستجب في الوقت المحدد"
        : ((e as Error)?.message ?? "Evolution API غير متاح"),
    );
  }
  clearTimeout(timer);
  const text = await res.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  if (!res.ok) {
    if (res.status >= 500 && attempt < 1) return evoFetch(path, init, attempt + 1, timeoutMs);
    const reason = providerReason(body);
    throw new Error(reason ? `Evolution API خطأ ${res.status}: ${reason}` : `Evolution API خطأ ${res.status}`);
  }
  return body;
}

export async function createInstance(name: string, webhookUrl?: string) {
  return evoFetch("/instance/create", {
    method: "POST",
    body: JSON.stringify({
      instanceName: name,
      qrcode: true,
      integration: "WHATSAPP-BAILEYS",
      ...(webhookUrl
        ? {
            webhook: {
              url: webhookUrl,
              webhook_by_events: false,
              events: ["MESSAGES_UPSERT", "MESSAGES_UPDATE", "CHATS_UPDATE", "CONNECTION_UPDATE", "QRCODE_UPDATED"],
            },
          }
        : {}),
    }),
  });
}

export async function connectInstance(name: string) {
  return evoFetch(`/instance/connect/${encodeURIComponent(name)}`);
}

export async function fetchInstanceStatus(name: string) {
  return evoFetch(`/instance/connectionState/${encodeURIComponent(name)}`);
}

export async function logoutInstance(name: string) {
  return evoFetch(`/instance/logout/${encodeURIComponent(name)}`, { method: "DELETE" });
}

export async function deleteInstance(name: string) {
  return evoFetch(`/instance/delete/${encodeURIComponent(name)}`, { method: "DELETE" });
}

export type QuotedRef = {
  key: { id: string; remoteJid: string; fromMe: boolean; participant?: string };
  message: Record<string, unknown>;
};

export async function sendText(
  instance: string,
  number: string,
  text: string,
  quoted?: QuotedRef,
) {
  return evoFetch(`/message/sendText/${encodeURIComponent(instance)}`, {
    method: "POST",
    body: JSON.stringify({ number, text, ...(quoted ? { quoted } : {}) }),
  });
}

export async function setWebhook(instance: string, webhookUrl: string, extraEvents: string[] = []) {
  return evoFetch(`/webhook/set/${encodeURIComponent(instance)}`, {
    method: "POST",
    body: JSON.stringify({
      webhook: {
        url: webhookUrl,
        enabled: true,
        events: ["MESSAGES_UPSERT", "MESSAGES_UPDATE", "CHATS_UPDATE", "CONNECTION_UPDATE", "QRCODE_UPDATED", ...extraEvents],
      },
    }),
  });
}

/** The labels made on the phone. Evolution keeps only the plain Latin letters of a name, so an Arabic one comes empty. */
export async function fetchLabels(instance: string): Promise<{ id: string; name: string }[]> {
  const body = await evoFetch(`/label/findLabels/${encodeURIComponent(instance)}`);
  return (Array.isArray(body) ? body : []).map((l: any) => ({ id: String(l?.id ?? ""), name: String(l?.name ?? "") }));
}

/**
 * Puts a label on a chat or takes it off. Evolution answers «done» without looking at WhatsApp's own answer: when the
 * number's label sync is broken, nothing shows on the phone and there is no error (docs/whatsapp-stage-labels.md).
 */
export async function setChatLabel(instance: string, chatJid: string, labelId: string, on: boolean) {
  return evoFetch(`/label/handleLabel/${encodeURIComponent(instance)}`, {
    method: "POST",
    body: JSON.stringify({ number: chatJid, labelId, action: on ? "add" : "remove" }),
  });
}

/** The newest message WhatsApp sent with both ids of this customer tells the hidden one. */
export async function findHiddenChatId(instance: string, peer: string): Promise<string | null> {
  const digits = peer.split("@")[0]!.replace(/\D/g, "");
  if (!digits) return null;
  const body: any = await evoFetch(`/chat/findMessages/${encodeURIComponent(instance)}`, {
    method: "POST",
    body: JSON.stringify({ where: { key: { remoteJidAlt: `${digits}@s.whatsapp.net` } }, offset: 1, page: 1 }),
  });
  const key = body?.messages?.records?.[0]?.key;
  return key?.remoteJidAlt === `${digits}@s.whatsapp.net` && /^\d+@lid$/.test(String(key.remoteJid)) ? key.remoteJid : null;
}

// Send image/video/document. `media` may be a public URL or base64 string.
// mediatype: "image" | "video" | "document"
export async function sendMedia(
  instance: string,
  number: string,
  params: {
    mediatype: "image" | "video" | "document";
    media: string; // URL or base64
    mimetype?: string;
    fileName?: string;
    caption?: string;
    quoted?: QuotedRef;
  },
) {
  return evoFetch(`/message/sendMedia/${encodeURIComponent(instance)}`, {
    method: "POST",
    body: JSON.stringify({
      number,
      mediatype: params.mediatype,
      media: params.media,
      ...(params.mimetype ? { mimetype: params.mimetype } : {}),
      ...(params.fileName ? { fileName: params.fileName } : {}),
      ...(params.caption ? { caption: params.caption } : {}),
      ...(params.quoted ? { quoted: params.quoted } : {}),
    }),
  }, NO_RETRY, MEDIA_TIMEOUT_MS);
}

// Send a sticker. `sticker` may be a public URL or base64; Evolution turns the picture into WebP itself.
export async function sendSticker(instance: string, number: string, sticker: string) {
  return evoFetch(`/message/sendSticker/${encodeURIComponent(instance)}`, {
    method: "POST",
    body: JSON.stringify({ number, sticker }),
  }, NO_RETRY, MEDIA_TIMEOUT_MS);
}

// Send a WhatsApp voice note (ptt). `audio` may be a public URL or base64.
export async function sendWhatsAppAudio(
  instance: string,
  number: string,
  audio: string,
  quoted?: QuotedRef,
) {
  return evoFetch(`/message/sendWhatsAppAudio/${encodeURIComponent(instance)}`, {
    method: "POST",
    body: JSON.stringify({ number, audio, ...(quoted ? { quoted } : {}) }),
  });
}

export async function fetchProfilePictureUrl(instance: string, number: string) {
  try {
    const body = await evoFetch(`/chat/fetchProfilePictureUrl/${encodeURIComponent(instance)}`, {
      method: "POST",
      body: JSON.stringify({ number }),
    });
    return (body as { profilePictureUrl?: string } | null)?.profilePictureUrl ?? null;
  } catch (e) {
    console.warn("[evolution] fetchProfilePictureUrl failed", e);
    return null;
  }
}

// Fetch chat message history for a specific peer (Evolution v2 uses POST /chat/findMessages/{instance}).
export async function fetchMessagesHistory(
  instance: string,
  remoteJid: string,
  limit = 100,
): Promise<any[]> {
  try {
    const body = await evoFetch(`/chat/findMessages/${encodeURIComponent(instance)}`, {
      method: "POST",
      body: JSON.stringify({
        where: { key: { remoteJid } },
        limit,
      }),
    });
    // Evolution v2 returns { messages: { records: [...] } } or a plain array depending on version
    const anyBody: any = body;
    if (Array.isArray(anyBody)) return anyBody;
    if (Array.isArray(anyBody?.messages?.records)) return anyBody.messages.records;
    if (Array.isArray(anyBody?.messages)) return anyBody.messages;
    if (Array.isArray(anyBody?.records)) return anyBody.records;
    return [];
  } catch (e) {
    console.warn("[evolution] fetchMessagesHistory failed", e);
    return [];
  }
}

/** All stored messages of a stretch of time, page by page. Throws on an error: a half-read stretch must be tried again. */
export async function fetchMessagesBetween(instance: string, fromIso: string, toIso: string): Promise<any[]> {
  const out: any[] = [];
  const MAX_PAGES = 200;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const body: any = await evoFetch(`/chat/findMessages/${encodeURIComponent(instance)}`, {
      method: "POST",
      body: JSON.stringify({ where: { messageTimestamp: { gte: new Date(fromIso).toISOString(), lte: new Date(toIso).toISOString() } }, page, offset: 100 }),
    });
    const records = body?.messages?.records;
    if (!Array.isArray(records)) throw new Error("Evolution: unexpected answer to findMessages");
    out.push(...records);
    if (!records.length || page >= Number(body.messages.pages ?? 1)) break;
    if (page === MAX_PAGES) console.warn("[evolution] the stretch holds more messages than were read", body.messages.total);
  }
  return out;
}

// Download media (image/video/audio/document) as base64 from an inbound message key.
export async function getBase64FromMediaMessage(
  instance: string,
  messageKey: { id: string; remoteJid: string; fromMe?: boolean },
  // `timeoutMs`: for a person waiting on the «retry» button, a big file gets longer than the 8 seconds a webhook can afford; a failure is then thrown (with its reason) instead of hidden.
  opts?: { timeoutMs?: number },
): Promise<{ base64: string; mimetype?: string; fileName?: string } | null> {
  try {
    const body = await evoFetch(
      `/chat/getBase64FromMediaMessage/${encodeURIComponent(instance)}`,
      {
        method: "POST",
        body: JSON.stringify({
          message: { key: messageKey },
          convertToMp4: false,
        }),
      },
      opts?.timeoutMs ? 1 : 0,
      opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    );
    const anyBody: any = body;
    const b64: string | undefined = anyBody?.base64 ?? anyBody?.data?.base64 ?? anyBody?.buffer;
    if (!b64) return null;
    return {
      base64: b64,
      mimetype: anyBody?.mimetype ?? anyBody?.mediaType,
      fileName: anyBody?.fileName,
    };
  } catch (e) {
    console.warn("[evolution] getBase64FromMediaMessage failed", e);
    if (opts?.timeoutMs) throw e;
    return null;
  }
}

// Delete a message for everyone on WhatsApp.
export async function deleteMessageForEveryone(
  instance: string,
  messageKey: { id: string; remoteJid: string; fromMe: boolean; participant?: string },
) {
  // Evolution v2 endpoint: /chat/deleteMessageForEveryone/{instance}
  return evoFetch(`/chat/deleteMessageForEveryone/${encodeURIComponent(instance)}`, {
    method: "DELETE",
    body: JSON.stringify(messageKey),
  });
}

// React to a message with an emoji ("" removes the reaction).
export async function sendReaction(
  instance: string,
  messageKey: { id: string; remoteJid: string; fromMe: boolean; participant?: string },
  reaction: string,
) {
  return evoFetch(`/message/sendReaction/${encodeURIComponent(instance)}`, {
    method: "POST",
    body: JSON.stringify({ key: messageKey, reaction }),
  });
}

export function isEvolutionConfigured() {
  return Boolean(process.env.EVOLUTION_API_URL && process.env.EVOLUTION_API_KEY);
}

function firstText(...values: unknown[]) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

function phoneFromJid(value: unknown) {
  if (typeof value !== "string") return null;
  const left = value.split("@")[0]?.replace(/\D/g, "") ?? "";
  return left.length >= 7 ? left : null;
}

function directPhone(value: unknown) {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const digits = String(value).replace(/\D/g, "");
  return digits.length >= 7 ? digits : null;
}

// Fetch instance info (phone/profile) by name from Evolution.
export async function fetchInstanceInfo(name: string): Promise<{
  phone: string | null;
  profileName: string | null;
  profilePicUrl: string | null;
  state: string | null;
  ownerJid: string | null;
} | null> {
  try {
    const body = await evoFetch(
      `/instance/fetchInstances?instanceName=${encodeURIComponent(name)}`,
    );
    const anyBody: any = body;
    const records = anyBody?.instances ?? anyBody?.data ?? anyBody?.response ?? body;
    const arr = Array.isArray(records) ? records : [records];
    const found =
      arr.find((x: any) =>
        [x?.name, x?.instanceName, x?.instance?.name, x?.instance?.instanceName, x?.instance?.instanceId].includes(name),
      ) ?? arr[0];
    const inst = (found as any)?.instance ?? found;
    if (!inst) return null;
    const jid = firstText(
      inst.ownerJid,
      inst.owner,
      inst.jid,
      inst.me?.id,
      inst.me?.jid,
      inst.account?.id,
      inst.account?.jid,
      found?.ownerJid,
    );
    const profilePicUrl = firstText(
      inst.profilePicUrl,
      inst.profilePictureUrl,
      inst.profilePicture,
      inst.pictureUrl,
      inst.avatar,
      inst.me?.profilePictureUrl,
    );
    return {
      phone:
        directPhone(inst.number) ??
        directPhone(inst.phone) ??
        directPhone(inst.owner) ??
        directPhone(inst.me?.id) ??
        directPhone(inst.me?.lid) ??
        phoneFromJid(jid),
      profileName: firstText(inst.profileName, inst.name, inst.me?.name, inst.account?.name),
      profilePicUrl,
      state: inst.connectionStatus ?? inst.state ?? inst.status ?? null,
      ownerJid: jid,
    };
  } catch (e) {
    console.warn("[evolution] fetchInstanceInfo failed", e);
    return null;
  }
}

// Instance behaviour settings. Keeping alwaysOnline/readMessages disabled is what
// allows WhatsApp to keep pushing notifications to the owner's phone.
export async function setInstanceSettings(
  instance: string,
  overrides: Partial<{
    rejectCall: boolean;
    msgCall: string;
    groupsIgnore: boolean;
    alwaysOnline: boolean;
    readMessages: boolean;
    readStatus: boolean;
    syncFullHistory: boolean;
  }> = {},
) {
  const body = {
    rejectCall: false,
    msgCall: "",
    groupsIgnore: true,
    alwaysOnline: false,
    readMessages: false,
    readStatus: false,
    syncFullHistory: false,
    ...overrides,
  };
  return evoFetch(`/settings/set/${encodeURIComponent(instance)}`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

// Edit an already-sent text message (WhatsApp allows this within ~15 minutes).
export async function updateMessage(
  instance: string,
  params: {
    number: string;
    text: string;
    key: { id: string; remoteJid: string; fromMe: boolean; participant?: string };
  },
) {
  return evoFetch(`/chat/updateMessage/${encodeURIComponent(instance)}`, {
    method: "POST",
    body: JSON.stringify(params),
  });
}

// Mark inbound messages as read on WhatsApp (syncs the phone's unread state).
export async function markMessagesAsRead(
  instance: string,
  keys: Array<{ id: string; remoteJid: string; fromMe: boolean; participant?: string }>,
) {
  if (!keys.length) return null;
  return evoFetch(`/chat/markMessageAsRead/${encodeURIComponent(instance)}`, {
    method: "POST",
    body: JSON.stringify({ readMessages: keys }),
  });
}

/**
 * Shows a chat as unread on the phone, like «mark as unread» there. Nothing is sent to the customer. WhatsApp wants the chat's last
 * message with its own id and time (in seconds), so Evolution is asked for its copy first; ours is used when it has none.
 */
export async function markChatUnread(instance: string, last: { key: { id: string; remoteJid: string; fromMe: boolean }; at: number }) {
  const found: any = await evoFetch(
    `/chat/findMessages/${encodeURIComponent(instance)}`,
    { method: "POST", body: JSON.stringify({ where: { key: { id: last.key.id } }, limit: 1 }) },
    NO_RETRY,
  ).catch(() => null);
  const rows: any[] = Array.isArray(found) ? found : (found?.messages?.records ?? []);
  const own = rows.find((r) => r?.key?.id === last.key.id && r.key.remoteJid);
  const key = own ? { id: last.key.id, remoteJid: String(own.key.remoteJid), fromMe: own.key.fromMe === true } : last.key;
  const messageTimestamp = Math.floor(Number(own?.messageTimestamp) || last.at);
  return evoFetch(
    `/chat/markChatUnread/${encodeURIComponent(instance)}`,
    { method: "POST", body: JSON.stringify({ lastMessage: { key, messageTimestamp }, chat: key.remoteJid }) },
    NO_RETRY,
  );
}

// Typing / recording indicator for a chat.
export async function setPresence(
  instance: string,
  number: string,
  presence: "composing" | "recording" | "paused" | "available" | "unavailable",
) {
  return evoFetch(`/chat/sendPresence/${encodeURIComponent(instance)}`, {
    method: "POST",
    body: JSON.stringify({ number, presence, delay: 800 }),
  });
}
