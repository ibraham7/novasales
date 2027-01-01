/**
 * One waiting reply, from «a customer wrote» to «answered / left to a person». The database, the model and WhatsApp are given
 * to it, so the tests run the whole path without sending anything.
 */
import { isOptOutMessage, normalizeOptOutText } from "../marketing/optout.ts";
import { UNREADABLE } from "../mcp/speech.ts";
import { AiError, type AskInput, type AskResult, type MediaPart } from "./gemini.ts";
import {
  CHAT_DAILY_LIMIT, HISTORY_ROWS, MAX_AGE_MINUTES, MAX_ATTEMPTS, MAX_MEDIA,
  CORRECTIONS, asksForPicture, handoverText, humanReplies, insideHours, isNotShown, isSticker, languageFor, parseAnswer, recent, samePhone, systemPrompt, transcript, unanswered, userPrompt,
  type AiSettings, type Answer, type Facts, type Row,
} from "./rules.ts";

type Db = any;
export type Job = { session_id: string; organization_id: string; due_at: string; attempts: number };
export type Session = { id: string; organization_id: string; channel_account_id: string; peer_identifier: string };

export type EngineDeps = {
  now: () => Date;
  allowed: (organizationId: string) => boolean;
  openKey: (sealed: string) => Promise<string>;
  ask: (input: AskInput) => Promise<AskResult>;
  /** The organization's knowledge files. */
  files: (organizationId: string) => Promise<MediaPart[]>;
  /** A photo or voice message, or null when it cannot be read. */
  media: (row: Row) => Promise<MediaPart | null>;
  /** Puts the words of the voice messages among these on them (`media_meta.transcript`), as far as it can. */
  hear: (organizationId: string, rows: Row[]) => Promise<void>;
  /** The customer's phone numbers (the chat itself may only hold WhatsApp's hidden id). */
  phones: (session: Session) => Promise<string[]>;
  blocked: (organizationId: string, phones: string[]) => Promise<boolean>;
  /** `answers`: the ids of the customer's messages this one answers. */
  send: (session: Session, text: string, answers: string[]) => Promise<{ ok: boolean; error?: string }>;
  notifyHandover: (session: Session) => void;
};

export type Outcome = { outcome: "sent" | "handover" | "skipped" | "failed" | "retry" | "postponed"; detail?: string };

const COLUMNS = "id,direction,content,message_type,media_url,media_meta,external_id,is_internal,status,reply_to_message_id,reply_to_snapshot,created_at";

/** Runs a query and gives its rows; a database error stops the job (it is tried again later). */
async function read(query: any): Promise<any> {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data;
}

/** The chat as it is now: the messages, whether a person has taken over, and what still waits for an answer. */
async function look(db: Db, session: Session) {
  const org = session.organization_id;
  const [rows, state] = await Promise.all([
    read(db.from("msg_messages").select(COLUMNS).eq("organization_id", org).eq("session_id", session.id).order("created_at", { ascending: false }).limit(HISTORY_ROWS)),
    read(db.from("ai_reply_chats").select("state,resumed_at").eq("organization_id", org).eq("session_id", session.id).maybeSingle()),
  ]);
  const resumedAt: string | null = state?.resumed_at ?? null;
  let human = humanReplies(rows, resumedAt);
  // A campaign's message is reported back by WhatsApp as if it was typed on the phone.
  const ids = human.map((r) => r.external_id).filter(Boolean);
  if (ids.length) {
    const sent = await read(db.from("cmp_recipients").select("external_message_id").eq("organization_id", org).in("external_message_id", ids));
    human = humanReplies(rows, resumedAt, new Set((sent ?? []).map((r: any) => r.external_message_id)));
  }
  return { rows: rows as Row[], state: (state?.state ?? "on") as "on" | "paused" | "handover", resumedAt, tookOver: human.length > 0, waiting: unanswered(rows) };
}

export async function setChatState(db: Db, organizationId: string, sessionId: string, state: "on" | "paused" | "handover", now: Date, extra: { userId?: string | null; resumedAt?: string | null } = {}) {
  const { error } = await db.from("ai_reply_chats").upsert(
    { session_id: sessionId, organization_id: organizationId, state, resumed_at: state === "on" ? now.toISOString() : (extra.resumedAt ?? null), changed_by: extra.userId ?? null, updated_at: now.toISOString() },
    { onConflict: "session_id" },
  );
  if (error) throw new Error(error.message);
}

