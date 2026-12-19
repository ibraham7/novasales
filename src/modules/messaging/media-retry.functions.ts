import { createServerFn } from "@tanstack/react-start";
import { z } from "@/lib/validation";

/**
 * «إعادة التحميل» on a media message saved without its file (the download from WhatsApp failed at the time): asks the WhatsApp
 * account for the file again and stores it the same way the webhook does. Only someone who may open this chat can ask.
 */
export const retryMessageMediaFn = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ messageId: z.string().uuid() }).parse(d))
  .handler(async ({ data }): Promise<{ ok: boolean; reason?: string }> => {
    const { getWorkspace, supabaseAdmin } = await import("@/platform/workspace/workspace.server");
    const { requireAnyPermission } = await import("@/platform/rbac/rbac.server");
    const { canAccessOpportunityRow, getOpportunityVisibility } = await import("@/platform/rbac/data-scope.server");
    const db = supabaseAdmin as any;
    const { organizationId } = await getWorkspace();
    const access = await requireAnyPermission(["messaging.send", "crm.opportunities.view", "opportunities.view", "opportunities.view_department", "opportunities.view_own"]);

    const { data: msg } = await db
      .from("msg_messages")
      .select("id, session_id, external_id, direction, message_type, media_url, media_meta")
      .eq("id", data.messageId)
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (!msg) return { ok: false, reason: "الرسالة مش موجودة" };
    if (msg.media_url) return { ok: true };
    if (!msg.external_id || !msg.message_type || msg.message_type === "text") return { ok: false, reason: "ما في ملف بهالرسالة" };

    const { data: sess } = await db.from("msg_sessions").select("id, channel_account_id, peer_identifier").eq("id", msg.session_id).eq("organization_id", organizationId).maybeSingle();
    if (!sess?.channel_account_id) return { ok: false, reason: "المحادثة مش مربوطة برقم واتساب" };
    const { data: link } = await db.from("crm_opportunity_sessions").select("opportunity_id").eq("organization_id", organizationId).eq("session_ref", sess.id).maybeSingle();
    if (link?.opportunity_id) {
      const { data: opp } = await db.from("opp_opportunities").select("owner_agent_id, department_id").eq("id", link.opportunity_id).eq("organization_id", organizationId).maybeSingle();
      if (!opp || !canAccessOpportunityRow(access, opp)) return { ok: false, reason: "ما عندك صلاحية على هالمحادثة" };
    } else if (getOpportunityVisibility(access) !== "all") {
      return { ok: false, reason: "ما عندك صلاحية على هالمحادثة" };
    }

    const meta: Record<string, any> = { ...(msg.media_meta ?? {}) };
    const { opDownloadMedia } = await import("@/modules/channels/whatsapp/channel-ops.server");
    // Someone is waiting on the button, so a big file gets up to 90 seconds (the webhook only waits 8).
    const failed: { text: string | null } = { text: null };
    const dl: any = await opDownloadMedia(
      sess.channel_account_id,
      { id: meta.media_id ?? msg.external_id, remoteJid: sess.peer_identifier, fromMe: msg.direction === "outbound" },
      { timeoutMs: 90_000 },
    ).catch((e: unknown) => {
      failed.text = e instanceof Error ? e.message : String(e);
      console.warn("[media-retry] download failed", failed.text);
      return null;
    });
    if (!dl?.base64) {
      return {
        ok: false,
        reason: failed.text?.includes("لم يستجب")
          ? "واتساب تأخّر بالرد (الملف كبير أو الاتصال بطيء). جرّب مرة تانية بعد شوي"
          : failed.text
            ? "صار خطأ وقت طلب الملف من واتساب. جرّب مرة تانية، وإذا تكرر ابعتلي اللوغ"
            : "واتساب ما رجّع الملف (ممكن انحذف من عنده أو انتهت صلاحيته)",
      };
    }

    const bytes = Uint8Array.from(atob(dl.base64), (c) => c.charCodeAt(0));
    const mime = dl.mimetype ?? meta.mime_type ?? "application/octet-stream";
    const { withExtension } = await import("./file-name");
    const safeName = withExtension((String(meta.file_name ?? "") || `file-${msg.external_id}`).replace(/[^\w.\-]+/g, "_").slice(0, 120) || "file", mime);
    const path = `chat-media/${organizationId}/${sess.id}/${Date.now()}-${safeName}`;
    const { error: upErr } = await db.storage.from("crm-files").upload(path, bytes, { contentType: mime, upsert: false });
    if (upErr) return { ok: false, reason: "ما قدرنا نحفظ الملف" };
    delete meta.download_failed;
    await db
      .from("msg_messages")
      .update({ media_url: `crm-files/${path}`, media_meta: { ...meta, file_name: safeName, mime_type: mime, size: bytes.length } })
      .eq("id", msg.id)
      .eq("organization_id", organizationId);
    return { ok: true };
  });
