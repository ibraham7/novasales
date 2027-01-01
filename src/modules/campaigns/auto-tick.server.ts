/**
 * Runs due campaigns every minute inside the server process, so a launched campaign keeps sending
 * without anyone pressing «معالجة الحملات». Only on a long-running server (the VPS) and only when
 * CAMPAIGN_AUTO_TICK=1. The campaign lease stops two runs from sending the same message.
 * The same minute also sends each organization's ad conversions to its own Meta pixel.
 */
let started = false;
let running = false;

export function startCampaignTicker() {
  if (started || process.env.CAMPAIGN_AUTO_TICK !== "1") return;
  started = true;
  const run = async () => {
    if (running) return;
    running = true;
    // Not waited for: it pauses between changes and has its own guard against running twice.
    void import("@/modules/channels/whatsapp/stage-labels.server")
      .then((m) => m.tickStageLabels())
      .then(({ done, failed }) => { if (done || failed) console.log(`[stage-labels] ${done} chats labelled, ${failed} failed`); })
      .catch((error) => console.error("[stage-labels] run failed", error instanceof Error ? error.message : error));
    try {
      const { tickCampaigns } = await import("./dispatcher.server");
      const { processed } = await tickCampaigns();
      if (processed) console.log(`[campaigns] sent ${processed}`);
    } catch (error) {
      console.error("[campaigns] run failed", error instanceof Error ? error.message : error);
    }
    try {
      const { tickEmailCampaigns } = await import("@/modules/marketing/email-send.server");
      const { processed } = await tickEmailCampaigns();
      if (processed) console.log(`[email] sent ${processed}`);
    } catch (error) {
      console.error("[email] run failed", error instanceof Error ? error.message : error);
    }
    try {
      const { deliverGa4Conversions } = await import("@/modules/integrations/ga4-capi.server");
      const { sent } = await deliverGa4Conversions();
      if (sent) console.log(`[conversions] sent ${sent} to Google Analytics`);
    } catch (error) {
      console.error("[conversions] ga4 run failed", error instanceof Error ? error.message : error);
    }
    try {
      const { deliverTikTokConversions } = await import("@/modules/integrations/tiktok-capi.server");
      const { sent } = await deliverTikTokConversions();
      if (sent) console.log(`[conversions] sent ${sent} to TikTok`);
    } catch (error) {
      console.error("[conversions] tiktok run failed", error instanceof Error ? error.message : error);
    }
    try {
      const { deliverSnapConversions } = await import("@/modules/integrations/snapchat-capi.server");
      const { sent } = await deliverSnapConversions();
      if (sent) console.log(`[conversions] sent ${sent} to Snapchat`);
    } catch (error) {
      console.error("[conversions] snapchat run failed", error instanceof Error ? error.message : error);
    }
    try {
      const { tickNumberCatchUp } = await import("@/modules/channels/whatsapp/catch-up.server");
      const { saved } = await tickNumberCatchUp();
      if (saved) console.log(`[catch-up] saved ${saved} messages written while a number was unlinked`);
    } catch (error) {
      console.error("[catch-up] run failed", error instanceof Error ? error.message : error);
    }
    try {
      const { openMissingTicketsThrottled } = await import("@/modules/channels/whatsapp/chats-without-ticket.server");
      const { checked } = await openMissingTicketsThrottled();
      if (checked) console.log(`[tickets] looked at ${checked} chats without a ticket`);
    } catch (error) {
      console.error("[tickets] catch-up failed", error instanceof Error ? error.message : error);
    }
    try {
      const { tickAiReplies } = await import("@/modules/ai-reply/worker.server");
      const { processed } = await tickAiReplies();
      if (processed) console.log(`[ai-reply] caught up on ${processed}`);
    } catch (error) {
      console.error("[ai-reply] run failed", error instanceof Error ? error.message : error);
    }
    try {
      const { tickVoices } = await import("@/modules/mcp/media.server");
      const { started } = await tickVoices();
      if (started) console.log(`[voice-text] writing out ${started}`);
    } catch (error) {
      console.error("[voice-text] run failed", error instanceof Error ? error.message : error);
    }
    try {
      const { runWorkflowTick } = await import("@/modules/workflow/auto-tick.server");
      const result = await runWorkflowTick();
      if (result && (result.processed || result.failed || result.skipped)) console.log(`[workflow] processed ${result.processed}, failed ${result.failed}, skipped ${result.skipped}`);
    } catch (error) {
      console.error("[workflow] run failed", error instanceof Error ? error.message : error);
    }
    try {
      const { tickAutoAssign } = await import("@/modules/assignments/auto-assign.server");
      const { assigned } = await tickAutoAssign();
      if (assigned) console.log(`[auto-assign] assigned ${assigned}`);
    } catch (error) {
      console.error("[auto-assign] run failed", error instanceof Error ? error.message : error);
    }
    try {
      const { tickAgentConflicts } = await import("@/modules/assignments/dual-owner.server");
      const { created } = await tickAgentConflicts();
      if (created) console.log(`[conflicts] ${created} new`);
    } catch (error) {
      console.error("[conflicts] run failed", error instanceof Error ? error.message : error);
    }
    try {
      const { tickAvatars } = await import("@/modules/messaging/avatar.server");
      const { saved } = await tickAvatars();
      if (saved) console.log(`[avatars] saved ${saved}`);
    } catch (error) {
      console.error("[avatars] run failed", error instanceof Error ? error.message : error);
    }
    try {
      const { tickHiddenIdChats } = await import("@/modules/channels/whatsapp/identity-heal.server");
      const { joined } = await tickHiddenIdChats();
      if (joined) console.log(`[identity] healed ${joined} split conversations`);
    } catch (error) {
      console.error("[identity] heal run failed", error instanceof Error ? error.message : error);
    }
    try {
      const { tickRedistributionSends } = await import("@/modules/assignments/redistribute-send.server");
      const { processed } = await tickRedistributionSends();
      if (processed) console.log(`[redistribute] sent ${processed}`);
    } catch (error) {
      console.error("[redistribute] run failed", error instanceof Error ? error.message : error);
    }
    try {
      const { deliverMetaConversions } = await import("@/modules/integrations/meta-capi.server");
      const { sent } = await deliverMetaConversions();
      if (sent) console.log(`[conversions] sent ${sent} to Meta`);
    } catch (error) {
      console.error("[conversions] run failed", error instanceof Error ? error.message : error);
    }
    try {
      const { purgeOldOutboundVideos } = await import("@/modules/messaging/media-retention.server");
      const { removed } = await purgeOldOutboundVideos();
      if (removed) console.log(`[media] removed ${removed} old sent videos`);
    } catch (error) {
      console.error("[media] cleanup failed", error instanceof Error ? error.message : error);
    }
    try {
      const { notifyDueTasks } = await import("@/modules/notifications/events.server");
      await notifyDueTasks();
    } catch (error) {
      console.error("[push] due tasks failed", error instanceof Error ? error.message : error);
    } finally {
      running = false;
    }
  };
  setInterval(run, 60_000).unref?.();
  console.log("[campaigns] automatic sending is on");
}
