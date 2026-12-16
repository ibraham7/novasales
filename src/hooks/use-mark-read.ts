import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { markSessionsReadFn } from "@/modules/messaging";
import { shouldMarkRead } from "./mark-read-rule";

/**
 * Clears the unread counter of `sessionIds` once a person is actually looking at the chat. `unread` is the count the page
 * currently shows; a new message arriving while the chat is open raises it again and this runs again.
 */
export function useMarkRead(sessionIds: string[], unread: number) {
  const qc = useQueryClient();
  const mark = useServerFn(markSessionsReadFn);
  const inFlight = useRef(false);
  const key = sessionIds.join("|");

  useEffect(() => {
    if (sessionIds.length === 0) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const run = () => {
      if (inFlight.current) return;
      if (!shouldMarkRead({ unread, visible: typeof document !== "undefined" && document.visibilityState === "visible", ids: sessionIds })) return;
      inFlight.current = true;
      mark({ data: { sessionIds } })
        .then(() => {
          void qc.invalidateQueries({ queryKey: ["pipeline-board"] });
          void qc.invalidateQueries({ queryKey: ["chats-enriched"] });
          void qc.invalidateQueries({ queryKey: ["chats"] });
          void qc.invalidateQueries({ queryKey: ["home"] });
          void qc.invalidateQueries({ queryKey: ["merged-chat"] });
          void qc.invalidateQueries({ queryKey: ["chat"] });
        })
        .catch(() => undefined)
        .finally(() => {
          inFlight.current = false;
        });
    };
    // A short beat so a chat that is only passed through is not marked.
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(run, 400);
    };
    schedule();
    document.addEventListener("visibilitychange", schedule);
    return () => {
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", schedule);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, unread]);
}
