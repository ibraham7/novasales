import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { reportPatch } from "@/modules/calls/call-model";

const Report = z.object({
  callId: z.string().uuid(),
  status: z.enum(["ringing", "in_call", "answered", "no_answer", "busy", "failed", "cancelled"]),
  seconds: z.number().int().min(0).max(86_400).nullish(),
  reason: z.string().max(300).nullish(),
  at: z.number(),
});

/** The calling service tells how a call is going. Only a call still in progress changes, so a repeated report does nothing. */
export const Route = createFileRoute("/api/public/call-line")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { validReport } = await import("@/modules/calls/call-line.server");
        const text = await request.text();
        if (!validReport(text, request.headers.get("x-call-signature"), process.env.CALL_LINE_SECRET)) return Response.json({ error: "غير مصرح" }, { status: 401 });
        let report: z.infer<typeof Report>;
        try {
          report = Report.parse(JSON.parse(text));
        } catch {
          return Response.json({ error: "طلب غير صالح" }, { status: 400 });
        }
        const { from, patch } = reportPatch(report);
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { error } = await (supabaseAdmin as any).from("call_logs").update(patch).eq("id", report.callId).in("status", from);
        if (error) {
          console.error("[calls] report not saved:", error.message);
          return Response.json({ error: "تعذر الحفظ" }, { status: 500 });
        }
        return Response.json({ ok: true });
      },
    },
  },
});
