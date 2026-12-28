import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Bot } from "lucide-react";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { getChatAi, setChatAi } from "@/modules/ai-reply";

const LOOK = {
  on: { label: "البوت شغّال", hint: "البوت يرد على هذه المحادثة. اضغط لإيقافه", className: "border-violet-600 bg-violet-600 text-white hover:bg-violet-700" },
  paused: { label: "البوت متوقف", hint: "البوت لا يرد هنا. اضغط ليرجع يرد", className: "bg-background text-muted-foreground hover:bg-muted" },
  handover: { label: "البوت حوّلها لك", hint: "البوت حوّل المحادثة إلى موظف. اضغط ليرجع يرد", className: "border-amber-500 bg-amber-100 text-amber-900 hover:bg-amber-200 dark:bg-amber-950 dark:text-amber-200" },
} as const;

/** Switches the assistant on or off in one chat. Nothing is shown where it does not work. */
export function ChatAiButton({ chatId }: { chatId: string }) {
  const qc = useQueryClient();
  const fetchState = useServerFn(getChatAi);
  const change = useServerFn(setChatAi);
  const key = ["chat-ai", chatId];
  const q = useQuery({
    queryKey: key,
    queryFn: () => fetchState({ data: { sessionId: chatId } }),
    retry: false,
    // An agent's reply or a handover changes it from the server's side.
    refetchInterval: (query) => (query.state.data?.state ? 15_000 : false),
  });
  const mut = useMutation({
    mutationFn: (on: boolean) => change({ data: { sessionId: chatId, on } }),
    onSuccess: (r) => {
      qc.setQueryData(key, r);
      toast.success(r.state === "on" ? "رجع البوت يرد على هذه المحادثة" : "توقف البوت في هذه المحادثة");
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const state = q.data?.state;
  if (!state) return null;
  const look = LOOK[state];
  return (
    <button
      type="button"
      title={look.hint}
      aria-label={look.hint}
      aria-pressed={state === "on"}
      disabled={mut.isPending}
      onClick={() => mut.mutate(state !== "on")}
      className={cn("inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border px-2 text-xs font-medium transition-colors disabled:opacity-60", look.className)}
    >
      <Bot className="h-4 w-4" />
      <span className="hidden md:inline">{look.label}</span>
    </button>
  );
}
