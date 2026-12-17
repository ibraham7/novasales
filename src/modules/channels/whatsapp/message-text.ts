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

import type { Rich } from "@/modules/messaging/rich";

export type ReadText = { text: string; ignore: boolean; /** The same message as data, so the chat can draw it like WhatsApp. */ rich?: Rich; /** The WhatsApp kind we could not show, so it can be recognised later. */ rawKind?: string };

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const lines = (...parts: (string | null | undefined | false)[]): string => parts.filter((x): x is string => typeof x === "string" && x.trim() !== "").join("\n");
const mapsLink = (lat: unknown, lng: unknown): string => (lat != null && lng != null && Number.isFinite(Number(lat)) && Number.isFinite(Number(lng)) ? `https://maps.google.com/?q=${Number(lat)},${Number(lng)}` : "");
const clock = (seconds: unknown): string => {
  const n = Number(typeof seconds === "object" && seconds !== null ? (seconds as any).low ?? 0 : seconds);
  if (!Number.isFinite(n) || n <= 0) return "";
  return new Date(n * 1000).toLocaleString("ar", { dateStyle: "medium", timeStyle: "short" });
};
/** «FN:علي» / «TEL;type=CELL:+90…» from a vCard. */
function vcardInfo(vcard: unknown): { name: string; phones: string[] } {
  const text = str(vcard);
  const name = /^FN[^:]*:(.+)$/im.exec(text)?.[1]?.trim() ?? "";
  const phones = [...text.matchAll(/^(?:item\d+\.)?TEL[^:]*:(.+)$/gim)].map((x) => x[1]!.trim());
  return { name, phones };
}
const contactLine = (c: any): string => {
  const { name, phones } = vcardInfo(c?.vcard);
  return `${str(c?.displayName) || name || "جهة اتصال"}${phones.length ? ` · ${phones.join("، ")}` : ""}`;
};
const buttonTitles = (buttons: any[] | undefined): string[] =>
  (buttons ?? []).map((b) => str(b?.buttonText?.displayText) || str(b?.quickReplyButton?.displayText) || str(b?.urlButton?.displayText) || str(b?.callButton?.displayText) || str(b?.displayText) || str(b?.name)).filter(Boolean);
const money = (amount1000: unknown, currency: unknown): string => (amount1000 ? `${Number(amount1000) / 1000} ${str(currency)}`.trim() : "");

