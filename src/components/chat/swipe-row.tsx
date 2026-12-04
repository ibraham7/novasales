import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * A list row that slides sideways to show buttons, like the chat list of a phone messaging app: drag right to show `left`
 * (on the left edge), drag left to show `right`. Only one row stays open; tapping the open row closes it instead of opening it.
 * Plain physical directions (left/right), whatever the page direction is.
 */
let openRow: { id: number; close: () => void } | null = null;
let counter = 0;

export function SwipeRow({ children, left, right, leftWidth = 144, rightWidth = 144, disabled = false, className }: {
  children: ReactNode;
  left?: ReactNode;
  right?: ReactNode;
  leftWidth?: number;
  rightWidth?: number;
  disabled?: boolean;
  className?: string;
}) {
  const [offset, setOffset] = useState(0);
  const [dragging, setDragging] = useState(false);
  const id = useRef(++counter).current;
  const start = useRef<{ x: number; y: number; base: number } | null>(null);
  const horizontal = useRef<boolean | null>(null);
  const moved = useRef(false);
  const max = left ? leftWidth : 0;
  const min = right ? -rightWidth : 0;

  useEffect(() => () => { if (openRow?.id === id) openRow = null; }, [id]);

  const settle = (to: number) => {
    setOffset(to);
    if (to !== 0) {
      if (openRow && openRow.id !== id) openRow.close();
      openRow = { id, close: () => setOffset(0) };
    } else if (openRow?.id === id) openRow = null;
  };

  if (disabled || (!left && !right)) return <div className={className}>{children}</div>;

  return (
    <div dir="ltr" className={cn("relative overflow-hidden", className)}>
      {left && <div className="absolute inset-y-0 left-0 flex" style={{ width: leftWidth }} aria-hidden={offset <= 0}>{left}</div>}
      {right && <div className="absolute inset-y-0 right-0 flex" style={{ width: rightWidth }} aria-hidden={offset >= 0}>{right}</div>}
      <div
        dir="rtl"
        className="relative bg-card"
        style={{ transform: `translateX(${offset}px)`, transition: dragging ? "none" : "transform 180ms ease", touchAction: "pan-y" }}
        onTouchStart={(e) => {
          const t = e.touches[0];
          if (!t) return;
          start.current = { x: t.clientX, y: t.clientY, base: offset };
          horizontal.current = null;
          moved.current = false;
        }}
        onTouchMove={(e) => {
          const s = start.current;
          const t = e.touches[0];
          if (!s || !t) return;
          const dx = t.clientX - s.x;
          const dy = t.clientY - s.y;
          if (horizontal.current === null && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) horizontal.current = Math.abs(dx) > Math.abs(dy);
          if (!horizontal.current) return;
          moved.current = true;
          setDragging(true);
          setOffset(Math.max(min, Math.min(max, s.base + dx)));
        }}
        onTouchEnd={() => {
          if (!start.current) return;
          start.current = null;
          setDragging(false);
          if (!moved.current) return;
          if (offset > max / 2) settle(max);
          else if (offset < min / 2) settle(min);
          else settle(0);
        }}
        // A tap on an open row only closes it; a drag never counts as a click.
        onClickCapture={(e) => {
          if (moved.current) {
            e.preventDefault();
            e.stopPropagation();
            moved.current = false;
            return;
          }
          if (offset !== 0) {
            e.preventDefault();
            e.stopPropagation();
            settle(0);
          }
        }}
      >
        {children}
      </div>
    </div>
  );
}

/** One of the buttons behind a swiped row. */
export function SwipeAction({ label, icon, tone = "muted", onClick }: { label: string; icon: ReactNode; tone?: "muted" | "green" | "blue" | "red"; onClick: () => void }) {
  const colors = { muted: "bg-slate-500", green: "bg-emerald-600", blue: "bg-sky-600", red: "bg-red-600" }[tone];
  return (
    <button type="button" onClick={onClick} className={cn("flex flex-1 flex-col items-center justify-center gap-1 text-[11px] font-medium text-white", colors)}>
      <span className="[&_svg]:h-5 [&_svg]:w-5">{icon}</span>
      {label}
    </button>
  );
}
