/**
 * The guided tours shown to a new member: which tour belongs to which page, who should see them, and how a tour moves.
 * A tour is a list of steps; a step points at an element marked data-tour="…" (or has no target and is shown in the middle).
 * Pure, so it is tested without a screen.
 */
export type TourStep = {
  /**
   * The data-tour id of the element to point at (a list: the first one that is on the screen). Without a target, or when none is
   * on the screen, the step is shown in the middle, unless it is `optional`, which drops it (a button this member may not have).
   */
  target?: string | string[];
  optional?: boolean;
  title: string;
  body: string;
};

export type Tour = { id: string; title: string; steps: TourStep[] };

/** What is remembered for one member. */
export type TourProgress = { completed: string[]; skippedAll: boolean };

export const EMPTY_PROGRESS: TourProgress = { completed: [], skippedAll: false };

/** Tours are for accounts created on or after this moment; older accounts already know the system. */
export const TOUR_SINCE_DEFAULT = "2026-12-02T00:00:00Z";

export function tourAppliesToAccount(createdAt: string | null | undefined, since: string = TOUR_SINCE_DEFAULT): boolean {
  const created = createdAt ? new Date(createdAt).getTime() : NaN;
  const from = new Date(since).getTime();
  return !Number.isNaN(created) && !Number.isNaN(from) && created >= from;
}

const norm = (pathname: string) => {
  const clean = pathname.split("?")[0]!.split("#")[0]!;
  return clean.length > 1 ? clean.replace(/\/+$/, "") : clean;
};

/** The page tours, first match wins. A path that is not listed has no tour of its own. */
const PAGE_RULES: { id: string; test: (path: string) => boolean }[] = [
  { id: "home", test: (p) => p === "/home" },
  { id: "dashboard", test: (p) => p === "/dashboard" },
  { id: "chat", test: (p) => p === "/chat" || p.startsWith("/chat/") },
  { id: "pipeline", test: (p) => p === "/pipeline" },
  { id: "ticket", test: (p) => /^\/pipeline\/(?!trash$)[^/]+$/.test(p) },
  { id: "leads", test: (p) => p === "/leads" },
  { id: "contacts", test: (p) => p === "/contacts" },
  { id: "calendar", test: (p) => p === "/calendar" },
  { id: "products", test: (p) => p === "/products" },
  { id: "sales", test: (p) => p === "/sales" },
  { id: "buyers", test: (p) => p === "/buyers" },
  { id: "reports", test: (p) => p === "/reports" },
  { id: "performance", test: (p) => p === "/performance" },
  { id: "automation", test: (p) => p === "/automation" },
  { id: "automation-edit", test: (p) => /^\/automation\/[^/]+$/.test(p) },
  { id: "automation-runs", test: (p) => /^\/automation\/[^/]+\/runs$/.test(p) },
  { id: "campaigns", test: (p) => p === "/campaigns" },
  { id: "campaigns-new", test: (p) => p === "/campaigns/new" },
  { id: "campaigns-templates", test: (p) => p === "/campaigns/templates" },
  { id: "campaigns-detail", test: (p) => /^\/campaigns\/(?!new$|templates$)[^/]+$/.test(p) },
  { id: "marketing", test: (p) => p === "/marketing" },
  { id: "channels", test: (p) => p === "/channels" || p === "/instances" },
  { id: "teams", test: (p) => p === "/teams" },
  { id: "settings-organization", test: (p) => p === "/settings/organization" },
  { id: "settings-profile", test: (p) => p === "/settings/profile" },
  { id: "settings-notifications", test: (p) => p === "/settings/notifications" },
  { id: "settings-broadcasts", test: (p) => p === "/settings/broadcasts" },
  { id: "settings-members", test: (p) => p === "/settings/members" },
  { id: "settings-invitations", test: (p) => p === "/settings/invitations" },
  { id: "settings-roles", test: (p) => p === "/settings/roles" },
  { id: "settings-pipelines", test: (p) => p === "/settings/pipelines" },
  { id: "settings-conversions", test: (p) => p === "/settings/conversions" },
  { id: "settings-social", test: (p) => p === "/settings/social" },
  { id: "settings-calendar", test: (p) => p === "/settings/calendar" },
  { id: "settings-fields", test: (p) => p === "/settings/custom-fields" },
  { id: "settings-billing", test: (p) => p === "/settings/billing" },
  { id: "settings-integrations", test: (p) => p === "/settings/integrations" },
];