/** What the chat page shows. */
export async function chatStatus(db: Db, session: Session): Promise<"on" | "paused" | "handover"> {
  const chat = await look(db, session);
  return chat.state === "on" && chat.tookOver ? "paused" : chat.state;
}

async function log(db: Db, job: Job, outcome: "sent" | "handover" | "skipped" | "failed", detail?: string, usage?: AskResult) {
  const { error } = await db.from("ai_reply_log").insert({
    organization_id: job.organization_id, session_id: job.session_id, outcome, detail: detail?.slice(0, 300) ?? null,
    input_tokens: usage?.inputTokens ?? null, output_tokens: usage?.outputTokens ?? null,
  });
  if (error) console.error("[ai-reply] log not saved", error.message);
}

/** «إيقاف» asks for silence. «إلغاء» in a chat is an order being cancelled, unless it names the messages themselves. */
export function asksForSilence(text: string): boolean {
  if (!isOptOutMessage(text)) return false;
  const plain = normalizeOptOutText(text);
  return !/^(الغاء|cancel|iptal)( |$)/.test(plain) || /اشتراك|رساي?ل|رسائل|message|subscri|mesaj|abone/.test(plain);
}

/** What the company said and what the customer said, for checking prices. Prices inside a PDF cannot be checked, and one that stands only in an ad is for a person to confirm. */
export function factsOf(persona: string, rows: Row[], hasFiles: boolean): Facts {
  const words = (r: Row) => `${r.content ?? ""} ${r.media_meta?.transcript ?? ""}`.trim();
  const said = (direction: string) => rows.filter((r) => r.direction === direction).map(words);
  const customer = said("inbound");
  // Automatic greetings and the assistant's own answers are no promise of a person.
  const people = humanReplies(rows, null).map(words).join("\n");
  return {
    company: hasFiles ? null : [persona, ...said("outbound")].join("\n"), customer: customer.join("\n"),
    claims: { persona: hasFiles ? null : persona, people, customer },
    language: languageFor(rows), asked: customer.at(-1) ?? "", persona,
  };
}

/** Asks the model, and once more with a word of correction when its answer cannot be used. Null: still not usable. */
export async function answerFor(ask: EngineDeps["ask"], input: AskInput, maxChars: number, facts: Facts | null): Promise<{ answer: Answer | null; usage: AskResult }> {
  const first = await ask(input);
  const answer = parseAnswer(first.text, maxChars, facts);
  const doubt = answer?.action === "reply" ? answer.doubt : undefined;
  const wrong = !answer ? "form" : doubt ? doubt : answer.action === "handover" && answer.why && answer.why !== "unknown" ? answer.why : null;
  if (!wrong) return { answer, usage: first };
  const again = await ask({ ...input, prompt: `${input.prompt}\n\n${CORRECTIONS[wrong]}` }).catch(() => null);
  if (!again) return { answer, usage: first };
  const sum = (a: number | null, b: number | null) => (a === null && b === null ? null : (a ?? 0) + (b ?? 0));
  const second = parseAnswer(again.text, maxChars, facts);
  // An answer with the right numbers and a flaw in its wording is still better than none.
  return { answer: !second || (doubt && second.action === "handover") ? answer : second, usage: { text: again.text, inputTokens: sum(first.inputTokens, again.inputTokens), outputTokens: sum(first.outputTokens, again.outputTokens) } };
}

