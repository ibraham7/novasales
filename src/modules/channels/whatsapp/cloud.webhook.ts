/**
 * تطبيع ويبهوك Meta (Cloud API / Coexistence) إلى NormalizedEvent الموحّد.
 * لا يعرف شيئاً عن قاعدة البيانات — تحويل بيانات خالص.
 */
import { readReferral } from "@/modules/messaging/ad-source";
import type { MediaKind, NormalizedEvent, NormalizedMessage, NormalizedWebhook } from "./provider";

type AnyRec = Record<string, any>;

const MEDIA_KINDS: Record<string, MediaKind> = {
  image: "image",
  video: "video",
  audio: "audio",
  voice: "audio",
  document: "document",
  sticker: "image",
};

function isoFrom(ts: unknown): string {
  const n = Number(ts);
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000).toISOString() : new Date().toISOString();
}

function jidOf(waId: string) {
  return `${String(waId).replace(/\D/g, "")}@s.whatsapp.net`;
}

/** The official API's kinds that carry data but no caption, shown with their data (same idea as the Evolution reader). */
function dataText(msg: AnyRec): string {
  const join = (...p: (string | false | null | undefined)[]) => p.filter((x): x is string => typeof x === "string" && x.trim() !== "").join("\n");
  if (msg.type === "location") {
    const l = msg.location ?? {};
    const link = l.latitude != null && l.longitude != null ? `https://maps.google.com/?q=${l.latitude},${l.longitude}` : "";
    return join("📍 موقع", l.name, l.address, link);
  }
  if (msg.type === "contacts") {
    const list = (msg.contacts ?? []) as AnyRec[];
    return join("👥 جهات اتصال", ...list.slice(0, 10).map((c) => `• ${c?.name?.formatted_name ?? "جهة اتصال"}${c?.phones?.[0]?.phone ? ` · ${c.phones[0].phone}` : ""}`));
  }
  if (msg.type === "order") return join("🧾 طلب", msg.order?.text, Array.isArray(msg.order?.product_items) ? `${msg.order.product_items.length} عنصر` : "");
  if (msg.type === "interactive" && msg.interactive?.nfm_reply) return join("↩️ ردّ على نموذج", msg.interactive.nfm_reply.body);
  if (msg.type === "system") return join("ℹ️ إشعار نظام", msg.system?.body);
  if (msg.type === "unsupported") return "رسالة غير مدعومة في العرض (افتحها من واتساب)";
  if (msg.type === "request_welcome") return "👋 بدأ العميل المحادثة";
  return "";
}

function textOf(msg: AnyRec): string {
  if (msg.type === "text") return String(msg.text?.body ?? "");
  if (msg.type === "button") return String(msg.button?.text ?? "");
  if (msg.type === "interactive") {
    const title = String(msg.interactive?.button_reply?.title ?? msg.interactive?.list_reply?.title ?? "");
    return title || dataText(msg);
  }
  const media = msg[msg.type];
  const caption = String(media?.caption ?? "");
  return caption || dataText(msg);
}

/** The official API's location / contacts as data, for the chat to draw. */
function richOfCloud(msg: AnyRec): import("@/modules/messaging/rich").Rich | undefined {
  if (msg.type === "location" && Number.isFinite(Number(msg.location?.latitude)) && Number.isFinite(Number(msg.location?.longitude))) {
    const l = msg.location;
    return { kind: "location", lat: Number(l.latitude), lng: Number(l.longitude), name: l.name ? String(l.name) : undefined, address: l.address ? String(l.address) : undefined };
  }
  if (msg.type === "contacts" && Array.isArray(msg.contacts)) {
    return { kind: "contacts", items: (msg.contacts as AnyRec[]).slice(0, 10).map((c) => ({ name: String(c?.name?.formatted_name ?? "جهة اتصال"), phones: ((c?.phones ?? []) as AnyRec[]).map((p) => String(p?.phone ?? "")).filter(Boolean).slice(0, 5) })) };
  }
  return undefined;
}

function toNormalizedMessage(msg: AnyRec, contacts: AnyRec[], fromMe: boolean): NormalizedMessage | null {
  const peerId = fromMe ? msg.to ?? msg.recipient_id : msg.from;
  if (!peerId) return null;
  const digits = String(peerId).replace(/\D/g, "");
  const kind = MEDIA_KINDS[String(msg.type)] ?? null;
  const media = kind ? msg[msg.type] ?? {} : {};
  const contact = contacts.find((c) => String(c?.wa_id ?? "").replace(/\D/g, "") === digits);

  return {
    externalId: msg.id ? String(msg.id) : null,
    peer: jidOf(digits),
    identifier: digits,
    fromMe,
    text: textOf(msg),
    rich: richOfCloud(msg),
    ad: fromMe ? undefined : (readReferral(msg.referral) ?? undefined),
    quoted: msg.context?.id ? { externalId: String(msg.context.id), text: "" } : undefined,
    mediaKind: kind,
    ...(kind ? { mediaId: media.id ? String(media.id) : undefined } : {}),
    mediaMime: media.mime_type ? String(media.mime_type) : undefined,
    mediaFileName: media.filename ? String(media.filename) : undefined,
    ptt: msg.type === "audio" ? Boolean(media.voice) : undefined,
    pushName: contact?.profile?.name ? String(contact.profile.name) : null,
    profilePicUrl: null,
    occurredAt: isoFrom(msg.timestamp),
  };
}

