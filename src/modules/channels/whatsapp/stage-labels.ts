/**
 * Pipeline stages shown on the phone as WhatsApp Business labels (from the system to the phone only).
 * What happens to one chat, with the engine and the database passed in (tested with fakes).
 */

/** WhatsApp's own lists (Unread, Favorites, Groups) come as labels 1 to 3 on every number; a stage is never linked to them. */
const WHATSAPP_LISTS = new Set(["1", "2", "3"]);
export const isOwnLabel = (id: string) => /^\d{1,10}$/.test(id) && !WHATSAPP_LISTS.has(id);

/** Waits of 2, 4, 8 … minutes, never over an hour: about 20 hours in all, so an engine that is down for long loses nothing. */
export const MAX_ATTEMPTS = 24;
const MAX_WAIT_MINUTES = 60;

/** Only this chat has a problem, not the number. */
class UnknownChatId extends Error {}
/** Chats changed per number in one minute, and the pause between two changes: the phone's account is never flooded. */
export const CHATS_PER_MINUTE = 5;
export const PAUSE_MS = 1_500;

/** WA_STAGE_LABEL_ORGS: the organizations the feature is open for. `null` = all of them, empty = nobody. */
export function openOrgs(list: string | undefined): string[] | null {
  const ids = (list ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  return ids.includes("*") ? null : ids;
}
export function stageLabelsOpen(list: string | undefined, organizationId: string): boolean {
  const ids = openOrgs(list);
  return ids === null || ids.includes(organizationId);
}

/** A row of the SQL function wa_stage_labels_due. */
export type DueChat = {
  session_id: string;
  organization_id: string;
  channel_account_id: string;
  peer: string;
  chat_jid: string | null;
  /** When the ticket entered its stage. Passed back exactly as it came: the database keeps more digits than a JS Date. */
  entry: string;
  /** The label of the ticket's stage; null = the stage has none. */
  target: string | null;
  placed: string[];
  attempts: number;
};

export type LabelEngine = {
  /** The hidden id (…@lid) of a customer known by phone number; WhatsApp files its chats under it. */
  hiddenId(peer: string): Promise<string | null>;
  set(chatJid: string, labelId: string, on: boolean): Promise<void>;
  pause(): Promise<void>;
};

export type ChatResult = {
  session_id: string;
  organization_id: string;
  placed: string[];
  handled_entry?: string;
  chat_jid: string | null;
  tried_entry: string;
  attempts: number;
  next_try_at: string | null;
  last_error: string | null;
  updated_at: string;
};

/**
 * Puts the stage's label on the chat, then takes off the labels we had put for earlier stages. A label we did not put is
 * never touched. A failure is kept with the chat and tried again later; after a few times we leave this move alone.
 */
export async function syncChat(chat: DueChat, engine: LabelEngine, now = () => new Date()): Promise<{ row: ChatResult; failed: boolean; numberProblem?: boolean }> {
  let placed = [...chat.placed];
  let jid = chat.chat_jid ?? (/@lid$/i.test(chat.peer) ? chat.peer : null);
  const row = (rest: Partial<ChatResult>): ChatResult => ({
    session_id: chat.session_id, organization_id: chat.organization_id, placed, chat_jid: jid, tried_entry: chat.entry,
    attempts: 0, next_try_at: null, last_error: null, updated_at: now().toISOString(), ...rest,
  });
  try {
    jid ??= await engine.hiddenId(chat.peer);
    if (!jid) throw new UnknownChatId("لم يُعرف معرّف المحادثة على الهاتف بعد");
    let changed = false;
    const change = async (labelId: string, on: boolean) => {
      if (changed) await engine.pause();
      changed = true;
      await engine.set(jid!, labelId, on);
      placed = on ? [...placed, labelId] : placed.filter((x) => x !== labelId);
    };
    if (chat.target && !placed.includes(chat.target)) await change(chat.target, true);
    for (const old of chat.placed) if (old !== chat.target) await change(old, false);
    return { failed: false, row: row({ handled_entry: chat.entry }) };
  } catch (error) {
    const attempts = chat.attempts + 1;
    const numberProblem = !(error instanceof UnknownChatId);
    const last_error = (error instanceof Error ? error.message : String(error)).slice(0, 300);
    if (attempts >= MAX_ATTEMPTS) return { failed: true, numberProblem, row: row({ attempts, last_error, handled_entry: chat.entry }) };
    return { failed: true, numberProblem, row: row({ attempts, last_error, next_try_at: new Date(now().getTime() + Math.min(2 ** attempts, MAX_WAIT_MINUTES) * 60_000).toISOString() }) };
  }
}

/** One number's chats, one after the other. Two engine failures in a row mean the number itself has a problem: the rest waits. */
export async function syncNumber(chats: DueChat[], engine: LabelEngine, save: (row: ChatResult) => Promise<void>): Promise<{ done: number; failed: number }> {
  let done = 0, failed = 0, inARow = 0;
  for (const chat of chats) {
    if (done + failed) await engine.pause();
    const result = await syncChat(chat, engine);
    await save(result.row);
    if (result.failed) failed++; else done++;
    inARow = result.numberProblem ? inARow + 1 : 0;
    if (inARow >= 2) break;
  }
  return { done, failed };
}

export type StageLink = { stageId: string; labelId: string };
/** What saving the links changes: an untouched link keeps its date, so it is not mistaken for a new one. */
export function linkChanges(before: StageLink[], after: StageLink[]): { set: StageLink[]; remove: string[] } {
  const old = new Map(before.map((l) => [l.stageId, l.labelId]));
  const next = new Set(after.map((l) => l.stageId));
  return { set: after.filter((l) => old.get(l.stageId) !== l.labelId), remove: before.filter((l) => !next.has(l.stageId)).map((l) => l.stageId) };
}