async function decide(db: Db, deps: EngineDeps, job: Job): Promise<{ result: Outcome; usage?: AskResult }> {
  const skip = (detail: string) => ({ result: { outcome: "skipped", detail } as Outcome });
  const org = job.organization_id;
  const now = deps.now();
  if (!deps.allowed(org)) return skip("not_allowed");
  const settings: AiSettings | null = await read(db.from("ai_reply_settings").select("*").eq("organization_id", org).maybeSingle());
  if (!settings?.enabled || !settings.api_key_sealed) return skip("off");
  const session: Session | null = await read(db.from("msg_sessions").select("id,organization_id,channel_account_id,peer_identifier").eq("organization_id", org).eq("id", job.session_id).maybeSingle());
  if (!session || !settings.account_ids.includes(session.channel_account_id)) return skip("other_number");
  if (/@(g\.us|broadcast|newsletter)$/i.test(session.peer_identifier)) return skip("group");
  if (!insideHours(settings.hours_from, settings.hours_to, settings.timezone, now)) return skip("outside_hours");

  const chat = await look(db, session);
  if (chat.state !== "on") return skip(chat.state);
  if (chat.tookOver) {
    await setChatState(db, org, session.id, "paused", now, { resumedAt: chat.resumedAt });
    return skip("agent_replied");
  }
  const last = chat.waiting.at(-1);
  if (!last) return skip("answered");
  if (now.getTime() - new Date(last.created_at).getTime() > MAX_AGE_MINUTES * 60_000) return skip("too_old");
  if (chat.waiting.some((r) => asksForSilence(r.content ?? ""))) return skip("opted_out");

  const phones = await deps.phones(session);
  if (settings.test_numbers.length && !phones.some((p) => settings.test_numbers.some((t) => samePhone(p, t)))) return skip("not_test_number");
  if (await deps.blocked(org, phones)) return skip("opted_out");

  const since = new Date(now.getTime() - 24 * 3600_000).toISOString();
  const count = async (query: any): Promise<number> => {
    const { count: n, error } = await query.eq("outcome", "sent").gte("created_at", since);
    if (error) throw new Error(error.message);
    return n ?? 0;
  };
  const [inOrg, inChat] = await Promise.all([
    count(db.from("ai_reply_log").select("id", { count: "exact", head: true }).eq("organization_id", org)),
    count(db.from("ai_reply_log").select("id", { count: "exact", head: true }).eq("organization_id", org).eq("session_id", session.id)),
  ]);
  if (inOrg >= settings.daily_limit) return skip("daily_limit");
  const handOver = async (detail: string, usage?: AskResult, translated?: string) => {
    // Opening voice messages and photos takes a while too: a person may have answered by now.
    const latest = await look(db, session);
    if (latest.state !== "on") return skip(latest.state);
    if (latest.tookOver) {
      await setChatState(db, org, session.id, "paused", deps.now(), { resumedAt: latest.resumedAt });
      return skip("agent_replied");
    }
    await setChatState(db, org, session.id, "handover", deps.now(), { resumedAt: chat.resumedAt });
    const text = handoverText(settings.handover_message, chat.rows, translated);
    if (text) await deps.send(session, text, chat.waiting.map((r) => r.id));
    deps.notifyHandover(session);
    return { result: { outcome: "handover", detail } as Outcome, usage };
  };
  if (inChat >= CHAT_DAILY_LIMIT) return handOver("chat_limit");

  const shown = recent(chat.rows);
  await deps.hear(org, shown.filter((r) => r.message_type === "audio"));
  // Photos of the last lines, also those already answered («how much is this one?» comes later); a voice message that could not be written
  // out is played to the model itself while it waits for its answer.
  const waiting = new Set(chat.waiting.map((r) => r.id));
  // «This one?» may point at a photo, also one of ours, that is long gone from the last lines.
  const pointed = new Set(chat.waiting.map((r) => r.reply_to_message_id).filter((id): id is string => !!id));
  const missing = [...pointed].filter((id) => !shown.some((r) => r.id === id));
  const older: Row[] = missing.length ? await read(db.from("msg_messages").select(COLUMNS).eq("organization_id", org).eq("session_id", session.id).in("id", missing)) : [];
  const rank = (r: Row) => (waiting.has(r.id) || pointed.has(r.id) ? 1 : 0);
  const open = [...older, ...shown]
    .filter((r) => r.media_url && !isSticker(r) && (r.direction === "inbound" || pointed.has(r.id)) && (r.message_type === "image" || (r.message_type === "audio" && waiting.has(r.id) && !r.media_meta?.transcript)))
    .map((r, i) => ({ r, i }))
    .sort((a, b) => rank(a.r) - rank(b.r) || a.i - b.i)
    .slice(-MAX_MEDIA)
    .map(({ r }) => r);
  const [key, files, media] = await Promise.all([deps.openKey(settings.api_key_sealed), deps.files(org), Promise.all(open.map(deps.media))]);
  const seen = media.filter((m): m is MediaPart => m !== null);
  const pictures = open.filter((r, i) => media[i] && r.message_type === "image").map((r) => r.id);
  // Something the customer just sent that cannot be seen or heard: answering around it would be guessing.
  const opened = new Set(open.filter((_, i) => media[i]).map((r) => r.id));
  const unread = (r: Row) =>
    isNotShown(r) || (!isSticker(r) && (r.message_type === "audio" ? r.media_meta?.transcript === UNREADABLE || (!r.media_meta?.transcript && !opened.has(r.id)) : r.message_type === "image" ? !opened.has(r.id) : !!r.message_type && r.message_type !== "text"));
  if (chat.waiting.some(unread)) return handOver("attachment");
  if (asksForPicture(chat.waiting)) return handOver("picture");
  let answer: Answer | null;
  let usage: AskResult;
  try {
    ({ answer, usage } = await answerFor(deps.ask, { key, model: settings.model, system: systemPrompt(settings, now, files.length > 0), prompt: userPrompt(transcript(chat.rows, pictures), languageFor(shown)), media: [...files, ...seen] }, settings.max_chars, factsOf(settings.persona, shown, files.length > 0)));
  } catch (e) {
    // What Google refuses to answer needs a person; everything else is handled by the caller.
    if (e instanceof AiError && e.kind === "blocked") return handOver("blocked");
    throw e;
  }
  if (!answer) throw new AiError("retry", "رد Gemini ليس بالشكل المتفق عليه");

  // Writing took a few seconds. If a person answered or paused it meanwhile, or the customer wrote more, this answer is not sent.
  const after = await look(db, session);
  if (after.state !== "on") return skip(after.state);
  if (after.tookOver) {
    await setChatState(db, org, session.id, "paused", deps.now(), { resumedAt: after.resumedAt });
    return skip("agent_replied");
  }
  if (!after.waiting.length) return skip("answered");
  if (after.waiting.at(-1)!.id !== last.id) return { result: { outcome: "postponed" }, usage };

  if (answer.action === "handover") return handOver(answer.why ?? "asked", usage, answer.message);
  const sent = await deps.send(session, answer.message, chat.waiting.map((r) => r.id));
  if (!sent.ok) deps.notifyHandover(session);
  return { result: sent.ok ? { outcome: "sent" } : { outcome: "failed", detail: sent.error ?? "send_failed" }, usage };
}

