/**
 * Hunter.io «Domain Search»: the people (with title, level and department) that have an email at a company's domain.
 * The network call is passed in, so this is tested without Hunter. The key travels in a header, never in the address.
 */
export const HUNTER_URL = "https://api.hunter.io/v2/domain-search";
export const HUNTER_SENIORITY = ["junior", "senior", "executive"] as const;
export const HUNTER_DEPARTMENTS = ["executive", "it", "finance", "management", "sales", "legal", "support", "hr", "marketing", "communication", "education", "design", "health", "operations"] as const;

export type HunterPerson = {
  email: string;
  firstName: string | null;
  lastName: string | null;
  position: string | null;
  seniority: string | null;
  department: string | null;
  confidence: number | null;
  status: string | null;
  linkedin: string | null;
  phone: string | null;
};

export type HunterQuery = { domain: string; seniority?: string[]; department?: string[]; limit?: number };
export type FetchLike = (url: string, init: { headers: Record<string, string>; signal?: AbortSignal }) => Promise<{ status: number; json: () => Promise<any> }>;

const text = (v: unknown, max = 200): string | null => {
  const s = typeof v === "string" ? v.trim().slice(0, max) : "";
  return s || null;
};

/** What Hunter said went wrong, in words for the person using the page. */
export function hunterError(status: number): string {
  if (status === 401) return "مفتاح Hunter غير صحيح";
  if (status === 403 || status === 402) return "رصيد Hunter انتهى أو الخطة لا تسمح بهذا البحث";
  if (status === 429) return "Hunter يحدّ الطلبات الآن؛ انتظر قليلاً وأعد المحاولة";
  if (status === 400) return "طلب غير صالح لـ Hunter (تحقق من الموقع)";
  return `تعذّر الاتصال بـ Hunter (${status})`;
}

export async function searchDomain(query: HunterQuery, key: string, fetchFn: FetchLike): Promise<HunterPerson[]> {
  const params = new URLSearchParams({ domain: query.domain, type: "personal", limit: String(Math.min(Math.max(query.limit ?? 10, 1), 10)) });
  const seniority = (query.seniority ?? []).filter((s) => (HUNTER_SENIORITY as readonly string[]).includes(s));
  const department = (query.department ?? []).filter((d) => (HUNTER_DEPARTMENTS as readonly string[]).includes(d));
  if (seniority.length) params.set("seniority", seniority.join(","));
  if (department.length) params.set("department", department.join(","));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  let res;
  try {
    res = await fetchFn(`${HUNTER_URL}?${params}`, { headers: { "X-API-KEY": key, Accept: "application/json" }, signal: controller.signal });
  } catch {
    throw new Error("تعذّر الاتصال بـ Hunter");
  } finally {
    clearTimeout(timer);
  }
  if (res.status < 200 || res.status >= 300) throw new Error(hunterError(res.status));
  const body = await res.json().catch(() => null);
  const rows: any[] = Array.isArray(body?.data?.emails) ? body.data.emails : [];
  const out: HunterPerson[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    const email = text(r?.value, 320)?.toLowerCase() ?? null;
    if (!email || !email.includes("@") || seen.has(email)) continue;
    seen.add(email);
    const confidence = Number(r.confidence);
    out.push({
      email,
      firstName: text(r.first_name, 80),
      lastName: text(r.last_name, 80),
      position: text(r.position),
      seniority: text(r.seniority, 40),
      department: text(r.department, 40),
      confidence: Number.isFinite(confidence) ? Math.min(100, Math.max(0, Math.round(confidence))) : null,
      status: text(r.verification?.status, 40),
      linkedin: text(r.linkedin, 300),
      phone: text(r.phone_number, 40),
    });
  }
  return out;
}

/** «www.Example.com/contact» → «example.com», or null when the website is not usable. */
export function domainOf(website: string | null | undefined): string | null {
  const raw = (website ?? "").trim();
  if (!raw) return null;
  try {
    const host = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`).hostname.toLowerCase().replace(/^www\./, "");
    return host.includes(".") && !/^\d+\.\d+\.\d+\.\d+$/.test(host) ? host : null;
  } catch {
    return null;
  }
}
