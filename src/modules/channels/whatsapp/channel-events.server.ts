/**
 * منطق النظام لأحداث القنوات — مشترك بين كل المحرّكات.
 * يستقبل أحداثاً موحّدة (NormalizedEvent) فقط: لا يعرف Evolution ولا WAHA.
 */
import { REMOVED } from "./same-number";
import type { NormalizedEvent, NormalizedMessage } from "./provider";
import { shouldClearOnPhoneRead } from "./read-rules";
import { isFreshMessage } from "./agent-start";
import { lateFields } from "@/modules/messaging/late-message";
import { getProvider } from "./registry.server";

type Db = any;

type AccountCtx = {
  accountId: string;
  orgId: string;
  ownerUserId: string | null;
  externalRef: string;
  providerId: string;
};

export async function handleProviderWebhook(providerId: string, payload: unknown) {
  const provider = getProvider(providerId);
  const { accountRef, events } = provider.normalizeWebhook(payload);
  if (!accountRef || !events.length) return;

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const db = supabaseAdmin as Db;
  const { data: acc } = await db
    .from("msg_channel_accounts")
    .select("id, organization_id, owner_user_id, external_ref, status")
    .eq("external_ref", accountRef)
    .maybeSingle();
  if (!acc) {
    console.log("[WA_WEBHOOK] no channel account for ref", accountRef);
    return;
  }
  const ctx: AccountCtx = {
    accountId: acc.id,
    orgId: acc.organization_id,
    ownerUserId: acc.owner_user_id ?? null,
    externalRef: accountRef,
    providerId,
  };
  // Bookkeeping only; it must not hold up storing the message.
  const stamped = db
    .from("msg_channel_accounts")
    .update({ last_webhook_at: new Date().toISOString() })
    .eq("id", ctx.accountId)
    .then(
      () => undefined,
      () => undefined,
    );

  for (const event of events) {
    // A deleted number takes in nothing; only a real new link brings it back.
    if (acc.status === REMOVED && event.kind !== "connection.state") continue;
    try {
      await handleOne(db, ctx, event);
    } catch (e) {
      if (e instanceof RecordMoved) {
        // The number's record (or the chat) was joined into an older one while this message was being saved: save it there.
        await retryOnCurrentRecord(db, ctx, event).catch((again) => console.error("[WA_WEBHOOK] message lost after a join", event.kind, again));
        continue;
      }
      console.error("[WA_WEBHOOK] handler error", event.kind, e);
    }
  }
  await stamped;
}

/** The record or chat a message was being saved to no longer exists. */
class RecordMoved extends Error {}
const isGone = (error: { code?: string } | null | undefined) => error?.code === "23503";

async function retryOnCurrentRecord(db: Db, ctx: AccountCtx, event: NormalizedEvent) {
  const { data: acc } = await db.from("msg_channel_accounts").select("id, owner_user_id").eq("external_ref", ctx.externalRef).maybeSingle();
  if (!acc) throw new Error("no record holds this session");
  ctx.accountId = acc.id;
  ctx.ownerUserId = acc.owner_user_id ?? null;
  await handleOne(db, ctx, event);
}

/**
 * A message written while the number was unlinked (catch-up.ts). It only enters the chat, under its own time: no notification,
 * no automation, no assistant, and it does not count against the number's sending limits.
 */
export async function saveMissedMessage(db: Db, ctx: AccountCtx, msg: NormalizedMessage, waiting: boolean) {
  await onMessage(db, ctx, msg, { waiting });
}

async function handleOne(db: Db, ctx: AccountCtx, event: NormalizedEvent) {
  switch (event.kind) {
    case "connection.state":
      return onConnectionState(db, ctx, event);
    case "qr.updated":
      return onQr(db, ctx, event.base64);
    case "message.reaction":
      return onReaction(db, ctx, event);
    case "message.in":
    case "message.out":
      return onMessage(db, ctx, event.message);
    case "message.status":
      return onStatus(db, ctx, event);
    case "chat.read":
      return onChatRead(db, event.peer);
    case "label.saved":
      return (await import("./stage-labels.server")).rememberLabel(ctx, event);
  }
}

