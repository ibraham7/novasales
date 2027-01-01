import { useState } from "react";

const LONG = 220;

/** What was said in a voice note, under its player. Written by a machine, so it says so. */
export function VoiceText({ text }: { text?: string | null }) {
  const [open, setOpen] = useState(false);
  if (!text) return null;
  const long = text.length > LONG;
  return (
    <div className="mb-1 max-w-sm border-t border-current/15 pt-1 text-[13px] leading-relaxed">
      <div className="text-[10px] opacity-70">نص الصوتية (كتابة آلية)</div>
      <div dir="auto" className={`whitespace-pre-wrap break-words ${long && !open ? "line-clamp-4" : ""}`}>{text}</div>
      {long && (
        <button type="button" aria-expanded={open} onClick={(e) => { e.stopPropagation(); setOpen(!open); }} className="text-xs font-medium underline underline-offset-2">
          {open ? "أقل" : "المزيد"}
        </button>
      )}
    </div>
  );
}
