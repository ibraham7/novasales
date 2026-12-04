import { validTickToken } from "@/modules/workflow/definition";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/cmp-tick")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!validTickToken(request.headers.get("authorization"), process.env.CAMPAIGN_CRON_TOKEN))
          return Response.json({ error: "غير مصرح" }, { status: 401 });
        const { tickCampaigns } = await import("@/modules/campaigns/dispatcher.server");
        try {
          const r = await tickCampaigns();
          const { tickEmailCampaigns } = await import("@/modules/marketing/email-send.server");
          const email = await tickEmailCampaigns();
          const { tickAutoAssign } = await import("@/modules/assignments/auto-assign.server");
          const autoAssign = await tickAutoAssign();
          const { tickRedistributionSends } = await import("@/modules/assignments/redistribute-send.server");
          const redistribute = await tickRedistributionSends();
          return Response.json({ ...r, email: email.processed, redistribute: redistribute.processed, autoAssign: autoAssign.assigned });
        } catch (e) {
          console.error("[cmp-tick] failed", e);
          return Response.json({ error: (e as Error).message }, { status: 500 });
        }
      },
      GET: async () => new Response("Method not allowed", { status: 405 }),
    },
  },
});
