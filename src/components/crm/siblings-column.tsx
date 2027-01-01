import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { BellOff, MoreHorizontal, Pin } from "lucide-react";
import { ChatOptions, type ChatOptionsTarget } from "@/components/chat/chat-options";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { getMyChatMeta } from "@/modules/messaging/chat-lists.functions";

type Sibling = {
  id: string;
  session_id?: string | null;
  contact_name?: string | null;
  contact_avatar?: string | null;
  owner_name?: string | null;
  source?: string | null;
};

/** The tickets of the same stage beside the open one, each with the options of the chats list. */
export function SiblingsColumn({
  currentId,
  siblings: listed,
  stageName,
  className,
  onPrefetch,
  onTrashed,
}: {
  currentId: string;
  siblings: Sibling[];
  stageName: string | null;
  className?: string;
  onPrefetch?: (id: string) => void;
  onTrashed?: (opportunityId: string) => void;
}) {
  // The same options as in the chats list, and my own marks (pinned, muted, unread, lists) on each card.
  const metaFn = useServerFn(getMyChatMeta);
  const metaQ = useQuery({
    queryKey: ["my-chat-meta"],
    queryFn: () => metaFn(),
    staleTime: 30_000,
    retry: false,
  });
  const metaOf = (s: Sibling) => (s.session_id ? metaQ.data?.chats?.[s.session_id] : undefined);
  const [options, setOptions] = useState<ChatOptionsTarget | null>(null);
  const siblings = [...listed].sort(
    (a, b) => Number(!!metaOf(b)?.pinned) - Number(!!metaOf(a)?.pinned),
  );
  const position = siblings.findIndex((s) => s.id === currentId) + 1;
  // Keep the open ticket in view, so it is clear where you are in the list.
  const currentRef = useRef<HTMLAnchorElement | null>(null);
  useEffect(() => {
    currentRef.current?.scrollIntoView({ block: "center" });
  }, [currentId, siblings.length]);
  return (
    <aside
      className={cn(
        "lg:w-[280px] shrink-0 overflow-y-auto bg-slate-50 dark:bg-slate-900/40 border-l",
        className,
      )}
    >
      <ChatOptions target={options} onClose={() => setOptions(null)} onTrashed={onTrashed} />
      <div className="border-b bg-slate-100 dark:bg-slate-900/70 px-3 py-2.5 sticky top-0 z-10">
        <div className="text-xs text-muted-foreground">فرص نفس المرحلة</div>
        <div className="text-sm font-semibold flex items-center gap-2">
          {stageName ?? "—"} <Badge variant="secondary">{siblings.length}</Badge>
          {position > 0 && (
            <span className="text-xs font-normal text-muted-foreground">
              أنت عند {position} من {siblings.length}
            </span>
          )}
        </div>
      </div>
      {siblings.length === 0 ? (
        <div className="p-6 text-center text-xs text-muted-foreground">
          لا توجد فرص أخرى في هذه المرحلة.
        </div>
      ) : (
        <div className="p-2 space-y-1.5">
          {siblings.map((s) => {
            const meta = metaOf(s);
            const labels = (metaQ.data?.labels ?? []).filter((l) => meta?.labelIds.includes(l.id));
            return (
              <div key={s.id} className="relative">
                <Link
                  ref={s.id === currentId ? currentRef : undefined}
                  to="/pipeline/$oppId"
                  params={{ oppId: s.id }}
                  onPointerEnter={() => s.id !== currentId && onPrefetch?.(s.id)}
                  onTouchStart={() => s.id !== currentId && onPrefetch?.(s.id)}
                  className={cn(
                    "flex items-center gap-2.5 rounded-md border p-2.5 pe-10 transition-colors bg-white dark:bg-slate-800/60",
                    "hover:border-primary/50 hover:shadow-sm",
                    s.id === currentId && "border-primary ring-1 ring-primary bg-primary/5",
                  )}
                >
                  <Avatar className="h-9 w-9 shrink-0">
                    {s.contact_avatar && <AvatarImage src={s.contact_avatar} />}
                    <AvatarFallback className="text-xs">
                      {(s.contact_name ?? "?").charAt(0).toUpperCase()}
                    </AvatarFallback>
                  </Avatar>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="font-medium text-sm truncate">{s.contact_name}</span>
                      {meta?.pinned && (
                        <Pin
                          className="h-3 w-3 shrink-0 text-muted-foreground"
                          aria-label="مثبتة"
                        />
                      )}
                      {meta?.muted && (
                        <BellOff
                          className="h-3 w-3 shrink-0 text-muted-foreground"
                          aria-label="مكتومة"
                        />
                      )}
                    </div>
                    <div className="mt-1 flex items-center gap-2 flex-wrap text-[11px] text-muted-foreground">
                      {meta?.markedUnread && (
                        <Badge variant="destructive" className="text-[10px]">
                          غير مقروءة
                        </Badge>
                      )}
                      {s.owner_name ? (
                        <Badge variant="secondary" className="text-[10px]">
                          {s.owner_name}
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="text-[10px]">
                          غير مسند
                        </Badge>
                      )}
                      {s.source && <span>· {s.source}</span>}
                      {labels.map((l) => (
                        <span
                          key={l.id}
                          className="rounded px-1.5 py-px text-[10px] font-medium text-white"
                          style={{ background: l.color }}
                        >
                          {l.name}
                        </span>
                      ))}
                    </div>
                  </div>
                </Link>
                <button
                  type="button"
                  aria-label="خيارات المحادثة"
                  title="خيارات المحادثة"
                  onClick={() =>
                    setOptions({
                      chatId: s.session_id ?? null,
                      opportunityId: s.id,
                      title: s.contact_name ?? "",
                      mode: "all",
                    })
                  }
                  className="absolute left-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-full text-muted-foreground hover:bg-accent"
                >
                  <MoreHorizontal className="h-4 w-4" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </aside>
  );
}
