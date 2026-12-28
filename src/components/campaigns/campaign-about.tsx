import type { ReactNode } from "react";
import { formatDateTime } from "@/lib/utils";
import type { CampaignAbout as About } from "@/modules/campaigns/setup.server";

const list = (names: string[]) =>
  names.map((n, i) => (
    <span key={i}>
      {i > 0 && "، "}
      <bdi>{n}</bdi>
    </span>
  ));

/** Everything that was chosen for a campaign: numbers, text, people, exclusions, pace and dates. */
export function CampaignAbout({ about, campaign }: { about: About; campaign: { status: string; throttle_per_minute: number; scheduled_at?: string | null; started_at?: string | null; finished_at?: string | null; created_at: string } }) {
  const rows: [string, ReactNode][] = [
    [about.numbers.length > 1 ? "من الأرقام" : "من الرقم", list(about.numbers)],
    ["المستلمون", about.audience],
    ...(about.stages.length ? ([["المراحل", list(about.stages)], ["بالمرحلة من", about.minDays ? `${about.minDays} يوم أو أكثر` : "أي مدة"]] as [string, ReactNode][]) : []),
    ["المستثنون", about.excluded.length ? <>من وصلتهم: {list(about.excluded)}{about.follows && "، وكل «المتبقي» قبلها"}</> : "لا أحد"],
    ["الإيقاع", `${campaign.throttle_per_minute} رسالة في الدقيقة`],
    ["أُنشئت", formatDateTime(campaign.created_at)],
    ...(["draft", "scheduled"].includes(campaign.status) && campaign.scheduled_at ? ([["الموعد", formatDateTime(campaign.scheduled_at)]] as [string, ReactNode][]) : []),
    ...(campaign.started_at ? ([["بدأ الإرسال", formatDateTime(campaign.started_at)]] as [string, ReactNode][]) : []),
    ...(campaign.finished_at ? ([["انتهى الإرسال", formatDateTime(campaign.finished_at)]] as [string, ReactNode][]) : []),
    ["القالب", about.template ? <><bdi>{about.template.name}</bdi>{about.template.file && ` (معه ${about.template.file})`}</> : "—"],
  ];
  return (
    <div className="space-y-2 text-sm">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="min-w-0 break-words">{value}</dd>
          </div>
        ))}
      </dl>
      {about.template?.body && <p dir="auto" className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-muted/50 p-3 text-xs">{about.template.body}</p>}
    </div>
  );
}
