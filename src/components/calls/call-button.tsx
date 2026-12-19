import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Phone } from "lucide-react";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { startCall } from "@/modules/calls/calls.functions";

/**
 * «اتصال» next to a ticket or a chat: the call goes out from the company's WhatsApp number through the system. The line takes
 * one call at a time, so a second person sees «الخط مشغول». For now the calling service is not running: the attempt is recorded
 * in the call log and the person is told so.
 */
export function CallButton(props: { opportunityId?: string | null; contactId?: string | null; iconOnly?: boolean; className?: string }) {
  const qc = useQueryClient();
  const startFn = useServerFn(startCall);
  const call = useMutation({
    mutationFn: () => startFn({ data: { opportunityId: props.opportunityId ?? null, contactId: props.contactId ?? null } }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["calls"] });
      if (r.busy) toast.error("الخط مشغول بمكالمة أخرى، جرّب بعد قليل");
      else if (!r.serviceReady) toast.message("سُجّلت محاولة الاتصال في سجل المكالمات. خدمة الاتصال نفسها غير مفعّلة بعد.");
    },
    onError: (e: unknown) => toast.error(e instanceof Error ? e.message : "تعذر بدء المكالمة"),
  });
  if (!props.opportunityId && !props.contactId) return null;
  return props.iconOnly ? (
    <Button size="icon" variant="outline" className={props.className ?? "h-9 w-9"} aria-label="اتصال" title="اتصال عبر واتساب" disabled={call.isPending} onClick={() => call.mutate()}>
      <Phone className="h-4 w-4" />
    </Button>
  ) : (
    <Button size="sm" variant="outline" className={props.className ?? "gap-1"} disabled={call.isPending} onClick={() => call.mutate()}>
      <Phone className="h-4 w-4" />
      {call.isPending ? "جارِ الاتصال..." : "اتصال"}
    </Button>
  );
}
