/**
 * Messages written while a number was unlinked. When it comes back through a NEW session, WhatsApp hands the recent history to
 * the engine quietly: it never reaches us as live messages. This reads that stretch from the engine and saves what is missing,
 * under the time each message was written. Nothing is sent to anyone, and no automation runs on these messages.
 *
 * The database is passed in (tested with a fake).
 */
import type { NormalizedMessage } from "./provider";

type Db = any;

export type CatchUp = { from: string; to: string; due: string; rounds: number; failures?: number };

/** WhatsApp hands the history over in pieces during the first minutes, so it is read twice. */
export const ROUNDS = 2;
const NEXT_ROUND_MS = 15 * 60_000;
const MAX_FAILURES = 10;
/** A message this new may still be on its way in through the live path: it waits for the next round, so it is not saved twice. */
const SETTLE_MS = 3 * 60_000;

export function readCatchUp(meta: any, now: Date = new Date()): CatchUp | null {
  const c = meta?.catch_up;
  if (!c || typeof c.from !== "string" || typeof c.to !== "string") return null;
  if (typeof c.due === "string" && Date.parse(c.due) > now.getTime()) return null;
  return { from: c.from, to: c.to, due: String(c.due ?? ""), rounds: Number(c.rounds ?? 0), failures: Number(c.failures ?? 0) };
}

/** The messages we do not have yet, oldest first, and whether each one still waits for an answer (nobody replied after it). */
export async function missingMessages(db: Db, orgId: string, messages: NormalizedMessage[], now: Date = new Date()): Promise<{ message: NormalizedMessage; waiting: boolean }[]> {
  const withId = messages.filter((m) => m.externalId && Date.parse(m.occurredAt) <= now.getTime() - SETTLE_MS);
  const known = new Set<string>();
  const ids = [...new Set(withId.map((m) => m.externalId!))];
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await db.from("msg_messages").select("external_id").eq("organization_id", orgId).in("external_id", ids.slice(i, i + 100));
    if (error) throw new Error(error.message);
    for (const r of data ?? []) known.add(r.external_id);
  }
  const ordered = [...withId].sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt));
  const answeredAt = new Map<string, number>();
  for (const m of ordered) if (m.fromMe) answeredAt.set(m.peer, Date.parse(m.occurredAt));
  const out: { message: NormalizedMessage; waiting: boolean }[] = [];
  for (const m of ordered) {
    if (known.has(m.externalId!)) continue;
    known.add(m.externalId!);
    out.push({ message: m, waiting: !m.fromMe && !((answeredAt.get(m.peer) ?? 0) >= Date.parse(m.occurredAt)) });
  }
  return out;
}

/** What to write back after a round: `null` = finished. */
export function afterRound(c: CatchUp, result: { failed: boolean; more: boolean }, now: Date = new Date()): CatchUp | null {
  if (result.failed) {
    const failures = (c.failures ?? 0) + 1;
    return failures >= MAX_FAILURES ? null : { ...c, failures, due: new Date(now.getTime() + 5 * 60_000).toISOString() };
  }
  if (result.more) return { ...c, due: now.toISOString() };
  const rounds = c.rounds + 1;
  return rounds >= ROUNDS ? null : { ...c, rounds, due: new Date(Math.max(now.getTime() + NEXT_ROUND_MS, Date.parse(c.to) + SETTLE_MS)).toISOString() };
}