async function onConnectionState(
  db: Db,
  ctx: AccountCtx,
  event: Extract<NormalizedEvent, { kind: "connection.state" }>,
) {
  const status = event.state === "unknown" ? (event.rawState ?? "unknown") : event.state;
  const { data: prevAcc } = await db
    .from("msg_channel_accounts")
    .select("status")
    .eq("id", ctx.accountId)
    .maybeSingle();
  // The engine's goodbye after someone deleted the number: it stays deleted (only linking it again brings it back).
  if (prevAcc?.status === REMOVED && status !== "connected") return;
  const patch: Record<string, unknown> = { status };
  if (status === "connected") patch.last_connected_at = new Date().toISOString();
  const save = db.from("msg_channel_accounts").update(patch).eq("id", ctx.accountId);
  await (status === "connected" ? save : save.neq("status", REMOVED));
  if (status === "connected") {
    await db
      .from("plugin_whatsapp_evolution_instances")
      .update({ qr_code: null })
      .eq("channel_account_id", ctx.accountId);
  }

  if (status === "connected") {
    // The same number linked again through a new session goes back to its old record, with all its chats.
    const { onNumberConnected } = await import("./same-number.server");
    ctx.accountId = (await onNumberConnected(ctx.orgId, ctx.accountId, event.phone)).accountId;
  }

  const risk = await import("@/modules/risk/risk.server");
  // طبقة المخاطر: تكرار الفصل/الوصل مؤشر مبكر على رقم حساس.
  if (prevAcc?.status !== status && (status === "disconnected" || status === "connected")) {
    await risk.recordHealthEvent({
      orgId: ctx.orgId,
      accountId: ctx.accountId,
      eventType: status === "disconnected" ? "disconnected" : "reconnected",
      detail: {
        state: event.rawState ?? null,
        previous: prevAcc?.status ?? null,
        provider: ctx.providerId,
      },
    });
  }
  // اكتشاف تلقائي للتقييد من أحداث المزوّد.
  const reason = risk.detectRestrictionReason({
    state: event.rawState,
    statusReason: event.statusReason,
    raw: event.raw,
  });
  if (reason) {
    await risk.openRestriction({
      orgId: ctx.orgId,
      accountId: ctx.accountId,
      source: "automatic",
      reason,
    });
  } else if (status === "connected") {
    await risk.closeRestriction(ctx.accountId);
    if (prevAcc?.status && prevAcc.status !== "connected") {
      await db
        .from("msg_channel_accounts")
        .update({ last_relinked_at: new Date().toISOString() })
        .eq("id", ctx.accountId);
    }
  }
}

async function onQr(db: Db, ctx: AccountCtx, base64: string) {
  await db
    .from("plugin_whatsapp_evolution_instances")
    .update({ qr_code: base64 })
    .eq("channel_account_id", ctx.accountId);
  await db.from("msg_channel_accounts").update({ status: "connecting" }).eq("id", ctx.accountId).neq("status", REMOVED);
}

async function onReaction(
  db: Db,
  ctx: AccountCtx,
  event: Extract<NormalizedEvent, { kind: "message.reaction" }>,
) {
  const { data: target } = await db
    .from("msg_messages")
    .select("id, reactions")
    .eq("organization_id", ctx.orgId)
    .eq("external_id", event.targetExternalId)
    .maybeSingle();
  if (!target) return;
  const current: any[] = Array.isArray(target.reactions) ? target.reactions : [];
  const peerKey = `peer:${event.peer}`;
  const others = current.filter((r: any) => r?.user_id !== peerKey);
  const next = event.emoji
    ? [
        ...others,
        {
          user_id: peerKey,
          name: event.actorName ?? "العميل",
          emoji: event.emoji,
          at: new Date().toISOString(),
        },
      ]
    : others;
  await db.from("msg_messages").update({ reactions: next }).eq("id", target.id);
}