export const WELCOME_TOUR_ID = "welcome";

/** A tour for a whole area, shown once before the page's own (the settings menu is the same on every settings page). */
const LAYOUT_RULES: { id: string; test: (path: string) => boolean }[] = [{ id: "settings", test: (p) => p === "/settings" || p.startsWith("/settings/") }];

export function layoutTourId(pathname: string): string | null {
  const path = norm(pathname);
  return LAYOUT_RULES.find((r) => r.test(path))?.id ?? null;
}

/** Every page tour id the router can pick (for checks). */
export const TOUR_ROUTE_IDS: string[] = [...PAGE_RULES.map((r) => r.id), ...LAYOUT_RULES.map((r) => r.id)];

export function pageTourId(pathname: string): string | null {
  const path = norm(pathname);
  return PAGE_RULES.find((r) => r.test(path))?.id ?? null;
}

/**
 * The tour to show now on this path: the welcome tour first (once, on whatever page the member lands on), then the page's own.
 * Null when nothing is left, the member skipped everything, or `force` is not given for an already finished one.
 */
export function pickTour(pathname: string, tours: Record<string, Tour>, progress: TourProgress, force?: boolean): Tour | null {
  const page = pageTourId(pathname);
  if (force) return (page && tours[page]) || tours[WELCOME_TOUR_ID] || null;
  if (progress.skippedAll) return null;
  for (const id of [WELCOME_TOUR_ID, layoutTourId(pathname), page]) {
    if (id && tours[id] && !progress.completed.includes(id)) return tours[id]!;
  }
  return null;
}

/** Two views of the same member's progress become one that has everything either has seen: a save can never forget a tour. */
export function mergeProgress(a: TourProgress, b: TourProgress): TourProgress {
  return { completed: [...new Set([...a.completed, ...b.completed])].slice(0, 100), skippedAll: a.skippedAll || b.skippedAll };
}

export function markCompleted(progress: TourProgress, tourId: string): TourProgress {
  return progress.completed.includes(tourId) ? progress : { ...progress, completed: [...progress.completed, tourId] };
}

export const clampStep = (index: number, steps: number) => Math.max(0, Math.min(index, Math.max(0, steps - 1)));

export type Rect = { top: number; left: number; width: number; height: number };

/**
 * Where the explanation card goes. It never covers the element being explained: below it when there is room, otherwise above, or
 * beside it (a tall element such as the side menu gets the card beside it first). With no element, or no room anywhere, the card
 * is centered. Returns the top/left of the card inside a viewport of vw × vh.
 */
export function placeCard(box: Rect | null, vw: number, vh: number, cw: number, ch: number, gap = 14, margin = 12): { top: number; left: number } {
  const clampX = (x: number) => Math.max(margin, Math.min(vw - cw - margin, x));
  const clampY = (y: number) => Math.max(margin, Math.min(vh - ch - margin, y));
  const center = { top: clampY(vh / 2 - ch / 2), left: clampX(vw / 2 - cw / 2) };
  if (!box) return center;
  const cx = box.left + box.width / 2;
  const cy = box.top + box.height / 2;
  const options = {
    below: { top: box.top + box.height + gap, left: clampX(cx - cw / 2), fits: box.top + box.height + gap + ch <= vh - margin },
    above: { top: box.top - gap - ch, left: clampX(cx - cw / 2), fits: box.top - gap - ch >= margin },
    left: { top: clampY(cy - ch / 2), left: box.left - gap - cw, fits: box.left - gap - cw >= margin },
    right: { top: clampY(cy - ch / 2), left: box.left + box.width + gap, fits: box.left + box.width + gap + cw <= vw - margin },
  };
  const order: (keyof typeof options)[] = box.height > vh * 0.5 ? ["left", "right", "below", "above"] : ["below", "above", "left", "right"];
  for (const name of order) if (options[name].fits) return { top: options[name].top, left: options[name].left };
  return center;
}
