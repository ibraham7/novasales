// The Meta ad (Facebook / Instagram) a customer pressed before writing. WhatsApp attaches it to their first message.
// Kept on the message (`msg_messages.media_meta.ad`) and on the ticket (`opp_opportunities.custom_fields.ads`).
export type AdSource = {
  /** The ad's headline, as the customer saw it. */
  title?: string;
  body?: string;
  /** The ad's number in Ads Manager. */
  id?: string;
  url?: string;
  app?: "facebook" | "instagram";
  /** Meta's click id. */
  clid?: string;
};

const text = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : typeof v === "number" ? String(v) : undefined);
const link = (v: unknown): string | undefined => {
  const s = text(v, 1000);
  return s && /^https:\/\//i.test(s) ? s : undefined;
};
const appOf = (v: unknown, url?: string): AdSource["app"] => {
  const s = `${typeof v === "string" ? v : ""} ${url ?? ""}`.toLowerCase();
  return s.includes("instagram") ? "instagram" : s.includes("facebook") || s.includes("fb.me") || s.includes("fb.com") ? "facebook" : undefined;
};

/** Reads a stored value back safely; null when it says nothing about an ad. */
export function asAd(value: unknown): AdSource | null {
  const v = value as any;
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const url = link(v.url);
  const ad: AdSource = { title: text(v.title, 200), body: text(v.body, 500), id: text(v.id, 60), url, app: appOf(v.app, url), clid: text(v.clid, 300) };
  for (const key of Object.keys(ad) as (keyof AdSource)[]) if (ad[key] === undefined) delete ad[key];
  return ad.title || ad.body || ad.id || ad.url || ad.clid ? ad : null;
}

export const asAds = (value: unknown): AdSource[] => (Array.isArray(value) ? value.map(asAd).filter((a): a is AdSource => !!a).slice(0, 10) : []);

/** WhatsApp linked by QR: the ad is in the message's `contextInfo`, which Evolution puts beside the message or inside it. */
export function readLinkedAd(data: any): AdSource | null {
  const message = data?.message && typeof data.message === "object" ? data.message : {};
  const contexts = [data?.contextInfo, message.contextInfo, ...Object.values(message).map((part: any) => part?.contextInfo)];
  for (const context of contexts) {
    const ad = context?.externalAdReply;
    if (!ad || typeof ad !== "object") continue;
    // Ordinary link previews use the same field: only what Meta marks as an ad counts.
    const isAd = ad.sourceType === "ad" || !!ad.ctwaClid || context.entryPointConversionSource === "ctwa_ad" || context.conversionSource === "FB_Ads";
    if (isAd) return asAd({ title: ad.title, body: ad.body, id: ad.sourceId, url: ad.sourceUrl, app: ad.sourceApp ?? context.entryPointConversionApp, clid: ad.ctwaClid });
  }
  return null;
}

/** The official WhatsApp API: `message.referral`. */
export function readReferral(referral: any): AdSource | null {
  if (!referral || typeof referral !== "object") return null;
  return asAd({ title: referral.headline, body: referral.body, id: referral.source_id, url: referral.source_url, app: undefined, clid: referral.ctwa_clid });
}

/** What the team sees as the ad's name. */
export const adName = (ad: AdSource): string => ad.title ?? (ad.body ? ad.body.slice(0, 80) : ad.id ? `إعلان رقم ${ad.id}` : "إعلان ميتا");

const sameAd = (a: AdSource, b: AdSource) => (a.id && b.id ? a.id === b.id : adName(a) === adName(b));

/** Adds an ad to those a ticket already has: each ad once, the first one stays first. */
export function addAds(current: unknown, added: AdSource[]): AdSource[] {
  const ads = asAds(current);
  for (const ad of added) if (!ads.some((a) => sameAd(a, ad))) ads.push(ad);
  return ads.slice(0, 10);
}
