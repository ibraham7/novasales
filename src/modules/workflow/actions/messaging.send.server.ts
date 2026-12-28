import { registerAction, type ActionHandler } from "./registry.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { opSendText, sentExternalId } from "@/modules/channels/whatsapp/channel-ops.server";
import { resolveAccountProvider } from "@/modules/channels/whatsapp/registry.server";
import { attachmentLabel, attachmentMime, messageParts, parseAttachment, sendParts, storedUrl } from "@/modules/campaigns/attachment";
import { sendAttachment } from "@/modules/campaigns/attachment.server";

const db = supabaseAdmin as any;

// messaging.send — { channel, channel_account_id, phone?, contact_id?, template_id?, template_version?, body?, variables? }
const messagingSend: ActionHandler = async (config, ctx) => {
  const channel = String(config.channel ?? "whatsapp");
  const accountId = String(config.channel_account_id ?? "");
  if (!accountId) return { ok: false, error: "channel_account_id required" };

  // Resolve phone
  let phone = config.phone as string | undefined;
  const contactId =
    (config.contact_id as string | undefined) ??
    (ctx.triggerPayload?.contact_id as string | undefined) ??
    (ctx.runContext?.contact_id as string | undefined);
  if (!phone && contactId) {
    const { data: cp } = await db
      .from("crm_contact_points")
      .select("identifier")
      .eq("organization_id", ctx.organizationId)
      .eq("contact_id", contactId)
      .eq("channel_type", channel)
      .maybeSingle();
    phone = cp?.identifier;
  }
  if (!phone) return { ok: false, error: "no_phone" };

  // Resolve text
  let body = config.body as string | undefined;
  let mediaUrl: string | null = null;
  if (!body && config.template_id) {
    const templateId = String(config.template_id);
    const version = Number(config.template_version ?? 0);
    const tv = version
      ? await db
          .from("cmp_template_versions")
          .select("body,media_url")
          .eq("organization_id", ctx.organizationId)
          .eq("template_id", templateId)
          .eq("version", version)
          .maybeSingle()
      : await db
          .from("cmp_templates")
          .select("body,media_url")
          .eq("organization_id", ctx.organizationId)
          .eq("id", templateId)
          .maybeSingle();
    body = tv.data?.body;
    mediaUrl = tv.data?.media_url ?? null;
  }
  if (!body) return { ok: false, error: "no_body" };
  const attachment = parseAttachment(mediaUrl);
  // Never send the text alone in place of a photo we cannot read.
  if (mediaUrl && !attachment) return { ok: false, error: "مرفق القالب غير صالح؛ أعد إرفاقه" };

  // Variable interpolation ({{var}})
  const variables = (config.variables ?? {}) as Record<string, unknown>;
  body = body.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_m, k) => {
    const v = variables[k] ?? (ctx.triggerPayload as any)?.[k];
    return v == null ? "" : String(v);
  });

  // Load channel account for external_ref
  const { data: acc } = await db
    .from("msg_channel_accounts")
    .select("id, external_ref, organization_id")
    .eq("organization_id", ctx.organizationId)
    .eq("id", accountId)
    .maybeSingle();
  if (!acc?.external_ref) return { ok: false, error: "account_unavailable" };

  // Risk layer: automated/cold outreach respects observation window, quotas and
  // the circuit breaker.
  const remoteJidForGuard = `${phone}@s.whatsapp.net`;
  const { data: knownSession } = await db
    .from("msg_sessions")
    .select("id")
    .eq("organization_id", ctx.organizationId)
    .eq("channel_account_id", accountId)
    .eq("peer_identifier", remoteJidForGuard)
    .maybeSingle();
  const risk = await import("@/modules/risk/risk.server");
  const guard = await risk.riskGuard({
    orgId: ctx.organizationId,
    accountId,
    source: String(config.risk_source ?? "automation") as any,
    peer: remoteJidForGuard,
    isNewConversation: !knownSession,
  });
  if (!guard.allowed) return { ok: false, error: guard.reason ?? "risk_blocked" };

  const ref = await resolveAccountProvider(accountId).catch((e: Error) => e);
  if (ref instanceof Error) return { ok: false, error: ref.message };
  if (!ref.provider.isConfigured()) return { ok: false, error: "مزود واتساب غير مهيأ للإرسال" };

  let sessionId: string | undefined = knownSession?.id;
  // The chat of this customer on this number, opened with the first message that goes out.
  const touchSession = async (preview: string) => {
    const last = { last_message_preview: preview.slice(0, 500), last_message_at: new Date().toISOString() };
    if (!sessionId) {
      // The customer may have written while we were sending.
      const { data: existing } = await db
        .from("msg_sessions")
        .select("id")
        .eq("organization_id", ctx.organizationId)
        .eq("channel_account_id", accountId)
        .eq("peer_identifier", remoteJidForGuard)
        .maybeSingle();
      sessionId = existing?.id;
    }
    if (sessionId) {
      await db.from("msg_sessions").update(last).eq("id", sessionId);
      return;
    }
    const { data: s } = await db
      .from("msg_sessions")
      .insert({
        organization_id: ctx.organizationId,
        channel_account_id: accountId,
        external_thread_id: remoteJidForGuard,
        peer_identifier: remoteJidForGuard,
        ...last,
      })
      .select("id")
      .single();
    sessionId = s?.id;
  };

  const { externalId, error } = await sendParts(messageParts(body, attachment), {
    send: async (part) =>
      sentExternalId(
        part.type === "text"
          ? await opSendText(accountId, phone, part.text)
          : await sendAttachment(accountId, phone, part.attachment, part.caption),
      ),
    onSent: async (part, id) => {
      const firstOfNewChat = !sessionId;
      const content = part.type === "text" ? part.text : part.caption;
      await touchSession(content ?? (part.type === "media" ? attachmentLabel(part.attachment.kind) : ""));
      if (sessionId)
        await db.from("msg_messages").insert({
          organization_id: ctx.organizationId,
          session_id: sessionId,
          direction: "outbound",
          message_type: part.type === "text" ? "text" : part.attachment.kind,
          content,
          status: "sent",
          external_id: id,
          ...(part.type === "media"
            ? {
                media_url: storedUrl(part.attachment),
                media_meta: {
                  auto: true,
                  file_name: part.attachment.name,
                  mime_type: attachmentMime(part.attachment.kind, part.attachment.path),
                  size: part.attachment.size,
                },
              }
            : { media_meta: { auto: true } }),
        });
      await risk.recordOutbound({ orgId: ctx.organizationId, accountId, isNewConversation: firstOfNewChat });
    },
    pause: () => new Promise((resolve) => setTimeout(resolve, 1500 + Math.random() * 1500)),
  });
  if (error) {
    await risk.recordHealthEvent({
      orgId: ctx.organizationId,
      accountId,
      eventType: "send_failed",
      detail: { error },
    });
    return { ok: false, error };
  }

  return { ok: true, output: { sent: true, session_id: sessionId, external_id: externalId, phone } };
};

export function register() {
  registerAction("messaging.send", messagingSend);
}