/** A real, readable rendering for kinds that carry data but no plain text. Returns null when the kind is not one of these. */
function describe(m: Record<string, any>): string | null {
  const loc = m.locationMessage ?? m.liveLocationMessage;
  if (loc) return lines(m.liveLocationMessage ? "📍 موقع مباشر" : "📍 موقع", str(loc.name), str(loc.address), mapsLink(loc.degreesLatitude, loc.degreesLongitude));
  if (m.contactMessage) return lines("👤 جهة اتصال", contactLine(m.contactMessage));
  if (m.contactsArrayMessage) return lines("👥 جهات اتصال", ...((m.contactsArrayMessage.contacts ?? []) as any[]).slice(0, 10).map((c) => `• ${contactLine(c)}`));
  const poll = m.pollCreationMessage ?? m.pollCreationMessageV2 ?? m.pollCreationMessageV3;
  if (poll) return lines(`📊 استطلاع${str(poll.name) ? `: ${str(poll.name)}` : ""}`, ...((poll.options ?? []) as any[]).slice(0, 12).map((o) => `• ${str(o?.optionName)}`));
  if (m.listMessage) {
    const rows = ((m.listMessage.sections ?? []) as any[]).flatMap((sec) => (sec?.rows ?? []) as any[]).map((r) => str(r?.title)).filter(Boolean);
    return lines(`📋 ${str(m.listMessage.title) || "قائمة"}`, str(m.listMessage.description), ...rows.slice(0, 12).map((r) => `• ${r}`));
  }
  if (m.buttonsMessage) return lines(str(m.buttonsMessage.contentText), ...buttonTitles(m.buttonsMessage.buttons).map((b) => `▫️ ${b}`));
  if (m.templateMessage) {
    const t = m.templateMessage.hydratedTemplate ?? m.templateMessage.hydratedFourRowTemplate ?? {};
    return lines(str(t.hydratedTitleText), str(t.hydratedContentText), str(t.hydratedFooterText), ...buttonTitles(t.hydratedButtons).map((b) => `▫️ ${b}`));
  }
  if (m.interactiveMessage) {
    const im = m.interactiveMessage;
    const btns = ((im.nativeFlowMessage?.buttons ?? []) as any[]).map((b) => {
      try {
        return str(JSON.parse(b?.buttonParamsJson ?? "{}")?.display_text) || str(b?.name);
      } catch {
        return str(b?.name);
      }
    });
    return lines(str(im.header?.title), str(im.body?.text), str(im.footer?.text), ...btns.filter(Boolean).map((b) => `▫️ ${b}`));
  }
  if (m.interactiveResponseMessage) return `↩️ ${str(m.interactiveResponseMessage.body?.text) || "ردّ على قائمة"}`;
  if (m.productMessage) return lines("🛍️ منتج", str(m.productMessage.product?.title), money(m.productMessage.product?.priceAmount1000, m.productMessage.product?.currencyCode));
  if (m.orderMessage) return lines("🧾 طلب", str(m.orderMessage.message), m.orderMessage.itemCount ? `${m.orderMessage.itemCount} عنصر` : "", money(m.orderMessage.totalAmount1000, m.orderMessage.totalCurrencyCode));
  if (m.groupInviteMessage) return lines("👥 دعوة لمجموعة", str(m.groupInviteMessage.groupName), str(m.groupInviteMessage.caption));
  if (m.eventMessage) return lines("📅 حدث", str(m.eventMessage.name), clock(m.eventMessage.startTime), str(m.eventMessage.location?.name), str(m.eventMessage.description));
  const call = m.callLogMesssage ?? m.callLogMessage;
  if (call) {
    const outcome: Record<string, string> = { CONNECTED: "تمت", MISSED: "فائتة", FAILED: "فشلت", REJECTED: "رُفضت", ACCEPTED_ELSEWHERE: "أُجيبت من جهاز آخر", ONGOING: "جارية", SILENCED_BY_DND: "صُمّتت" };
    return `📞 مكالمة ${call.isVideo ? "فيديو" : "صوتية"} ${outcome[String(call.callOutcome)] ?? ""}`.trim();
  }
  if (m.scheduledCallCreationMessage) return lines("📞 مكالمة مجدولة", str(m.scheduledCallCreationMessage.title), clock(m.scheduledCallCreationMessage.scheduledTimestampMs ? Number(m.scheduledCallCreationMessage.scheduledTimestampMs) / 1000 : 0));
  if (m.requestPhoneNumberMessage) return "📱 طلب رقم الهاتف";
  if (m.albumMessage) {
    const n = Number(m.albumMessage.expectedImageCount ?? 0) + Number(m.albumMessage.expectedVideoCount ?? 0);
    return `🖼️ ألبوم${n > 0 ? ` (${n} ملفات)` : ""}`;
  }
  if (m.lottieStickerMessage) return "🙂 ملصق متحرّك";
  if (m.stickerPackMessage) return lines("🙂 حزمة ملصقات", str(m.stickerPackMessage.name));
  if (m.statusMentionMessage || m.groupMentionedMessage) return "@ إشارة إليك";
  if (m.pinInChatMessage) return "📌 تثبيت رسالة في المحادثة";
  if (m.newsletterAdminInviteMessage) return lines("📢 دعوة لإدارة قناة", str(m.newsletterAdminInviteMessage.newsletterName));
  if (m.paymentInviteMessage) return "💳 دعوة لتفعيل الدفع";
  if (m.sendPaymentMessage) return "💳 دفعة";
  if (m.requestPaymentMessage) return lines("💳 طلب دفع", str(m.requestPaymentMessage.noteMessage?.extendedTextMessage?.text));
  if (m.declinePaymentRequestMessage || m.cancelPaymentRequestMessage) return "💳 إلغاء طلب دفع";
  if (m.placeholderMessage) return "رسالة لم تصل كاملة (افتحها من واتساب)";
  if (m.messageHistoryBundle) return "🗂️ سجل رسائل مُرسَل";
  return null;
}


const cardOf = (icon: string, title: string, lines: string[], buttons: string[] = []): Rich => ({ kind: "card", icon, title, lines: lines.filter(Boolean), buttons });

