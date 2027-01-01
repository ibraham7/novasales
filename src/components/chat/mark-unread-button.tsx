import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Mail, MailOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useChatFlags } from "@/hooks/use-chat-flags";
import { toast } from "@/lib/toast";
import { getMyChatMeta } from "@/modules/messaging/chat-lists.functions";

/**
 * «تعليم كغير مقروءة» inside a ticket's chat. Opening the ticket takes an earlier mark away; a mark made while it is open stays until the
 * ticket is opened again. `sessionIds`: all the chats shown in the ticket, `sessionId`: the one that gets the mark.
 */
export function MarkUnreadButton({
  sessionId,
  sessionIds,
}: {
  sessionId: string | null;
  sessionIds: string[];
}) {
  const metaFn = useServerFn(getMyChatMeta);
  const meta = useQuery({
    queryKey: ["my-chat-meta"],
    queryFn: () => metaFn(),
    staleTime: 30_000,
    // A mark made on another device must be seen when the ticket opens.
    refetchOnMount: "always",
    retry: false,
  });
  const flags = useChatFlags();
  const marked = sessionIds.filter((id) => meta.data?.chats?.[id]?.markedUnread);

  const opened = useRef(false);
  const ready = !!meta.data && !meta.isFetching && sessionIds.length > 0;
  useEffect(() => {
    if (!ready || opened.current) return;
    opened.current = true;
    for (const id of marked) flags.mutate({ sessionId: id, markedUnread: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  const isMarked = marked.length > 0;
  const label = isMarked ? "تعليم كمقروءة" : "تعليم كغير مقروءة";
  const toggle = () => {
    opened.current = true;
    if (isMarked) for (const id of marked) flags.mutate({ sessionId: id, markedUnread: false });
    else if (sessionId)
      flags.mutate(
        { sessionId, markedUnread: true },
        { onSuccess: () => toast.success("تعلّمت المحادثة غير مقروءة") },
      );
  };
  return (
    <Button
      variant={isMarked ? "secondary" : "ghost"}
      size="icon"
      className="h-8 w-8 shrink-0"
      title={label}
      aria-label={label}
      aria-pressed={isMarked}
      disabled={!sessionId || flags.isPending}
      onClick={toggle}
    >
      {isMarked ? <MailOpen className="h-4 w-4" /> : <Mail className="h-4 w-4" />}
    </Button>
  );
}
