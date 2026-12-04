/**
 * Finding the people at discovered businesses. The database and the Hunter call are passed in. Every query is scoped to one
 * organization. A lookup spends the organization's Hunter allowance, so: the month's allowance is checked first, and a
 * domain already looked up in the last 30 days is not looked up again (its saved people are returned).
 */
import { domainOf, searchDomain, type FetchLike, type HunterQuery } from "./hunter.ts";

export const PEOPLE_CACHE_DAYS = 30;
export const PEOPLE_MAX_PER_CALL = 10;
export const DEFAULT_MONTHLY_LOOKUPS = 20;

const monthStart = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();

export async function lookupsThisMonth(db: any, organizationId: string, now = new Date()): Promise<number> {
  const { data, error } = await db.from("ob_people_lookups").select("id").eq("organization_id", organizationId).eq("status", "done").gte("created_at", monthStart(now));
  if (error) throw new Error(error.message);
  return (data ?? []).length;
}

export type FindInput = {
  organizationId: string;
  userId: string;
  prospectIds: string[];
  seniority?: string[];
  department?: string[];
  key: string;
  fetchFn: FetchLike;
  monthlyCap: number;
  now?: Date;
};
export type FindResult = { searched: number; cached: number; noWebsite: number; found: number; failed: number; stoppedByCap: boolean; errors: string[] };

export async function findPeopleForProspects(db: any, input: FindInput): Promise<FindResult> {
  const now = input.now ?? new Date();
  const out: FindResult = { searched: 0, cached: 0, noWebsite: 0, found: 0, failed: 0, stoppedByCap: false, errors: [] };
  const ids = [...new Set(input.prospectIds)].slice(0, PEOPLE_MAX_PER_CALL);
  if (!ids.length) return out;
  const { data: prospects, error } = await db.from("ob_prospects").select("id,website").eq("organization_id", input.organizationId).in("id", ids);
  if (error) throw new Error(error.message);
  let used = await lookupsThisMonth(db, input.organizationId, now);
  const cacheFrom = new Date(now.getTime() - PEOPLE_CACHE_DAYS * 86_400_000).toISOString();
  const doneDomains = new Set<string>();
  for (const p of prospects ?? []) {
    const domain = domainOf(p.website);
    if (!domain) { out.noWebsite++; continue; }
    if (doneDomains.has(domain)) { out.cached++; continue; }
    const { data: recent } = await db.from("ob_people_lookups").select("id").eq("organization_id", input.organizationId).eq("domain", domain).eq("status", "done").gte("created_at", cacheFrom).limit(1);
    if ((recent ?? []).length) { out.cached++; doneDomains.add(domain); continue; }
    if (used >= input.monthlyCap) { out.stoppedByCap = true; break; }
    const query: HunterQuery = { domain, seniority: input.seniority, department: input.department };
    try {
      const people = await searchDomain(query, input.key, input.fetchFn);
      used++;
      out.searched++;
      doneDomains.add(domain);
      if (people.length) {
        const rows = people.map((x) => ({
          organization_id: input.organizationId, prospect_id: p.id, provider: "hunter", first_name: x.firstName, last_name: x.lastName, position: x.position,
          seniority: x.seniority, department: x.department, email: x.email, email_confidence: x.confidence, email_status: x.status, linkedin: x.linkedin, phone: x.phone, fetched_at: now.toISOString(),
        }));
        const { error: saveError } = await db.from("ob_people").upsert(rows, { onConflict: "organization_id,prospect_id,email" });
        if (saveError) throw new Error(saveError.message);
        out.found += people.length;
      }
      await db.from("ob_people_lookups").insert({ organization_id: input.organizationId, prospect_id: p.id, domain, status: "done", results_count: people.length, created_by: input.userId, created_at: now.toISOString() });
    } catch (e) {
      out.failed++;
      const message = (e instanceof Error ? e.message : "تعذّر البحث").slice(0, 300);
      if (!out.errors.includes(message)) out.errors.push(message);
      await db.from("ob_people_lookups").insert({ organization_id: input.organizationId, prospect_id: p.id, domain, status: "failed", error: message, created_by: input.userId, created_at: now.toISOString() });
      // A wrong key or an exhausted plan fails every other lookup the same way: stop instead of repeating it.
      if (/مفتاح|رصيد|يحدّ/.test(message)) break;
    }
  }
  return out;
}

export type PeopleFilter = { seniority?: string[]; department?: string[]; title?: string; page?: number; pageSize?: number };

export async function listPeople(db: any, organizationId: string, filter: PeopleFilter = {}) {
  const pageSize = Math.min(Math.max(filter.pageSize ?? 25, 1), 100);
  const page = Math.max(filter.page ?? 1, 1);
  let q = db.from("ob_people").select("id,prospect_id,first_name,last_name,position,seniority,department,email,email_confidence,email_status,linkedin,phone,created_at", { count: "exact" }).eq("organization_id", organizationId);
  if (filter.seniority?.length) q = q.in("seniority", filter.seniority);
  if (filter.department?.length) q = q.in("department", filter.department);
  const title = filter.title?.trim().replace(/[%,()]/g, " ").slice(0, 80);
  if (title) q = q.ilike("position", `%${title}%`);
  const { data, error, count } = await q.order("created_at", { ascending: false }).range((page - 1) * pageSize, page * pageSize - 1);
  if (error) throw new Error(error.message);
  const rows: any[] = data ?? [];
  const prospectIds = [...new Set(rows.map((r) => r.prospect_id))] as string[];
  const names = new Map<string, { name: string; website: string | null }>();
  if (prospectIds.length) {
    const { data: ps } = await db.from("ob_prospects").select("id,name,website").eq("organization_id", organizationId).in("id", prospectIds);
    for (const p of ps ?? []) names.set(p.id, { name: p.name, website: p.website ?? null });
  }
  return { total: count ?? rows.length, page, pageSize, people: rows.map((r) => ({ ...r, company: names.get(r.prospect_id)?.name ?? null, website: names.get(r.prospect_id)?.website ?? null })) };
}