async function onMessage(db: Db, ctx: AccountCtx, msg: NormalizedMessage, missed?: { waiting: boolean }) {
  const { orgId, accountId } = ctx;
  const { fromMe, externalId, peer, identifier: phone, pushName, profilePicUrl: payloadPic } = msg;
  const identity = await import("./conversation-identity");
  const ids = identity.identityOf(msg);

  // Echo of one of our own outgoing messages? (checked alongside the customer lookup)
  const duplicateStep = externalId
    ? db.from("msg_messages").select("id").eq("external_id", externalId).limit(1)
    : Promise.resolve({ data: null });

  // 1) The customer: found by ANY id the message carries (number, hidden id, or the number WhatsApp gives next to it), so the
  //    two halves of one conversation never open two customer cards. Two cards found to be one person are joined.
  let fetchProfilePicture: (() => Promise<void>) | null = null;
  const contactStep = (async (): Promise<string | null> => {
    const found = await identity.findCustomer(db, orgId, ids);
    let contactId = found.contactId;
    for (const other of found.duplicates) {
      if (contactId) contactId = await identity.joinCustomers(db, orgId, contactId, other);
    }
    if (contactId) {
      const learned = await identity.rememberIds(db, orgId, contactId, ids).catch((e) => {
        console.warn("[identity] ids not saved", e instanceof Error ? e.message : e);
        return false;
      });
      // We just learned this customer has a second id: their two chats on this account (if any) become one.
      if (learned || found.duplicates.length) {
        await identity.joinChats(db, orgId, accountId, contactId).catch((e) => console.warn("[identity] chats not joined", e instanceof Error ? e.message : e));
      }
      if (!fromMe) {
        const patch: Record<string, unknown> = { last_activity_at: new Date().toISOString() };
        if (payloadPic) patch.avatar_url = payloadPic;
        await Promise.all([
          db.from("crm_contacts").update(patch).eq("id", contactId),
          // Contacts first seen through our own message have no name; take the customer's
          // WhatsApp name, but never overwrite a name the team entered.
          pushName ? db.from("crm_contacts").update({ display_name: pushName }).eq("id", contactId).is("display_name", null) : null,
          pushName ? db.from("crm_contacts").update({ full_name: pushName }).eq("id", contactId).is("full_name", null) : null,
        ]);
      }
      return contactId;
    }
    const safeName = !fromMe && pushName ? pushName : null;
    const safeAvatar = !fromMe ? (payloadPic ?? null) : null;
    const { data: c } = await db
      .from("crm_contacts")
      .insert({
        organization_id: orgId,
        display_name: safeName,
        full_name: safeName,
        avatar_url: safeAvatar,
        lifecycle_stage: "lead",
        last_activity_at: new Date().toISOString(),
      })
      .select()
      .single();
    if (!c) return null;
    await identity.rememberIds(db, orgId, c.id, ids).catch((e) => console.warn("[identity] ids not saved", e instanceof Error ? e.message : e));
    if (!safeAvatar) {
      // A call to WhatsApp: done after the message is stored. The real number gives a picture more often than a hidden id.
      const askFor = ids.phone ?? (peer.endsWith("@lid") ? peer : phone);
      fetchProfilePicture = async () => {
        const { opGetProfilePicture } = await import("./channel-ops.server");
        const url = await opGetProfilePicture(accountId, askFor);
        if (url) {
          await db.from("crm_contacts").update({ avatar_url: url }).eq("id", c.id);
          // WhatsApp's link stops working after a while: keep our own copy too.
          const { saveAvatarFromUrl } = await import("@/modules/messaging/avatar.server");
          await saveAvatarFromUrl(orgId, c.id, url);
        }
      };
    }
    return c.id as string;
  })();

  // 2) الجلسة
  const previewText =
    msg.text.trim() ||
    (msg.mediaKind === "image"
      ? "📷 صورة"
      : msg.mediaKind === "video"
        ? "🎬 فيديو"
        : msg.mediaKind === "audio"
          ? "🎙️ رسالة صوتية"
          : msg.mediaKind === "document"
            ? `📎 ${msg.mediaFileName ?? "ملف"}`
            : "");

  const [contactId, { data: dupe }] = await Promise.all([contactStep, duplicateStep]);

  // The chat: the one under this message's own id, else the chat this customer already has under their other id.
  const sessionStep = (async (): Promise<string | null> => {
    const existingSess = await identity.findChat(db, orgId, accountId, peer, contactId);

    let sessionId: string;
    if (existingSess?.id) {
      sessionId = existingSess.id;
      if (existingSess.peer_identifier !== peer) console.log(`[identity] message under ${peer.split("@")[1] ?? "id"} joined the customer's existing chat ${sessionId}`);
      const patch: Record<string, unknown> = {
        last_message_preview: previewText.slice(0, 500),
        last_message_at: new Date().toISOString(),
      };
      if (missed) {
        // An old message moves the chat up only if nothing newer is there.
        const { data: cur } = await db.from("msg_sessions").select("last_message_at").eq("id", sessionId).maybeSingle();
        if (cur?.last_message_at && Date.parse(cur.last_message_at) >= Date.parse(msg.occurredAt)) {
          delete patch.last_message_preview;
          delete patch.last_message_at;
        } else patch.last_message_at = msg.occurredAt;
      }
      if (!fromMe && pushName) patch.push_name = pushName;
      if (!fromMe && payloadPic) patch.profile_pic_url = payloadPic;
      if (Object.keys(patch).length) await db.from("msg_sessions").update(patch).eq("id", sessionId);
      let unread = !fromMe;
      if (missed && unread) {
        // Already answered, in that stretch or since the number came back: not unread.
        const { data: answer } = missed.waiting
          ? await db.from("msg_messages").select("id").eq("session_id", sessionId).eq("direction", "outbound").gte("created_at", msg.occurredAt).limit(1)
          : { data: [{}] };
        unread = !answer?.length;
      }
      if (unread) {
        // One atomic +1 (two close messages no longer lose a count). Falls back to the old way until the SQL file is run.
        const { error: bumpError } = await db.rpc("msg_session_bump_unread", { p_session: sessionId });
        if (bumpError) await db.from("msg_sessions").update({ unread_count: (existingSess.unread_count ?? 0) + 1 }).eq("id", sessionId);
      }
    } else {
      const { data: s, error: sErr } = await db
        .from("msg_sessions")
        .insert({
          organization_id: orgId,
          channel_account_id: accountId,
          external_thread_id: peer,
          peer_identifier: peer,
          push_name: !fromMe && pushName ? pushName : null,
          profile_pic_url: !fromMe ? (payloadPic ?? null) : null,
          last_message_preview: previewText.slice(0, 500),
          last_message_at: missed ? msg.occurredAt : new Date().toISOString(),
          unread_count: fromMe || missed?.waiting === false ? 0 : 1,
        })
        .select()
        .single();
      if (isGone(sErr)) throw new RecordMoved();
      if (sErr) console.error("[WA_WEBHOOK] session insert err", sErr);
      if (!s) return null;
      sessionId = s.id;
    }
    return sessionId;
  })();

  const resolvedSessionId = await sessionStep;
  if (!resolvedSessionId) return;
  const sessionId = resolvedSessionId;
  if (dupe && dupe.length > 0) {
    if (fetchProfilePicture) await (fetchProfilePicture as () => Promise<void>)().catch(() => {});
    return;
  }

  // 3) الوسائط → تنزيل من المزوّد ورفع للتخزين
  let mediaStoredUrl: string | null = null;
  const mediaMeta: Record<string, unknown> = {};
  if (msg.rawKind) mediaMeta.raw_kind = msg.rawKind;
  if (msg.rich) mediaMeta.rich = msg.rich;
  if (msg.ad) mediaMeta.ad = msg.ad;
  if (msg.mediaKind) {
    // What the file is, kept even when the download below fails, so the chat can say it and fetch it again later.
    if (msg.mediaFileName) mediaMeta.file_name = msg.mediaFileName;
    if (msg.mediaMime) mediaMeta.mime_type = msg.mediaMime;
    if (msg.mediaId) mediaMeta.media_id = msg.mediaId;
  }
  if (msg.mediaKind && externalId) {
    try {
      const { opDownloadMedia } = await import("./channel-ops.server");
      // بعض المزوّدين (واتساب الرسمي) يعطون معرّف وسائط مستقلاً عن معرّف الرسالة.
      const dl = await opDownloadMedia(accountId, {
        id: msg.mediaId ?? externalId,
        remoteJid: peer,
        fromMe,
      });
      if (dl?.base64) {
        const buf = Buffer.from(dl.base64, "base64");
        const mime = dl.mimetype ?? msg.mediaMime ?? "application/octet-stream";
        const { withExtension } = await import("@/modules/messaging/file-name");
        const safeName =
          withExtension((msg.mediaFileName ?? `file-${externalId}`).replace(/[^\w.\-]+/g, "_").slice(0, 120) || "file", mime);
        const path = `chat-media/${orgId}/${sessionId}/${Date.now()}-${safeName}`;
        const { error: upErr } = await db.storage
          .from("crm-files")
          .upload(path, buf, { contentType: mime, upsert: false });
        if (!upErr) {
          mediaStoredUrl = `crm-files/${path}`;
          mediaMeta.file_name = safeName;
          mediaMeta.mime_type = mime;
          mediaMeta.size = buf.length;
          if (msg.ptt) mediaMeta.ptt = true;
        } else {
          console.warn("[WA_WEBHOOK] media upload failed", upErr);
        }
      }
    } catch (e) {
      console.warn("[WA_WEBHOOK] media download error", e);
    }
  }

  if (msg.mediaKind && !mediaStoredUrl) mediaMeta.download_failed = true;
  // Sent from the agent's own phone: remember who that was (the number's owner), so reports such as the
  // response time count it. sent_by_user_id stays empty: elsewhere it tells phone messages from system ones.
  if (fromMe && ctx.ownerUserId) mediaMeta.phone_sender_id = ctx.ownerUserId;

  // WhatsApp may hold a message back: it keeps the time it was written, to stand before the replies to it.
  const late = lateFields(msg.occurredAt);
  if (late.arrived_at) mediaMeta.arrived_at = late.arrived_at;

  // «Reply» to a message: the chat shows which one, and the assistant knows what «this one» means.
  let reply: Record<string, unknown> = {};
  if (msg.quoted) {
    const { data: original } = await db.from("msg_messages").select("id,direction,content,message_type,media_meta").eq("organization_id", orgId).eq("session_id", sessionId).eq("external_id", msg.quoted.externalId).limit(1);
    const o = original?.[0];
    if (o) reply = { reply_to_message_id: o.id, reply_to_snapshot: { from_me: o.direction === "outbound", content: o.content, message_type: o.message_type, media_meta: { file_name: o.media_meta?.file_name ?? null } } };
    // Not one of ours to jump to (sent before the number was linked): its text is enough.
    else if (msg.quoted.text) reply = { reply_to_snapshot: { from_me: !fromMe, content: msg.quoted.text, message_type: "text" } };
  }

  if (missed) {
    // Time-based automations must not act on it (time-triggers.ts, auto-assign-core.ts).
    mediaMeta.caught_up = true;
    // The live copy may have been saved while the file was downloading.
    const { data: twin } = await db.from("msg_messages").select("id").eq("external_id", externalId).limit(1);
    if (twin?.length) return;
  }

  // 4) الرسالة (التكرار — صدى رسائلنا الصادرة — تم فحصه أعلاه)
  const { data: stored, error: msgErr } = await db.from("msg_messages").insert({
    organization_id: orgId,
    session_id: sessionId,
    external_id: externalId,
    direction: fromMe ? "outbound" : "inbound",
    message_type: msg.mediaKind ?? "text",
    content: msg.text || null,
    media_url: mediaStoredUrl,
    media_meta: mediaMeta,
    status: fromMe ? "sent" : "received",
    ...reply,
    ...(missed ? { created_at: msg.occurredAt } : late.created_at ? { created_at: late.created_at } : {}),
  }).select("id").maybeSingle();
  if (isGone(msgErr)) throw new RecordMoved();
  if (msgErr) console.error("[WA_WEBHOOK] message insert err", msgErr);

  // A voice note (of the last day, not replayed history) is written out at once, from either side, where the organization has a Gemini key. Never delays the intake.
  if (stored && msg.mediaKind === "audio" && mediaStoredUrl && Date.now() - new Date(msg.occurredAt).getTime() < 86_400_000) {
    void import("@/modules/mcp/media.server")
      .then((m) => m.writeOutVoices([{ id: stored.id, organization_id: orgId, message_type: "audio", media_url: mediaStoredUrl, media_meta: mediaMeta }], 0, true))
      .catch((e) => console.warn("[voice-text] not written out", e instanceof Error ? e.message : e));
  }

  // 5) طبقة المخاطر: الرسائل الصادرة من جوال المندوب تُحسب على سقوف الرقم أيضاً
  if (!missed) {
    const risk = await import("@/modules/risk/risk.server");
    if (fromMe)
      await risk.recordOutbound({ orgId, accountId, isNewConversation: false, origin: "phone" });
    else await risk.recordInbound(accountId);
  }

  // 6) حدث النطاق
  if (!missed) await db.from("domain_events").insert({
    organization_id: orgId,
    event_type: fromMe ? "messaging.message.sent" : "messaging.message.received",
    aggregate_type: "msg_session",
    aggregate_id: sessionId,
    payload: {
      session_id: sessionId,
      channel: "whatsapp",
      provider: ctx.providerId,
      peer,
      text: msg.text.slice(0, 1000),
      external_id: externalId,
    },
  });

  await ensureOpportunity(db, ctx, { phone, sessionId, fromMe, occurredAt: msg.occurredAt, contactId: contactId ?? undefined, quiet: Boolean(missed) });
  if (msg.ad) await import("@/modules/crm/ticket-ads.server").then((m) => m.addChatAd(db, orgId, sessionId, msg.ad!)).catch((e) => console.warn("[ads] ticket ad not saved", e instanceof Error ? e.message : e));

  // The agent wrote from their phone: that is the first contact too, so the ticket leaves the first
  // stage, as when they write from the system. Old messages replayed after a reconnect do not count.
  if (!missed && fromMe && ctx.ownerUserId && isFreshMessage(msg.occurredAt)) {
    const { advanceAfterFirstContactSafe } = await import("@/modules/crm/first-contact.server");
    await advanceAfterFirstContactSafe(db, orgId, sessionId, ctx.ownerUserId);
  }

  // The person who owns the ticket hears about the customer's message on their phone/computer (Web Push).
  // Only live messages (not history replayed after a reconnect).
  if (!missed && !fromMe && Date.now() - new Date(msg.occurredAt).getTime() < 10 * 60_000) {
    void import("@/modules/notifications/events.server")
      .then((m) => m.notifyIncomingMessage({ organizationId: orgId, sessionId, externalId, accountOwnerUserId: ctx.ownerUserId ?? null, pushName: pushName ?? null, peer, text: msg.text, mediaKind: msg.mediaKind ?? null }))
      .catch((e) => console.warn("[push] incoming message notice failed", e instanceof Error ? e.message : e));
  }

  // The AI assistant answers a live message, where a manager switched it on (off everywhere by default). Never delays or breaks the intake.
  if (!missed && !fromMe && !msgErr && Date.now() - new Date(msg.occurredAt).getTime() < 10 * 60_000) {
    void import("@/modules/ai-reply/worker.server")
      .then((m) => m.queueAiReply({ organizationId: orgId, sessionId, accountId }))
      .catch((e) => console.warn("[ai-reply] not queued", e instanceof Error ? e.message : e));
  }

  // A reply to an outbound campaign (or a request to stop) is recorded in the background.
  if (!fromMe) {
    void import("@/modules/marketing/outbound-core")
      .then((m) => m.handleInboundReply(db, { organizationId: orgId, phone: msg.altIdentifier ?? phone, jid: peer.endsWith("@lid") && !msg.altIdentifier ? phone : undefined, text: msg.text ?? "" }))
      .catch((e) => console.warn("[outbound] reply tracking failed", e instanceof Error ? e.message : e));
  }

  if (fetchProfilePicture) {
    await (fetchProfilePicture as () => Promise<void>)().catch((e) =>
      console.warn("[WA_WEBHOOK] profile picture fetch failed", e),
    );
  }
}

