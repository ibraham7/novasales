/**
 * Reads the text of a WhatsApp message the way the chat should show it. WhatsApp wraps many messages (disappearing chats, view once,
 * documents with a caption, edits) and has many kinds with no plain text (location, contact card, poll, buttons, lists...). Anything we
 * did not read used to be saved as an empty bubble.
 */
const WRAPPERS = [
  "ephemeralMessage",
  "viewOnceMessage",
  "viewOnceMessageV2",
  "viewOnceMessageV2Extension",
  "documentWithCaptionMessage",
  "deviceSentMessage",
  "editedMessage",
  "botInvokeMessage",
];

export function unwrapMessage(message: Record<string, any> | null | undefined): Record<string, any> {
  let current: Record<string, any> = message ?? {};
  for (let i = 0; i < 5; i++) {
    const key = WRAPPERS.find((w) => current?.[w]?.message);
    if (!key) break;
    current = current[key].message;
  }
  return current ?? {};
}

/** Message kinds that are not chat content at all (key exchange, deleting, history sync). */
const SILENT = ["protocolMessage", "senderKeyDistributionMessage", "messageContextInfo", "reactionMessage", "pollUpdateMessage", "keepInChatMessage"];

export type ReadText = { text: string; ignore: boolean };

export function readMessageText(raw: Record<string, any> | null | undefined): ReadText {
  const m = unwrapMessage(raw);
  const plain =
    m.conversation ??
    m.extendedTextMessage?.text ??
    m.imageMessage?.caption ??
    m.videoMessage?.caption ??
    m.documentMessage?.caption ??
    "";
  if (typeof plain === "string" && plain.trim()) return { text: plain, ignore: false };

  const named =
    m.buttonsMessage?.contentText ??
    m.buttonsResponseMessage?.selectedDisplayText ??
    m.listMessage?.description ??
    m.listMessage?.title ??
    m.listResponseMessage?.title ??
    m.templateMessage?.hydratedTemplate?.hydratedContentText ??
    m.templateMessage?.hydratedFourRowTemplate?.hydratedContentText ??
    m.templateButtonReplyMessage?.selectedDisplayText ??
    m.interactiveMessage?.body?.text ??
    m.highlyStructuredMessage?.hydratedHsm?.hydratedTemplate?.hydratedContentText;
  if (typeof named === "string" && named.trim()) return { text: named, ignore: false };

  if (m.locationMessage || m.liveLocationMessage) {
    const loc = m.locationMessage ?? m.liveLocationMessage;
    return { text: `📍 موقع${loc?.name ? `: ${loc.name}` : ""}`, ignore: false };
  }
  if (m.contactMessage) return { text: `👤 جهة اتصال${m.contactMessage.displayName ? `: ${m.contactMessage.displayName}` : ""}`, ignore: false };
  if (m.contactsArrayMessage) return { text: "👤 جهات اتصال", ignore: false };
  const poll = m.pollCreationMessage ?? m.pollCreationMessageV2 ?? m.pollCreationMessageV3;
  if (poll) return { text: `📊 استطلاع${poll.name ? `: ${poll.name}` : ""}`, ignore: false };
  if (m.productMessage) return { text: "🛍️ منتج", ignore: false };
  if (m.orderMessage) return { text: "🧾 طلب", ignore: false };

  const kinds = Object.keys(m).filter((k) => !SILENT.includes(k));
  const hasMedia = ["imageMessage", "videoMessage", "audioMessage", "documentMessage", "stickerMessage", "ptvMessage"].some((k) => m[k]);
  if (hasMedia) return { text: "", ignore: false };
  if (kinds.length === 0) return { text: "", ignore: true };
  return { text: "رسالة غير مدعومة في العرض (افتحها من واتساب)", ignore: false };
}
