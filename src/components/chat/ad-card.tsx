import { ExternalLink, Megaphone } from "lucide-react";
import { adName, type AdSource } from "@/modules/messaging/ad-source";

const APP = { facebook: "فيسبوك", instagram: "انستغرام" } as const;

/** Above a customer's message: the ad they pressed to write it. */
export function AdCard({ ad }: { ad: AdSource }) {
  const inside = (
    <>
      <span className="flex items-center gap-1 text-[11px] font-semibold text-primary">
        <Megaphone className="h-3.5 w-3.5 shrink-0" aria-hidden />
        <span className="flex-1">جاي من إعلان{ad.app ? ` ${APP[ad.app]}` : ""}</span>
        {ad.url && <ExternalLink className="h-3 w-3 shrink-0" aria-hidden />}
      </span>
      <span dir="auto" className="mt-0.5 block break-words text-[13px] font-semibold leading-snug">{adName(ad)}</span>
      {ad.title && ad.body && <span dir="auto" className="line-clamp-2 break-words text-xs leading-snug opacity-75">{ad.body}</span>}
    </>
  );
  const look = "mb-1 block w-full min-w-44 rounded-lg border border-primary/20 bg-primary/5 px-2.5 py-1.5 text-start";
  return ad.url ? (
    <a href={ad.url} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} className={look}>{inside}</a>
  ) : (
    <div className={look}>{inside}</div>
  );
}
