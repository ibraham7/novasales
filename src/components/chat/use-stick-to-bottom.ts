import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatMessageRow } from "@/modules/messaging/chat-view-model";

/**
 * Keeps the newest message in view the way messaging apps do: at the bottom it follows (also when a photo finishes loading or the
 * writing box grows); while reading older messages it stays put and counts what arrived. My own message always goes to the bottom.
 */
export function useStickToBottom(messages: ChatMessageRow[]) {
  const boxRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  const lastSeen = useRef<string | null>(null);
  const [away, setAway] = useState(false);
  const [unseen, setUnseen] = useState(0);

  const jump = useCallback((smooth = false) => {
    const box = boxRef.current;
    if (!box) return;
    stuck.current = true;
    box.scrollTo({ top: box.scrollHeight, behavior: smooth ? "smooth" : "auto" });
  }, []);

  const lastId = messages.at(-1)?.id ?? null;
  useEffect(() => {
    const from = messages.findIndex((m) => m.id === lastSeen.current);
    const first = lastSeen.current === null;
    lastSeen.current = lastId;
    const added = from < 0 ? [] : messages.slice(from + 1);
    if (first || stuck.current || messages.at(-1)?.id.startsWith("pending-")) jump();
    else setUnseen((n) => n + added.filter((m) => !m.from_me).length);
  }, [lastId]);

  const ready = messages.length > 0;
  useEffect(() => {
    const box = boxRef.current;
    const content = contentRef.current;
    if (!box || !content) return;
    const follow = new ResizeObserver(() => { if (stuck.current) box.scrollTop = box.scrollHeight; });
    follow.observe(box);
    follow.observe(content);
    return () => follow.disconnect();
  }, [ready]);

  const height = useRef(0);
  const onScroll = useCallback(() => {
    const box = boxRef.current;
    if (!box) return;
    const gap = box.scrollHeight - box.scrollTop - box.clientHeight;
    // A scroll that comes from the content growing is not a person scrolling up.
    const grew = box.scrollHeight !== height.current;
    height.current = box.scrollHeight;
    if (gap < 80) { stuck.current = true; setUnseen(0); }
    else if (!grew) stuck.current = false;
    setAway(gap > 320);
  }, []);

  return { boxRef, contentRef, onScroll, away, unseen, jump };
}