/** Handles a claimed job and leaves the queue right: done, or due again later. Never throws. */
export async function processJob(db: Db, deps: EngineDeps, job: Job): Promise<Outcome> {
  const org = job.organization_id;
  // «due_at» still what it was: no message arrived meanwhile. Otherwise the job stays for the newer message.
  const mine = (q: any) => q.eq("session_id", job.session_id).eq("due_at", job.due_at);
  const again = (seconds: number, attempts: number) => mine(db.from("ai_reply_jobs").update({ due_at: new Date(deps.now().getTime() + seconds * 1000).toISOString(), claimed_at: null, attempts }));
  const release = () => db.from("ai_reply_jobs").update({ claimed_at: null }).eq("session_id", job.session_id);
  try {
    const { result, usage } = await decide(db, deps, job);
    if (result.outcome === "postponed") {
      await again(3, job.attempts);
      await release();
      return result;
    }
    await mine(db.from("ai_reply_jobs").delete());
    await release();
    await log(db, job, result.outcome as "sent" | "handover" | "skipped" | "failed", result.detail, usage);
    if (usage) await db.from("ai_reply_settings").update({ last_error: null, last_error_at: null }).eq("organization_id", org).not("last_error", "is", null);
    return result;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    const final = (e instanceof AiError && e.kind === "config") || job.attempts + 1 >= MAX_ATTEMPTS;
    try {
      if (!final) {
        await again(20 * (job.attempts + 1), job.attempts + 1);
        await release();
        return { outcome: "retry", detail: message };
      }
      await mine(db.from("ai_reply_jobs").delete());
      await release();
      await log(db, job, "failed", message);
      // The customer wrote and got nothing: someone has to know now, not when the settings page is next opened.
      deps.notifyHandover({ id: job.session_id, organization_id: org } as Session);
      // Shown to the manager on the settings page; the customer's message is waiting for a person as usual.
      if (e instanceof AiError) await db.from("ai_reply_settings").update({ last_error: message, last_error_at: deps.now().toISOString() }).eq("organization_id", org);
    } catch (inner) {
      console.error("[ai-reply] queue not updated", inner instanceof Error ? inner.message : inner);
    }
    console.error("[ai-reply] failed", message);
    return { outcome: "failed", detail: message };
  }
}
