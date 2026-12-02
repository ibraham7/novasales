import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useLocation } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { HelpCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getTourState, saveTourProgress } from "@/modules/onboarding/progress.functions";
import { TOURS } from "@/modules/onboarding/tours";
import { EMPTY_PROGRESS, clampStep, markCompleted, pageTourId, pickTour, type Tour, type TourProgress, type TourStep } from "@/modules/onboarding/tour-model";

type Box = { top: number; left: number; width: number; height: number };

const PAD = 6;
const CARD_W = 340;

/** The element a step points at, when it is on the screen and has a size. */
function findTarget(target: string | string[] | undefined): HTMLElement | null {
  if (!target || typeof document === "undefined") return null;
  for (const id of Array.isArray(target) ? target : [target]) {
    const node = Array.from(document.querySelectorAll<HTMLElement>(`[data-tour="${id}"]`)).find((n) => {
      const r = n.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
    if (node) return node;
  }
  return null;
}

/**
 * The guided tour: a dimmed screen with a bright window around the element being explained and a card with Next / Back / Skip.
 * Shown once per page to accounts that are new (see progress.functions); the «?» button replays the tour of the current page.
 */
export function OnboardingTour() {
  const location = useLocation();
  const qc = useQueryClient();
  const stateFn = useServerFn(getTourState);
  const saveFn = useServerFn(saveTourProgress);
  const state = useQuery({ queryKey: ["tour-state"], queryFn: () => stateFn(), staleTime: Infinity, retry: false });
  const save = useMutation({
    mutationFn: (v: { completeTour?: string; skipAll?: boolean }) => saveFn({ data: v }),
    onSuccess: (next: TourProgress) => qc.setQueryData(["tour-state"], (old: any) => (old ? { ...old, progress: next } : old)),
  });

  const enabled = state.data?.enabled === true;
  const progress = state.data?.progress ?? EMPTY_PROGRESS;
  const [replay, setReplay] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const [open, setOpen] = useState(false);
  // The steps that apply on this screen: a step about a button the member does not have is left out.
  const [steps, setSteps] = useState<TourStep[]>([]);
  const [box, setBox] = useState<Box | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);

  const path = location.pathname;
  const tour: Tour | null = useMemo(() => {
    if (replay) return pickTour(replay, TOURS, progress, true);
    return enabled ? pickTour(path, TOURS, progress) : null;
  }, [replay, enabled, path, progress]);

  const openTour = useCallback((t: Tour) => {
    const applicable = t.steps.filter((s) => !s.optional || findTarget(s.target));
    setSteps(applicable);
    setIndex(0);
    setOpen(applicable.length > 0);
  }, []);

  // A new page, or a new tour: start from the first step after the page has had a moment to draw itself.
  useEffect(() => {
    setReplay(null);
    setIndex(0);
    setOpen(false);
    if (!tour) return;
    const timer = window.setTimeout(() => openTour(tour), 900);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, enabled, tour?.id]);

  const step = tour && open ? steps[clampStep(index, steps.length)] ?? null : null;

  // Follow the target while the page scrolls, resizes or changes.
  useLayoutEffect(() => {
    if (!step) {
      setBox(null);
      return;
    }
    const target = findTarget(step.target);
    target?.scrollIntoView({ block: "center", inline: "nearest", behavior: "smooth" });
    let raf = 0;
    let last = "";
    const tick = () => {
      const el = findTarget(step.target);
      const r = el?.getBoundingClientRect();
      const next = r ? { top: r.top, left: r.left, width: r.width, height: r.height } : null;
      const key = next ? `${Math.round(next.top)}|${Math.round(next.left)}|${Math.round(next.width)}|${Math.round(next.height)}` : "none";
      if (key !== last) {
        last = key;
        setBox(next);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [step]);

  const finish = useCallback(
    (all: boolean) => {
      if (!tour) return;
      setOpen(false);
      if (replay) {
        setReplay(null);
        return;
      }
      save.mutate(all ? { completeTour: tour.id, skipAll: true } : { completeTour: tour.id });
      qc.setQueryData(["tour-state"], (old: any) =>
        old ? { ...old, progress: { ...markCompleted(old.progress, tour.id), skippedAll: all || old.progress.skippedAll } } : old,
      );
    },
    [tour, replay, save, qc],
  );

  useEffect(() => {
    if (!step) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") finish(false);
      else if (e.key === "ArrowLeft") setIndex((i) => clampStep(i + 1, steps.length)); // RTL: left is forward
      else if (e.key === "ArrowRight") setIndex((i) => clampStep(i - 1, steps.length));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step, steps.length, finish]);

  const helpAvailable = enabled && pageTourId(path) !== null;
  const help = helpAvailable && !step && (
    <button
      type="button"
      aria-label="جولة تعريفية لهذه الصفحة"
      title="جولة تعريفية لهذه الصفحة"
      onClick={() => {
        const page = pickTour(path, TOURS, progress, true);
        setReplay(path);
        if (page) openTour(page);
      }}
      className="fixed bottom-4 left-4 z-40 flex h-9 w-9 items-center justify-center rounded-full border bg-background text-muted-foreground shadow-md hover:text-foreground"
    >
      <HelpCircle className="h-5 w-5" />
    </button>
  );

  if (!tour || !step) return <>{help}</>;

  const last = index >= steps.length - 1;
  const vw = typeof window !== "undefined" ? window.innerWidth : 1024;
  const vh = typeof window !== "undefined" ? window.innerHeight : 768;
  const width = Math.min(CARD_W, vw - 24);
  // The card goes under the target when there is room, otherwise above; without a target it sits in the middle.
  let cardStyle: CSSProperties;
  if (box) {
    const below = box.top + box.height + PAD + 12 + 200 < vh;
    const top = below ? box.top + box.height + PAD + 12 : Math.max(12, box.top - PAD - 12 - 220);
    const left = Math.max(12, Math.min(vw - width - 12, box.left + box.width / 2 - width / 2));
    cardStyle = { top, left, width };
  } else {
    cardStyle = { top: Math.max(12, vh / 2 - 110), left: Math.max(12, vw / 2 - width / 2), width };
  }

  return (
    <div className="fixed inset-0 z-[9999]" dir="rtl" role="dialog" aria-modal="true" aria-label={tour.title}>
      {/* Blocks clicks on the page while the tour is open. */}
      <div className="absolute inset-0" onClick={(e) => e.stopPropagation()} />
      {box ? (
        <div
          className="pointer-events-none absolute rounded-lg ring-2 ring-primary transition-all duration-150"
          style={{
            top: box.top - PAD,
            left: box.left - PAD,
            width: box.width + PAD * 2,
            height: box.height + PAD * 2,
            boxShadow: "0 0 0 9999px rgba(0,0,0,0.55)",
          }}
        />
      ) : (
        <div className="pointer-events-none absolute inset-0 bg-black/55" />
      )}
      <div ref={cardRef} className="absolute rounded-xl border bg-card p-4 text-card-foreground shadow-2xl" style={cardStyle}>
        <div className="mb-1 flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>{tour.title}</span>
          <span>
            {index + 1} / {steps.length}
          </span>
        </div>
        <h3 className="mb-1 text-base font-bold">{step.title}</h3>
        <p className="mb-4 whitespace-pre-line text-sm leading-relaxed text-muted-foreground">{step.body}</p>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => (last ? finish(false) : setIndex((i) => clampStep(i + 1, steps.length)))}>
            {last ? "إنهاء" : "التالي"}
          </Button>
          {index > 0 && (
            <Button size="sm" variant="outline" onClick={() => setIndex((i) => clampStep(i - 1, steps.length))}>
              السابق
            </Button>
          )}
          <Button size="sm" variant="ghost" className="mr-auto" onClick={() => finish(false)}>
            تخطي
          </Button>
        </div>
        {!replay && (
          <button type="button" onClick={() => finish(true)} className="mt-2 text-xs text-muted-foreground underline hover:text-foreground">
            لا أريد أي تعليمات
          </button>
        )}
      </div>
    </div>
  );
}