/** The message as data (location, contacts, poll, or a card for the rest); null for plain texts and media. */
function richOf(m: Record<string, any>): Rich | null {
  const loc = m.locationMessage ?? m.liveLocationMessage;
  if (loc && Number.isFinite(Number(loc.degreesLatitude)) && Number.isFinite(Number(loc.degreesLongitude))) {
    return { kind: "location", lat: Number(loc.degreesLatitude), lng: Number(loc.degreesLongitude), name: str(loc.name) || undefined, address: str(loc.address) || undefined, live: !!m.liveLocationMessage };
  }
  const one = (c: any) => {
    const v = vcardInfo(c?.vcard);
    return { name: str(c?.displayName) || v.name || "جهة اتصال", phones: v.phones };
  };
  if (m.contactMessage) return { kind: "contacts", items: [one(m.contactMessage)] };
  if (m.contactsArrayMessage) return { kind: "contacts", items: ((m.contactsArrayMessage.contacts ?? []) as any[]).slice(0, 10).map(one) };
  const poll = m.pollCreationMessage ?? m.pollCreationMessageV2 ?? m.pollCreationMessageV3;
  if (poll) return { kind: "poll", question: str(poll.name), options: ((poll.options ?? []) as any[]).slice(0, 12).map((o) => str(o?.optionName)).filter(Boolean) };
  if (m.listMessage) {
    const rows = ((m.listMessage.sections ?? []) as any[]).flatMap((sec) => (sec?.rows ?? []) as any[]).map((r) => str(r?.title)).filter(Boolean);
    return cardOf("📋", str(m.listMessage.title) || "قائمة", [str(m.listMessage.description), ...rows.slice(0, 12)], str(m.listMessage.buttonText) ? [str(m.listMessage.buttonText)] : []);
  }
  if (m.buttonsMessage) return cardOf("", str(m.buttonsMessage.contentText), [], buttonTitles(m.buttonsMessage.buttons));
  if (m.templateMessage) {
    const t = m.templateMessage.hydratedTemplate ?? m.templateMessage.hydratedFourRowTemplate ?? {};
    return cardOf("", str(t.hydratedTitleText) || str(t.hydratedContentText), [str(t.hydratedTitleText) ? str(t.hydratedContentText) : "", str(t.hydratedFooterText)], buttonTitles(t.hydratedButtons));
  }
  if (m.interactiveMessage) {
    const im = m.interactiveMessage;
    const btns = ((im.nativeFlowMessage?.buttons ?? []) as any[]).map((b) => {
      try {
        return str(JSON.parse(b?.buttonParamsJson ?? "{}")?.display_text) || str(b?.name);
      } catch {
        return str(b?.name);
      }
    });
    return cardOf("", str(im.header?.title) || str(im.body?.text), [str(im.header?.title) ? str(im.body?.text) : "", str(im.footer?.text)], btns.filter(Boolean));
  }
  if (m.productMessage) return cardOf("🛍️", str(m.productMessage.product?.title) || "منتج", [money(m.productMessage.product?.priceAmount1000, m.productMessage.product?.currencyCode)]);
  if (m.orderMessage) return cardOf("🧾", "طلب", [str(m.orderMessage.message), m.orderMessage.itemCount ? `${m.orderMessage.itemCount} عنصر` : "", money(m.orderMessage.totalAmount1000, m.orderMessage.totalCurrencyCode)]);
  if (m.groupInviteMessage) return cardOf("👥", str(m.groupInviteMessage.groupName) || "دعوة لمجموعة", [str(m.groupInviteMessage.caption)]);
  if (m.eventMessage) return cardOf("📅", str(m.eventMessage.name) || "حدث", [clock(m.eventMessage.startTime), str(m.eventMessage.location?.name), str(m.eventMessage.description)]);
  return null;
}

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
    m.buttonsResponseMessage?.selectedDisplayText ??
    m.listResponseMessage?.title ??
    m.templateButtonReplyMessage?.selectedDisplayText ??
    m.highlyStructuredMessage?.hydratedHsm?.hydratedTemplate?.hydratedContentText;
  if (typeof named === "string" && named.trim()) return { text: named, ignore: false };

  const hasMedia = ["imageMessage", "videoMessage", "audioMessage", "documentMessage", "stickerMessage", "ptvMessage"].some((k) => m[k]);
  if (hasMedia) return { text: "", ignore: false };
  const detail = describe(m);
  if (detail && detail.trim()) {
    const rich = richOf(m);
    return rich ? { text: detail, ignore: false, rich } : { text: detail, ignore: false };
  }

  const kinds = Object.keys(m).filter((k) => !SILENT.includes(k));
  if (kinds.length === 0) return { text: "", ignore: true };
  return { text: "رسالة غير مدعومة في العرض (افتحها من واتساب)", ignore: false, rawKind: kinds.slice(0, 3).join(",") };
}
