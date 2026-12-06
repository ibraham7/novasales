import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useLocation } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Check, ChevronLeft, ChevronRight, HelpCircle, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { getTourState, saveTourProgress } from "@/modules/onboarding/progress.functions";
import { TOURS } from "@/modules/onboarding/tours";
import { EMPTY_PROGRESS, clampStep, markCompleted, mergeProgress, pageTourId, pickTour, placeCard, type Tour, type TourProgress, type TourStep } from "@/modules/onboarding/tour-model";

type Box = { top: number; left: number; width: number; height: number };

const CARD_W = 360;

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
    mutationFn: (v: { completeTour?: string; skipAll?: boolean; completed?: string[] }) => saveFn({ data: v }),
    // The saved answer is merged into what the screen already knows, never put in its place: a slower earlier save must not bring a finished tour back.
    onSuccess: (next: TourProgress) => qc.setQueryData(["tour-state"], (old: any) => (old ? { ...old, progress: mergeProgress(old.progress, next) } : old)),
    onError: () => toast.error("تعذر حفظ أنك تخطيت الشرح، قد يظهر من جديد"),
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
  const [cardHeight, setCardHeight] = useState(260);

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

  // A new page closes whatever was open (and any replay).
  useEffect(() => {
    setReplay(null);
    setIndex(0);
    setOpen(false);
  }, [path]);

  // A tour that is due on this page opens after the page has had a moment to draw itself. A replay started with the «?» button
  // opens itself, so this must not touch it (it used to reset the replay the moment it was started, and the button did nothing).
  useEffect(() => {
    if (!tour || replay) return;
    const timer = window.setTimeout(() => openTour(tour), 900);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, tour?.id, replay === null]);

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

  // The card's real height, so it can be placed without covering the element.
  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setCardHeight(el.offsetHeight || 260));
    observer.observe(el);
    setCardHeight(el.offsetHeight || 260);
    return () => observer.disconnect();
  }, [step]);

  const finish = useCallback(
    (all: boolean) => {
      if (!tour) return;
      setOpen(false);
      if (replay) {
        setReplay(null);
        return;
      }
      const known: TourProgress | undefined = (qc.getQueryData(["tour-state"]) as any)?.progress;
      const completed = markCompleted(known ?? progress, tour.id).completed;
      qc.setQueryData(["tour-state"], (old: any) =>
        old ? { ...old, progress: { ...markCompleted(old.progress, tour.id), skippedAll: all || old.progress.skippedAll } } : old,
      );
      save.mutate(all ? { completeTour: tour.id, skipAll: true, completed } : { completeTour: tour.id, completed });
    },
    [tour, replay, save, qc, progress],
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
      className={`fixed bottom-4 left-4 z-40 flex h-9 w-9 items-center justify-center rounded-full border bg-background text-muted-foreground shadow-md hover:text-foreground ${/^\/chat\/[^/]+/.test(path) ? "max-lg:hidden" : ""}`}
    >
      <HelpCircle className="h-5 w-5" />
    </button>
  );

  if (!tour || !step) return <>{help}</>;

  const last = index >= steps.length - 1;
  const vw = typeof window !== "undefined" ? window.innerWidth : 1024;
  const vh = typeof window !== "undefined" ? window.innerHeight : 768;
  const width = Math.min(CARD_W, vw - 24);
  const spot = placeCard(box, vw, vh, width, cardHeight);
  // A big element (the side menu) gets a thinner frame so it does not look like a white box.
  const pad = box && box.height > vh * 0.5 ? 2 : 8;

  return (
    <div className="fixed inset-0 z-[9999]" dir="rtl" role="dialog" aria-modal="true" aria-label={tour.title}>
      {/* Blocks clicks on the page while the tour is open. */}
      <div className="absolute inset-0" onClick={(e) => e.stopPropagation()} />
      {box ? (
        <div
          className="pointer-events-none absolute rounded-2xl ring-2 ring-primary/80 transition-all duration-300 ease-out"
          style={{
            top: box.top - pad,
            left: box.left - pad,
            width: box.width + pad * 2,
            height: box.height + pad * 2,
            boxShadow: "0 0 0 9999px rgba(6,22,17,0.62), 0 0 28px 6px rgba(16,185,129,0.28)",
          }}
        />
      ) : (
        <div className="pointer-events-none absolute inset-0 bg-[rgba(6,22,17,0.62)] animate-in fade-in duration-300" />
      )}
      <div
        ref={cardRef}
        className="absolute overflow-hidden rounded-2xl border border-primary/15 bg-card text-card-foreground shadow-[0_24px_70px_-18px_rgba(0,0,0,0.55)] transition-[top,left] duration-300 ease-out"
        style={{ top: spot.top, left: spot.left, width }}
      >
        <div className="h-1.5 bg-gradient-to-l from-primary via-emerald-400 to-teal-400" />
        <div key={index} className="p-5 animate-in fade-in slide-in-from-bottom-1 duration-300">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <Sparkles className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-primary">
                {tour.title} · {index + 1} من {steps.length}
              </div>
              <h3 className="text-lg font-bold leading-tight">{step.title}</h3>
            </div>
          </div>
          <p className="mt-3 whitespace-pre-line text-[15px] leading-7 text-foreground/80">{step.body}</p>
          <div className="mt-4 flex gap-1" aria-hidden>
            {steps.map((_, i) => (
              <span key={i} className={`h-1 flex-1 rounded-full transition-colors duration-300 ${i <= index ? "bg-primary" : "bg-muted"}`} />
            ))}
          </div>
          <div className="mt-4 flex items-center gap-2">
            <Button size="sm" className="rounded-full px-5" onClick={() => (last ? finish(false) : setIndex((i) => clampStep(i + 1, steps.length)))}>
              {last ? (
                <>
                  إنهاء <Check className="mr-1 h-4 w-4" />
                </>
              ) : (
                <>
                  التالي <ChevronLeft className="mr-1 h-4 w-4" />
                </>
              )}
            </Button>
            {index > 0 && (
              <Button size="sm" variant="outline" className="rounded-full" onClick={() => setIndex((i) => clampStep(i - 1, steps.length))}>
                <ChevronRight className="ml-1 h-4 w-4" /> السابق
              </Button>
            )}
            <Button size="sm" variant="ghost" className="mr-auto rounded-full text-muted-foreground" onClick={() => finish(false)}>
              تخطي
            </Button>
          </div>
          {!replay && (
            <button type="button" onClick={() => finish(true)} className="mt-3 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
              لا أريد أي تعليمات
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
