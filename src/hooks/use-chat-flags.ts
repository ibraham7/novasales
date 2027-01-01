import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { setChatFlags } from "@/modules/messaging/chat-lists.functions";
import { markUnreadOnPhone } from "@/modules/messaging/phone-unread.functions";
import { toast } from "@/lib/toast";

type FlagPatch = { sessionId: string; pinned?: boolean; muted?: boolean; markedUnread?: boolean };

/** Changes my own settings of a chat (pin, mute, marked unread), from the chat list or from inside a ticket. */
export function useChatFlags() {
  const qc = useQueryClient();
  const flagsFn = useServerFn(setChatFlags);
  const phoneUnreadFn = useServerFn(markUnreadOnPhone);
  return useMutation({
    mutationFn: (v: FlagPatch) => flagsFn({ data: v }),
    // The order and the numbers of the list, and the marks on the stages board, follow these settings.
    onSettled: (_r, _e, v) => {
      void qc.invalidateQueries({ queryKey: ["chats-enriched"] });
      if (v.markedUnread !== undefined) void qc.invalidateQueries({ queryKey: ["pipeline-board"] });
    },
    onSuccess: (_r, v) => {
      void qc.invalidateQueries({ queryKey: ["my-chat-meta"] });
      // The phone follows afterwards: the page here does not wait for it.
      if (v.markedUnread)
        void phoneUnreadFn({ data: { sessionId: v.sessionId } })
          .then((r) => r.ok)
          .catch(() => false)
          .then((ok) => {
            if (!ok) toast.warning("تعلّمت غير مقروءة هون، بس ما وصلت لواتساب الجوال");
          });
    },
    onError: (e: Error) => toast.error(e.message),
  });
}
