// تطبيع أحداث Evolution API إلى الأحداث الموحّدة (NormalizedEvent).
// كل ما هو خاص بشكل payload الخاص بـEvolution يبقى هنا فقط.
import { readLinkedAd } from "@/modules/messaging/ad-source";
import { readMessageText, unwrapMessage } from "./message-text";
import type { MediaKind, NormalizedEvent, NormalizedMessage, NormalizedWebhook, ProviderStatus } from "./provider";

const STATE_MAP: Record<string, ProviderStatus["state"]> = {
  open: "connected",
  close: "disconnected",
  connecting: "connecting",
};

function accountRefOf(payload: any): string | null {
  const raw = payload?.instance;
  if (typeof raw === "string" && raw) return raw;
  const name = raw?.instanceName ?? raw?.name;
  return typeof name === "string" && name ? name : null;
}

/** The message a customer answered with WhatsApp's «reply». Like the ad, it is beside the message or inside it. */
function quotedOf(data: any, message: Record<string, any>): NormalizedMessage["quoted"] {
  for (const context of [data?.contextInfo, message.contextInfo, ...Object.values(message).map((part: any) => part?.contextInfo)]) {
    if (typeof context?.stanzaId === "string" && context.stanzaId && context.quotedMessage) {
      return { externalId: context.stanzaId, text: readMessageText(unwrapMessage(context.quotedMessage)).text.slice(0, 1000) };
    }
  }
  return undefined;
}

function buildMessage(data: any): NormalizedMessage | null {
  const key = (data?.key ?? {}) as {
    remoteJid?: string;
    fromMe?: boolean;
    id?: string;
    participant?: string;
    remoteJidAlt?: string;
    senderPn?: string;
    senderLid?: string;
  };
  const remoteJid = key.remoteJid;
  if (!remoteJid) return null;
  // مجموعات / بث / حالات → ليست محادثات 1:1
  if (
    remoteJid.endsWith("@g.us") ||
    remoteJid.endsWith("@broadcast") ||
    remoteJid === "status@broadcast" ||
    key.participant
  ) {
    return null;
  }
  const message = unwrapMessage(data?.message);
  const imageMsg = message.imageMessage;
  const videoMsg = message.videoMessage;
  const audioMsg = message.audioMessage;
  const docMsg = message.documentMessage;
  const stickerMsg = message.stickerMessage;
  const externalId = key.id ?? null;

  let mediaKind: MediaKind | null = null;
  let mediaMime: string | undefined;
  let mediaFileName: string | undefined;
  if (imageMsg) {
    mediaKind = "image";
    mediaMime = imageMsg.mimetype;
    mediaFileName = `image-${externalId ?? Date.now()}.jpg`;
  } else if (videoMsg) {
    mediaKind = "video";
    mediaMime = videoMsg.mimetype;
    mediaFileName = `video-${externalId ?? Date.now()}.mp4`;
  } else if (audioMsg) {
    mediaKind = "audio";
    mediaMime = audioMsg.mimetype;
    mediaFileName = `audio-${externalId ?? Date.now()}.ogg`;
  } else if (docMsg) {
    mediaKind = "document";
    mediaMime = docMsg.mimetype;
    mediaFileName = docMsg.fileName ?? docMsg.title ?? `file-${externalId ?? Date.now()}`;
  } else if (stickerMsg) {
    mediaKind = "image";
    mediaMime = stickerMsg.mimetype;
    mediaFileName = `sticker-${externalId ?? Date.now()}.webp`;
  }

  const read = readMessageText(message);
  // Key exchange, deletes and the like are not chat messages: no empty bubble for them.
  if (read.ignore && !mediaKind) return null;
  const text: string = read.text;
  if (read.rawKind) console.warn("[evolution] unshown message kind", read.rawKind);

  const profilePicUrl =
    data?.profilePicUrl ?? data?.profilePictureUrl ?? data?.contact?.profilePicUrl ?? data?.contact?.profilePictureUrl ?? null;

  // A hidden (@lid) id carries no phone number; Evolution may attach the real one next to it.
  const altJid = [key.remoteJidAlt, key.senderPn, data?.senderPn, data?.remoteJidAlt].find(
    (v): v is string => typeof v === "string" && v.endsWith("@s.whatsapp.net"),
  );
  if (remoteJid.endsWith("@lid") && !key.fromMe) {
    // Diagnostic (no message text): which fields did the provider send next to a hidden id?
    console.warn("[evolution] hidden-id message", JSON.stringify({ key, dataFields: Object.keys(data ?? {}) }));
  }
  // The opposite case: the message came under the real number, with the hidden id next to it.
  const lidAlt = [key.remoteJidAlt, data?.remoteJidAlt, key.senderLid, data?.senderLid].find(
    (v): v is string => typeof v === "string" && v.endsWith("@lid"),
  );
  if (key.fromMe && !remoteJid.endsWith("@lid")) {
    // Diagnostic (no message text): which fields came with a message sent from the phone?
    console.warn("[evolution] outbound-from-phone", JSON.stringify({ key, dataFields: Object.keys(data ?? {}) }));
  }
  const altDigits = altJid ? altJid.split("@")[0]!.replace(/\D/g, "") : "";

  return {
    externalId,
    altIdentifier: remoteJid.endsWith("@lid") && altDigits ? altDigits : undefined,
    lidPeer: !remoteJid.endsWith("@lid") && lidAlt ? lidAlt : undefined,
    peer: remoteJid,
    identifier: remoteJid.split("@")[0] ?? "",
    fromMe: Boolean(key.fromMe),
    text: typeof text === "string" ? text : "",
    mediaKind,
    mediaMime,
    mediaFileName,
    ptt: audioMsg?.ptt ? true : undefined,
    rawKind: read.rawKind,
    rich: read.rich,
    ad: key.fromMe ? undefined : (readLinkedAd(data) ?? undefined),
    quoted: quotedOf(data, message),
    pushName: typeof data?.pushName === "string" ? data.pushName : null,
    profilePicUrl,
    occurredAt: data?.messageTimestamp
      ? new Date(Number(data.messageTimestamp) * 1000).toISOString()
      : new Date().toISOString(),
  };
}

