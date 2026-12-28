import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from "react";
import { GripVertical } from "lucide-react";
import { edgeSpeed } from "@/lib/drag-autoscroll";

/**
 * The grip in a stage's header: dragging it (mouse or finger) carries the whole column to another place, and the board slides
 * when the pointer nears its side. From the keyboard, the right and left arrows move the stage one place.
 */
export function StageDragHandle({ name, disabled, onDrop }: {
  name: string;
  disabled?: boolean;
  onDrop: (targetId: string, after: boolean) => void;
}) {
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  const start = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || disabled || stop.current) return;
    const board = e.currentTarget.closest<HTMLElement>("[data-kanban-board]");
    const column = e.currentTarget.closest<HTMLElement>("[data-stage-column]");
    if (!board || !column) return;
    e.preventDefault();
    const pointerId = e.pointerId;
    const startX = e.clientX;
    let x = startX;
    let raf = 0;
    let moving = false;
    let over: { el: HTMLElement; after: boolean } | null = null;

    const setOver = (next: typeof over) => {
      if (over && over.el !== next?.el) delete over.el.dataset.stageDrop;
      over = next;
      if (next) next.el.dataset.stageDrop = next.after ? "after" : "before";
    };
    const tick = () => {
      const r = board.getBoundingClientRect();
      const dx = edgeSpeed(x, r.left, r.right, Math.min(80, r.width / 6), 18);
      if (dx) board.scrollBy({ left: dx });
      const target = Array.from(board.querySelectorAll<HTMLElement>("[data-stage-column]")).find((el) => {
        const c = el.getBoundingClientRect();
        return x >= c.left - 8 && x <= c.right + 8;
      });
      if (target && target !== column) {
        const c = target.getBoundingClientRect();
        // The board runs from right to left: the left half of a column is the side after it.
        setOver({ el: target, after: x < c.left + c.width / 2 });
      } else setOver(null);
      raf = requestAnimationFrame(tick);
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      x = ev.clientX;
      if (moving || Math.abs(x - startX) < 6) return;
      moving = true;
      column.dataset.stageDragging = "";
      document.documentElement.classList.add("stage-dragging");
      raf = requestAnimationFrame(tick);
    };
    const finish = () => {
      cancelAnimationFrame(raf);
      setOver(null);
      delete column.dataset.stageDragging;
      document.documentElement.classList.remove("stage-dragging");
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
      stop.current = null;
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      const target = over;
      finish();
      if (target) onDrop(target.el.dataset.stageColumn!, target.after);
    };
    const cancel = (ev: PointerEvent) => {
      if (ev.pointerId === pointerId) finish();
    };
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopPropagation();
      finish();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
    stop.current = finish;
  };

  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={`تغيير مكان مرحلة ${name}`}
      title="اسحب لتغيير مكان المرحلة"
      className="-mr-1 flex h-7 w-6 shrink-0 cursor-grab touch-none items-center justify-center rounded text-muted-foreground hover:bg-background hover:text-foreground active:cursor-grabbing disabled:cursor-default disabled:opacity-40"
      onPointerDown={start}
      onKeyDown={(e) => {
        const step = e.key === "ArrowRight" ? "previousElementSibling" : e.key === "ArrowLeft" ? "nextElementSibling" : null;
        if (!step) return;
        e.preventDefault();
        const next = e.currentTarget.closest("[data-stage-column]")?.[step] as HTMLElement | null | undefined;
        if (next?.dataset.stageColumn) onDrop(next.dataset.stageColumn, e.key === "ArrowLeft");
      }}
    >
      <GripVertical className="h-4 w-4" />
    </button>
  );
}
