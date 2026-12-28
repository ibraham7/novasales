/**
 * What the person chose while preparing a campaign, kept with it (`audience_filter.setup`): it lets a draft be continued later,
 * says in the campaign's details whom it was for, and lets «إرسال للمتبقي» ask the same stages again. Pure.
 */
export type AudienceMode = "file" | "contacts" | "stage" | "pipeline";
export type CampaignSetup = {
  mode: AudienceMode;
  step?: number;
  stage_ids?: string[];
  min_days?: number;
  /** People the person unticked by hand in the stages' list. */
  unticked?: string[];
  /** The first campaign of a chain of «إرسال للمتبقي»: whoever any campaign of the chain reached is left out. */
  root?: string;
};
type Source = { id: string; name: string; audience_filter?: any };

const REST = /\s*\(المتبقي(?:\s+\d+)?\)$/;

/** «عرض رأس السنة» → «عرض رأس السنة (المتبقي)», then «(المتبقي 2)», …: the first name nobody has. */
export function restName(name: string, taken: string[]): string {
  const base = name.replace(REST, "").slice(0, 180);
  const used = new Set(taken.map((n) => n.trim()));
  for (let i = 1; ; i++) {
    const next = `${base} (المتبقي${i > 1 ? ` ${i}` : ""})`;
    if (!used.has(next)) return next;
  }
}

/**
 * The first campaign of the chain, and whose people a «remaining» campaign leaves out: the first one and what the person had chosen.
 * The rest of the chain, the source too, is added at every count and send, so the list does not grow with every day's campaign.
 */
export function restOf(source: Source): { root: string; excludeIds: string[] } {
  const root = (source.audience_filter?.setup?.root as string | undefined) ?? source.id;
  return { root, excludeIds: [...new Set([root, ...((source.audience_filter?.exclude_campaign_ids ?? []) as string[])])] };
}

/**
 * The people of the chosen stages at launch time. Nobody unticked: everyone who is in the stages now. A list trimmed by hand is
 * never added to; only those who left the stages meanwhile (they paid, or were lost) are taken off.
 */
export function refreshedContacts(saved: string[], now: string[], unticked: string[]): string[] {
  if (!unticked.length) return now;
  const still = new Set(now);
  return saved.filter((id) => still.has(id));
}

/** The audience step of the form as it was saved. A campaign older than the setup keeps its people as a chosen list. */
export function choiceOf(filter: any) {
  const setup = filter?.setup as CampaignSetup | undefined;
  return {
    mode: (setup?.mode ?? (filter?.contact_ids ? "contacts" : "stage")) as AudienceMode,
    contactIds: (filter?.contact_ids ?? []) as string[],
    lifecycle: (filter?.lifecycle_stage ?? "lead") as string,
    stages: { stageIds: setup?.stage_ids ?? [], minDays: setup?.min_days ?? 0, unticked: setup?.unticked ?? [] },
    excludeIds: (filter?.exclude_campaign_ids ?? []) as string[],
  };
}
