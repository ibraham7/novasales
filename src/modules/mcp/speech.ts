/**
 * Voice notes as text. Claude cannot hear, so each one is written out once by the organization's own Gemini key and kept with the
 * message; every later reading finds it there. The work goes through one queue: a reading waits a while for what it needs, and what is
 * not ready goes on in the background for the next reading. What it touches comes from outside, so it can be tested.
 */
export type Voice = { id: string; organization_id: string; message_type: string; media_url?: string | null; media_meta?: any };
export type SpeechDeps = {
  /** The key of the organization, or null when it has none. */
  key: (organizationId: string) => Promise<string | null>;
  /** Writes one message out. Null: the file can no longer be opened. */
  write: (voice: Voice, key: string) => Promise<string | null>;
  save: (voice: Voice, transcript: string) => Promise<void>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
};
export type SpeechState = { /** Still on their way. */ waiting: number; /** Organizations without a key. */ noKey: string[]; /** What stopped the work, in our own words. */ problem: string | null };

const AT_ONCE = 4;
const MAX_WAITING = 1500;
export const UNREADABLE = "(تعذر تفريغها)";
export const needsWriting = (v: Voice) => v.message_type === "audio" && !!v.media_url?.startsWith("crm-files/") && !v.media_meta?.transcript;

export function speechQueue(deps: SpeechDeps) {
  const jobs = new Map<string, { voice: Voice; key: string; done: Promise<void>; finish: () => void }>();
  const line: string[] = [];
  /** After a refusal (limit reached, bad key) an organization rests, instead of every message running into the same wall. */
  const resting = new Map<string, { until: number; why: string }>();
  let running = 0;

  const rest = (organizationId: string) => {
    const r = resting.get(organizationId);
    if (r && r.until <= deps.now()) resting.delete(organizationId);
    return resting.get(organizationId) ?? null;
  };

  async function one(voice: Voice, key: string) {
    for (let attempt = 1; ; attempt++) {
      if (rest(voice.organization_id)) return;
      try {
        const text = (await deps.write(voice, key))?.trim() || UNREADABLE;
        await deps.save(voice, text);
        voice.media_meta = { ...voice.media_meta, transcript: text };
        return;
      } catch (e: any) {
        if (e?.kind === "blocked") { await deps.save(voice, UNREADABLE).catch(() => {}); voice.media_meta = { ...voice.media_meta, transcript: UNREADABLE }; return; }
        if (e?.kind === "retry" && attempt < 2) { await deps.sleep(2500); continue; }
        if (e?.kind) resting.set(voice.organization_id, { until: deps.now() + 45_000, why: e.message });
        else console.error("[MCP] voice note not written out", voice.id, e?.message ?? e);
        return;
      }
    }
  }
  function next() {
    while (running < AT_ONCE && line.length) {
      const job = jobs.get(line.shift()!)!;
      running++;
      void one(job.voice, job.key).catch(() => {}).finally(() => { running--; jobs.delete(job.voice.id); job.finish(); next(); });
    }
  }

  /** Writes out the voice notes among these messages and puts the text on them, for at most `waitMs`. */
  return async function writeOut(messages: Voice[], waitMs: number): Promise<SpeechState> {
    const wanted = messages.filter(needsWriting);
    const orgs = [...new Set(wanted.map((v) => v.organization_id))];
    const keys = new Map(await Promise.all(orgs.map(async (o) => [o, await deps.key(o)] as const)));
    const mine: { voice: Voice; job: { voice: Voice; done: Promise<void> } }[] = [];
    for (const voice of wanted) {
      const key = keys.get(voice.organization_id);
      if (!key || rest(voice.organization_id)) continue;
      let job = jobs.get(voice.id);
      if (!job) {
        if (line.length >= MAX_WAITING) break;
        let finish = () => {};
        const done = new Promise<void>((r) => (finish = r));
        jobs.set(voice.id, (job = { voice, key, done, finish }));
        line.push(voice.id);
      }
      mine.push({ voice, job });
    }
    next();
    if (mine.length && waitMs > 0) await Promise.race([Promise.all(mine.map((m) => m.job.done)), deps.sleep(waitMs)]);
    // Another reading may have asked for the same message: its text is on that reading's copy.
    for (const { voice, job } of mine) if (job.voice.media_meta?.transcript) voice.media_meta = { ...voice.media_meta, transcript: job.voice.media_meta.transcript };
    return {
      waiting: wanted.filter((v) => keys.get(v.organization_id) && needsWriting(v)).length,
      noKey: orgs.filter((o) => !keys.get(o)),
      problem: orgs.map((o) => rest(o)?.why).find(Boolean) ?? null,
    };
  };
}