/**
 * accountRef للمزوّد الرسمي هو `phone_number_id` — ثابت لا يتغير بإعادة الربط.
 */
export function normalizeCloudWebhook(payload: unknown): NormalizedWebhook {
  const root = (payload ?? {}) as AnyRec;
  const events: NormalizedEvent[] = [];
  let accountRef: string | null = null;

  for (const entry of (root.entry ?? []) as AnyRec[]) {
    for (const change of (entry.changes ?? []) as AnyRec[]) {
      const value = (change.value ?? {}) as AnyRec;
      const phoneNumberId = value?.metadata?.phone_number_id;
      if (phoneNumberId) accountRef = String(phoneNumberId);

      // رسائل واردة + صدى الرسائل الصادرة من تطبيق واتساب بزنس (Coexistence)
      for (const msg of (value.messages ?? []) as AnyRec[]) {
        if (msg.type === "reaction" && msg.reaction?.message_id) {
          events.push({
            kind: "message.reaction",
            targetExternalId: String(msg.reaction.message_id),
            emoji: String(msg.reaction.emoji ?? ""),
            peer: jidOf(msg.from ?? ""),
            actorName: null,
          });
          continue;
        }
        const selfNumber = String(value?.metadata?.display_phone_number ?? "").replace(/\D/g, "");
        const fromDigits = String(msg.from ?? "").replace(/\D/g, "");
        const fromMe = Boolean(selfNumber) && fromDigits === selfNumber;
        const normalized = toNormalizedMessage(msg, (value.contacts ?? []) as AnyRec[], fromMe);
        if (normalized) events.push({ kind: fromMe ? "message.out" : "message.in", message: normalized });
      }

      // Coexistence: صدى الرسائل التي أرسلها الموظف من تطبيق WhatsApp Business على جواله
      const echoes = (value.message_echoes ?? value.smb_message_echoes ?? []) as AnyRec[];
      for (const echo of echoes) {
        const normalized = toNormalizedMessage(echo, (value.contacts ?? []) as AnyRec[], true);
        if (normalized) events.push({ kind: "message.out", message: normalized });
      }

      // Coexistence: سجل المحادثات الذي ترسله Meta بعد الربط (آخر ٦ أشهر تدريجياً)
      for (const chunk of (value.history ?? []) as AnyRec[]) {
        const selfNumber = String(value?.metadata?.display_phone_number ?? "").replace(/\D/g, "");
        for (const thread of (chunk.threads ?? []) as AnyRec[]) {
          for (const msg of (thread.messages ?? []) as AnyRec[]) {
            const fromDigits = String(msg.from ?? "").replace(/\D/g, "");
            const fromMe = Boolean(selfNumber) && fromDigits === selfNumber;
            const normalized = toNormalizedMessage(
              { ...msg, to: msg.to ?? thread.id },
              (value.contacts ?? []) as AnyRec[],
              fromMe,
            );
            if (normalized) events.push({ kind: fromMe ? "message.out" : "message.in", message: normalized });
          }
        }
      }



      // حالات التسليم/القراءة + أخطاء الإرسال
      for (const st of (value.statuses ?? []) as AnyRec[]) {
        const raw = String(st.status ?? "");
        if (raw === "sent" || raw === "delivered" || raw === "read") {
          if (st.id) events.push({ kind: "message.status", externalId: String(st.id), status: raw });
        }
        if (raw === "failed") {
          const err = (st.errors ?? [])[0] ?? {};
          events.push({
            kind: "connection.state",
            state: "connected",
            rawState: "send_failed",
            statusReason: err.code ?? null,
            raw: { title: err.title ?? null, details: err.error_data?.details ?? null },
          });
        }
      }

      // تغيّرات حالة الرقم/الحساب من Meta
      if (change.field === "account_update" || change.field === "phone_number_quality_update") {
        const eventName = String(value.event ?? value.current_limit ?? "");
        const banned = /ban|disable|restrict/i.test(eventName);
        events.push({
          kind: "connection.state",
          state: banned ? "disconnected" : "connected",
          rawState: eventName || change.field,
          statusReason: banned ? "restricted" : null,
          raw: value,
        });
      }
    }
  }

  return { accountRef, events };
}
