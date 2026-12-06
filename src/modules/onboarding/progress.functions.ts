import { createServerFn } from "@tanstack/react-start";
import { z } from "@/lib/validation";
import { EMPTY_PROGRESS, TOUR_SINCE_DEFAULT, mergeProgress, tourAppliesToAccount, type TourProgress } from "./tour-model";

/**
 * What each member has already seen is kept per member in the organization's plugin_settings (plugin «onboarding», key «tour:<user id>»),
 * so it follows the account to any browser. No database change is needed. Tours are only offered to accounts created after the
 * cut-off (ONBOARDING_TOUR_SINCE on the server overrides it), so people who already work in the system are not interrupted.
 */
const PLUGIN = "onboarding";
const keyFor = (userId: string) => `tour:${userId}`;

async function context() {
  const { getWorkspace, supabaseAdmin } = await import("@/platform/workspace/workspace.server");
  const ws = await getWorkspace();
  return { db: supabaseAdmin as any, ...ws };
}

async function readProgress(db: any, organizationId: string, userId: string): Promise<TourProgress> {
  const { data } = await db.from("plugin_settings").select("value").eq("plugin_id", PLUGIN).eq("organization_id", organizationId).eq("key", keyFor(userId)).maybeSingle();
  const value = (data?.value ?? null) as Partial<TourProgress> | null;
  return {
    completed: Array.isArray(value?.completed) ? value!.completed!.filter((x): x is string => typeof x === "string").slice(0, 100) : [],
    skippedAll: value?.skippedAll === true,
  };
}

export const getTourState = createServerFn({ method: "GET" }).handler(async () => {
  const { db, organizationId, userId } = await context();
  const since = process.env.ONBOARDING_TOUR_SINCE || TOUR_SINCE_DEFAULT;
  const { data } = await db.auth.admin.getUserById(userId);
  const enabled = tourAppliesToAccount(data?.user?.created_at, since);
  return { enabled, progress: enabled ? await readProgress(db, organizationId, userId) : EMPTY_PROGRESS };
});

export const saveTourProgress = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z.object({
      completeTour: z.string().trim().min(1).max(60).optional(),
      skipAll: z.boolean().optional(),
      reset: z.boolean().optional(),
      /** Everything this browser already knows is finished: two quick saves used to overwrite each other and bring a skipped tour back. */
      completed: z.array(z.string().trim().min(1).max(60)).max(100).optional(),
    }).parse(d),
  )
  .handler(async ({ data }) => {
    const { db, organizationId, userId } = await context();
    let next: TourProgress = data.reset ? EMPTY_PROGRESS : await readProgress(db, organizationId, userId);
    if (data.completed?.length && !data.reset) next = mergeProgress(next, { completed: data.completed, skippedAll: false });
    if (data.completeTour && !next.completed.includes(data.completeTour)) next = { ...next, completed: [...next.completed, data.completeTour] };
    if (data.skipAll) next = { ...next, skippedAll: true };
    const { error } = await db.from("plugin_settings").upsert({ plugin_id: PLUGIN, organization_id: organizationId, key: keyFor(userId), value: next }, { onConflict: "plugin_id,organization_id,key" });
    if (error) throw new Error(error.message);
    return next;
  });
