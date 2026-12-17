import { createServerFn } from "@tanstack/react-start";
import { z } from "@/lib/validation";
import { createRateLimiter } from "@/modules/notifications/rate-limit";
import { HUNTER_DEPARTMENTS, HUNTER_SENIORITY } from "./hunter";
import { DEFAULT_MONTHLY_LOOKUPS, PEOPLE_MAX_PER_CALL } from "./people-core";

const limiter = createRateLimiter(6, 60_000);
const monthlyCap = () => Number(process.env.HUNTER_MAX_LOOKUPS_PER_MONTH) || DEFAULT_MONTHLY_LOOKUPS;
const MISSING = new Set(["42P01", "PGRST205"]);
const NEEDS_SQL = "شغّل ملف SQL الخاص بالبحث عن الأشخاص في Supabase أولاً";

/** Same rule as the rest of marketing: campaign managers only, checked on the server. */
async function access() {
  const { requireAnyPermission } = await import("@/platform/rbac/rbac.server");
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const a = await requireAnyPermission(["cmp.campaigns.manage"]);
  await (await import("./gate.server")).assertMarketingUser(a.userId);
  return { userId: a.userId, organizationId: a.organizationId, db: supabaseAdmin as any };
}

const levels = z.array(z.enum(HUNTER_SENIORITY)).max(3).default([]);
const departments = z.array(z.enum(HUNTER_DEPARTMENTS)).max(14).default([]);

/** Whether the Hunter key is set on the server, whether the SQL is installed, and how much of the month's allowance is used. */
export const getPeopleStatus = createServerFn({ method: "GET" }).handler(async () => {
  const { organizationId, db } = await access();
  const { lookupsThisMonth } = await import("./people-core");
  let installed = true;
  let used = 0;
  try {
    used = await lookupsThisMonth(db, organizationId);
  } catch (e: any) {
    if (e?.code && MISSING.has(e.code)) installed = false;
    else if (/does not exist|ob_people/i.test(String(e?.message))) installed = false;
    else throw e;
  }
  return { configured: !!process.env.HUNTER_API_KEY?.trim(), installed, monthlyCap: monthlyCap(), usedThisMonth: used, maxPerCall: PEOPLE_MAX_PER_CALL };
});

export const findPeople = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ prospectIds: z.array(z.string().uuid()).min(1).max(PEOPLE_MAX_PER_CALL), seniority: levels, department: departments }).parse(d))
  .handler(async ({ data }) => {
    const { userId, organizationId, db } = await access();
    const key = process.env.HUNTER_API_KEY?.trim();
    if (!key) throw new Error("البحث عن الأشخاص غير مُعدّ: لم يُضبط مفتاح Hunter على الخادم (HUNTER_API_KEY)");
    if (!limiter.allow(userId)) throw new Error("عمليات بحث كثيرة خلال دقيقة؛ انتظر قليلاً");
    const { findPeopleForProspects } = await import("./people-core");
    try {
      return await findPeopleForProspects(db, {
        organizationId, userId, prospectIds: data.prospectIds, seniority: data.seniority, department: data.department, key, monthlyCap: monthlyCap(),
        fetchFn: (url, init) => fetch(url, init) as any,
      });
    } catch (e: any) {
      if (e?.code && MISSING.has(e.code)) throw new Error(NEEDS_SQL);
      throw e;
    }
  });

export const listFoundPeople = createServerFn({ method: "GET" })
  .inputValidator((d: unknown) => {
    const raw: any = d ?? {};
    return z.object({ seniority: levels, department: departments, title: z.string().trim().max(80).optional(), page: z.number().int().min(1).max(1000).default(1) }).parse({ seniority: raw.seniority ?? [], department: raw.department ?? [], title: raw.title, page: raw.page ?? 1 });
  })
  .handler(async ({ data }) => {
    const { organizationId, db } = await access();
    const { listPeople } = await import("./people-core");
    try {
      return await listPeople(db, organizationId, data);
    } catch (e: any) {
      if (e?.code && MISSING.has(e.code)) return { total: 0, page: 1, pageSize: 25, people: [] as any[] };
      throw e;
    }
  });
