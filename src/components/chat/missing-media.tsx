import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { RefreshCw } from "lucide-react";
import { retryMessageMediaFn } from "@/modules/messaging/media-retry.functions";
import { toast } from "@/lib/toast";

/** A media message whose file did not arrive: what it was (name, type, size when known) and a button to fetch it again from WhatsApp. */
export function MissingMedia({ label, messageId, meta, chatId }: { label: string; messageId: string; meta: Record<string, any> | null | undefined; chatId: string }) {
  const retry = useServerFn(retryMessageMediaFn);
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const details = [meta?.file_name, meta?.mime_type, meta?.size ? `${Math.max(1, Math.round(Number(meta.size) / 1024))} KB` : null].filter(Boolean).join(" · ");
  return (
    <div className="py-1 text-xs text-muted-foreground" onClick={(event) => event.stopPropagation()}>
      <div>{label}: الملف ما وصل لعنا</div>
      {details && <div className="mt-0.5 break-all">{details}</div>}
      <button
        type="button"
        disabled={busy}
        className="mt-1 inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-foreground hover:bg-muted disabled:opacity-50"
        onClick={async () => {
          setBusy(true);
          try {
            const r = await retry({ data: { messageId } });
            if (r.ok) {
              toast.success("وصل الملف");
              await qc.invalidateQueries({ queryKey: ["chat", chatId] });
            } else toast.error(r.reason ?? "ما قدرنا نجيب الملف");
          } catch (e) {
            toast.error(e instanceof Error ? e.message : "ما قدرنا نجيب الملف");
          } finally {
            setBusy(false);
          }
        }}
      >
        <RefreshCw className={`h-3 w-3 ${busy ? "animate-spin" : ""}`} />
        {busy ? "عم نجيبه…" : "إعادة التحميل"}
      </button>
    </div>
  );
}