export function normalizeEvolutionWebhook(payload: unknown): NormalizedWebhook {
  const p = payload as any;
  const accountRef = accountRefOf(p);
  const events: NormalizedEvent[] = [];
  if (!p) return { accountRef, events };

  const event = String(p.event ?? "").toUpperCase().replace(/[.\-]/g, "_");
  const data = (p.data ?? {}) as any;

  if (event === "CONNECTION_UPDATE") {
    const rawState = String(data.state ?? "");
    events.push({
      kind: "connection.state",
      state: STATE_MAP[rawState] ?? "unknown",
      rawState,
      statusReason: data.statusReason,
      phone: typeof data.wuid === "string" ? data.wuid : undefined,
      raw: data,
    });
    return { accountRef, events };
  }

  if (event === "QRCODE_UPDATED") {
    const base64 = data?.qrcode?.base64 ?? data?.base64;
    if (typeof base64 === "string") events.push({ kind: "qr.updated", base64 });
    return { accountRef, events };
  }

  if (event === "MESSAGES_UPSERT") {
    const items = Array.isArray(data) ? data : [data];
    for (const item of items) {
      const reaction = item?.message?.reactionMessage;
      if (reaction?.key?.id) {
        events.push({
          kind: "message.reaction",
          targetExternalId: String(reaction.key.id),
          emoji: String(reaction.text ?? ""),
          peer: String(item?.key?.remoteJid ?? ""),
          actorName: item?.pushName ?? null,
        });
        continue;
      }
      const msg = buildMessage(item);
      if (!msg) continue;
      events.push({ kind: msg.fromMe ? "message.out" : "message.in", message: msg });
    }
    return { accountRef, events };
  }

  if (event === "MESSAGES_UPDATE" || event === "MESSAGE_UPDATE") {
    const items = Array.isArray(data) ? data : [data];
    for (const item of items) {
      // Evolution v2 sends the WhatsApp message id as `keyId`; v1 as `key.id`.
      const id = item?.keyId ?? item?.key?.id;
      if (!id) continue;
      const status = String(item?.status ?? item?.update?.status ?? "").toUpperCase();
      const isRead = status === "READ" || status === "PLAYED";
      const isDelivered = status === "DELIVERY_ACK" || status === "DELIVERED";
      const isSent = status === "SERVER_ACK";
      if (!isRead && !isDelivered && !isSent) continue;
      events.push({
        kind: "message.status",
        externalId: String(id),
        status: isRead ? "read" : isDelivered ? "delivered" : "sent",
        inboundRead: isRead,
      });
    }
    return { accountRef, events };
  }

  if (event === "CHATS_UPDATE" || event === "CHAT_UPDATE") {
    const items = Array.isArray(data) ? data : [data];
    for (const item of items) {
      const jid = String(item?.id ?? item?.remoteJid ?? "");
      const unread = item?.unreadCount;
      if (jid && (unread === 0 || unread === "0")) events.push({ kind: "chat.read", peer: jid });
    }
    return { accountRef, events };
  }

  if (event === "LABELS_EDIT") {
    if (data.id != null) events.push({ kind: "label.saved", id: String(data.id), name: String(data.name ?? ""), deleted: data.deleted === true });
    return { accountRef, events };
  }

  return { accountRef, events };
}