/**
 * تفاعل CRM: ضمان وجود فرصة مفتوحة للعميل + ربط الجلسة بها.
 * يعمل على الرسائل الواردة والصادرة لتحديد المرحلة الصحيحة:
 *   * صاحب الرقم مندوب (sales) → المرحلة الثانية "تم التواصل"
 *   * مشرف/أدمن → المرحلة الأولى "عميل جديد"
 */
export async function ensureOpportunity(
  db: Db,
  ctx: AccountCtx,
  args: {
    phone: string;
    sessionId: string;
    fromMe: boolean;
    /** When the message was sent: an agent-started chat only becomes a ticket if the message is fresh (not replayed history). */
    occurredAt?: string;
    /** The catch-up job has already limited itself to recent chats, so the freshness check is not needed again. */
    trustRecent?: boolean;
    /** Other channels pass their own; WhatsApp keeps the defaults. */
    channelType?: string;
    source?: string;
    sourceLabel?: string;
    /** The customer, when the caller already knows them (found by any of their WhatsApp ids). */
    contactId?: string;
    /** A message from while the number was unlinked: the ticket opens without running automations or notices. */
    quiet?: boolean;
  },
) {
  const channelType = args.channelType ?? "whatsapp";
  // The agent wrote first, from their own number: the chat becomes a ticket owned by that agent, in the FIRST stage.
  const agentStart = args.fromMe && channelType === "whatsapp" && (args.trustRecent === true || isFreshMessage(args.occurredAt));
  let createdByAgent = false;
  const source = agentStart ? "whatsapp_outbound" : (args.source ?? "whatsapp_inbound");
  const { orgId, accountId, ownerUserId } = ctx;
  const { findContactByPhone } = await import("@/modules/crm/phone-match.server");
  const contactId = args.contactId ?? (await findContactByPhone(db, orgId, channelType, args.phone))?.contactId;
  if (!contactId) return;

  let ownerIsSales = false;
  let accountDepartmentId: string | undefined;
  if (ownerUserId) {
    const [{ data: appRoleRow }, { data: rbacRoleRows }, { data: deptLinks }] = await Promise.all([
      db
        .from("user_roles")
        .select("role")
        .eq("user_id", ownerUserId)
        .eq("role", "sales")
        .maybeSingle(),
      db
        .from("rbac_user_roles")
        .select("rbac_roles(key)")
        .eq("user_id", ownerUserId)
        .eq("organization_id", orgId),
      db
        .from("msg_channel_account_departments")
        .select("department_id")
        .eq("account_id", accountId)
        .limit(1),
    ]);
    ownerIsSales =
      Boolean(appRoleRow?.role) ||
      Boolean((rbacRoleRows ?? []).some((row: any) => row.rbac_roles?.key === "sales"));
    accountDepartmentId = (deptLinks ?? [])[0]?.department_id as string | undefined;
  }

  const { data: linked } = await db
    .from("crm_opportunity_sessions")
    .select("opportunity_id")
    .eq("organization_id", orgId)
    .eq("session_ref", args.sessionId)
    .maybeSingle();

  const { data: pipe } = await db
    .from("crm_pipelines")
    .select("id")
    .eq("organization_id", orgId)
    .eq("is_default", true)
    .maybeSingle();
  const { data: stages } = pipe?.id
    ? await db
        .from("crm_pipeline_stages")
        .select("id, probability, ord")
        .eq("pipeline_id", pipe.id)
        .order("ord", { ascending: true })
    : { data: [] as any[] };
  const firstStage = stages?.[0];
  const secondStage = stages?.[1];
  const targetStage = ownerIsSales && secondStage && !agentStart ? secondStage : firstStage;
  const targetStageName = ownerIsSales && secondStage && !agentStart ? "contacted" : "new";

  let oppId: string | undefined;
  if (!linked?.opportunity_id) {
    const { data: openOpp } = await db
      .from("opp_opportunities")
      .select("id, pipeline_id, stage_id, stage, owner_agent_id, department_id")
      .eq("organization_id", orgId)
      .eq("contact_id", contactId)
      .is("outcome", null)
      .order("opened_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    oppId = openOpp?.id as string | undefined;
    if (!oppId) {
      // Incoming messages open a new ticket; so does the agent writing first from their own number (fresh messages only).
      if (!args.fromMe || agentStart) {
        const { data: newOpp, error: oppErr } = await db
          .from("opp_opportunities")
          .insert({
            organization_id: orgId,
            contact_id: contactId,
            pipeline_id: pipe?.id ?? null,
            stage_id: targetStage?.id ?? null,
            probability: targetStage?.probability ?? 10,
            stage: targetStageName,
            owner_agent_id: ownerUserId ?? null,
            department_id: accountDepartmentId ?? null,
            source,
          })
          .select("id")
          .single();
        if (oppErr) console.error("[WA_WEBHOOK] opp insert err", oppErr);
        oppId = newOpp?.id;
        createdByAgent = agentStart && Boolean(oppId);
        if (oppId && !args.quiet) {
          await db.from("domain_events").insert({
            organization_id: orgId,
            event_type: "crm.opportunity.created",
            aggregate_type: "opportunity",
            aggregate_id: oppId,
            payload: { contact_id: contactId, source },
          });
          // The agent started this chat themselves, so there is nobody to tell about a «new customer».
          if (!agentStart) void import("@/modules/notifications/events.server").then((m) =>
            m.notifyNewCustomer({
              organizationId: orgId,
              entityId: oppId!,
              contactId,
              ownerUserId: ownerUserId ?? null,
              departmentId: accountDepartmentId ?? null,
              source: args.sourceLabel ?? "واتساب",
              url: `/pipeline/${oppId}`,
            }),
          );
        }
      }
    } else {
      const patch: Record<string, unknown> = {};
      if (!openOpp.stage_id && targetStage?.id) {
        patch.pipeline_id = openOpp.pipeline_id ?? pipe?.id ?? null;
        patch.stage_id = targetStage.id;
        patch.probability = targetStage.probability ?? 10;
        patch.stage = targetStageName;
      }
      if (!openOpp.owner_agent_id && ownerUserId) patch.owner_agent_id = ownerUserId;
      if (!openOpp.department_id && accountDepartmentId) patch.department_id = accountDepartmentId;
      // A new stage or owner starts automations (they may write to the customer), so an old message changes neither.
      if (!args.quiet && Object.keys(patch).length > 0) {
        await db
          .from("opp_opportunities")
          .update(patch)
          .eq("id", openOpp.id)
          .eq("organization_id", orgId);
      }
    }
    if (oppId) {
      await db.from("crm_opportunity_sessions").insert({
        organization_id: orgId,
        opportunity_id: oppId,
        session_ref: args.sessionId,
        channel: channelType,
      });
    }
  } else {
    oppId = linked.opportunity_id as string;
    // The team moved this chat to the trash, then the customer wrote again: the ticket comes back, so the message is not lost.
    if (!args.fromMe) {
      const restore = db.from("opp_opportunities").update({ deleted_at: null, deleted_by: null }).eq("id", oppId).eq("organization_id", orgId).not("deleted_at", "is", null);
      // An old message brings it back only if it was written after the ticket was moved there.
      await (args.quiet ? restore.lt("deleted_at", args.occurredAt) : restore);
    }
  }

  if (oppId && ownerIsSales && secondStage && !createdByAgent && !args.quiet) {
    const { data: currentOpp } = await db
      .from("opp_opportunities")
      .select("stage_id, owner_agent_id, department_id")
      .eq("id", oppId)
      .eq("organization_id", orgId)
      .maybeSingle();
    const patch: Record<string, unknown> = {};
    if (currentOpp?.stage_id === firstStage?.id) {
      patch.stage_id = secondStage.id;
      patch.stage = "contacted";
      patch.probability = secondStage.probability ?? 20;
      patch.first_response_at = new Date().toISOString();
    }
    if (!currentOpp?.owner_agent_id && ownerUserId) patch.owner_agent_id = ownerUserId;
    if (!currentOpp?.department_id && accountDepartmentId)
      patch.department_id = accountDepartmentId;
    if (Object.keys(patch).length > 0) {
      await db.from("opp_opportunities").update(patch).eq("id", oppId).eq("organization_id", orgId);
    }
  }
}

/** The customer's phone can confirm a message before we finished saving it: look once more after this long. */
const STATUS_RETRY_MS = 4000;

async function onStatus(
  db: Db,
  ctx: AccountCtx,
  event: Extract<NormalizedEvent, { kind: "message.status" }>,
  retried = false,
) {
  const nowIso = new Date().toISOString();
  const isRead = event.status === "read";
  const { data: chatRows } = await db
    .from("msg_messages")
    .select("id, session_id, direction, status")
    .eq("organization_id", ctx.orgId)
    .eq("external_id", event.externalId);
  if (!chatRows?.length && !retried && event.status !== "sent")
    setTimeout(() => void onStatus(db, ctx, event, true).catch((e) => console.error("[WA_WEBHOOK] status retry", e)), STATUS_RETRY_MS);
  for (const chatMsg of (chatRows ?? []) as any[]) {
    if (!chatMsg || chatMsg.status === "deleted") continue;
    if (chatMsg.direction === "outbound") {
      const rank: Record<string, number> = {
        queued: 0,
        sending: 1,
        sent: 2,
        delivered: 3,
        read: 4,
      };
      if ((rank[event.status] ?? 0) > (rank[chatMsg.status] ?? 0)) {
        await db.from("msg_messages").update({ status: event.status }).eq("id", chatMsg.id);
      }
    } else if (isRead) {
      // The phone owner read a customer message: clear the counter only when it was the latest incoming one.
      const { data: latest } = await db
        .from("msg_messages")
        .select("id")
        .eq("session_id", chatMsg.session_id)
        .eq("organization_id", ctx.orgId)
        .eq("direction", "inbound")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (shouldClearOnPhoneRead({ readMessageId: chatMsg.id, latestInboundId: latest?.id ?? null })) {
        await db.from("msg_sessions").update({ unread_count: 0 }).eq("id", chatMsg.session_id).eq("organization_id", ctx.orgId);
      }
    }
  }

  if (event.status === "delivered") {
    await db
      .from("cmp_recipients")
      .update({ status: "delivered", delivered_at: nowIso })
      .eq("organization_id", ctx.orgId)
      .eq("external_message_id", event.externalId)
      .in("status", ["sent"]);
  } else if (isRead) {
    await db
      .from("cmp_recipients")
      .update({ status: "read", read_at: nowIso })
      .eq("organization_id", ctx.orgId)
      .eq("external_message_id", event.externalId)
      .in("status", ["sent", "delivered"]);
  }
}

/**
 * Providers' "chat unread = 0" updates fire for many reasons (sync, pin, mute...), so they no longer clear anything.
 * Kept as a no-op so an event of this kind is accepted and ignored.
 */
async function onChatRead(_db: Db, _peer: string) {}
