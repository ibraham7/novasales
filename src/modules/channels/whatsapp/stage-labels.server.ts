/** The stage labels on the server: each minute, the chats whose ticket moved get the right label on the phone. */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { resolveAccountProvider } from "./registry.server";
import { CHATS_PER_MINUTE, PAUSE_MS, isOwnLabel, openOrgs, stageLabelsOpen, syncNumber, type ChatResult, type DueChat, type LabelEngine } from "./stage-labels";

const db = supabaseAdmin as any;

export const stageLabelsAllowed = (organizationId: string) => stageLabelsOpen(process.env.WA_STAGE_LABEL_ORGS, organizationId);

async function save(row: ChatResult) {
  const { error } = await db.from("wa_stage_label_chats").upsert(row, { onConflict: "session_id" });
  if (error) throw new Error(error.message);
  if (row.last_error) console.warn(`[stage-labels] ${row.session_id} try ${row.attempts}: ${row.last_error}`);
}

async function syncAccount(accountId: string, chats: DueChat[]) {
  const { provider, externalRef } = await resolveAccountProvider(accountId);
  const { setChatLabel, findHiddenChatId } = provider;
  if (!setChatLabel || !findHiddenChatId) return { done: 0, failed: 0 };
  const engine: LabelEngine = {
    hiddenId: (peer) => findHiddenChatId(externalRef, peer),
    set: (jid, labelId, on) => setChatLabel(externalRef, jid, labelId, on),
    pause: () => new Promise((resolve) => setTimeout(resolve, PAUSE_MS)),
  };
  return syncNumber(chats, engine, save);
}

let running = false;
export async function tickStageLabels(): Promise<{ done: number; failed: number }> {
  const total = { done: 0, failed: 0 };
  const orgs = openOrgs(process.env.WA_STAGE_LABEL_ORGS);
  if (running || orgs?.length === 0) return total;
  running = true;
  try {
    const { data, error } = await db.rpc("wa_stage_labels_due", { p_orgs: orgs, p_per_number: CHATS_PER_MINUTE });
    if (error) throw new Error(error.message);
    const byNumber = new Map<string, DueChat[]>();
    for (const chat of (data ?? []) as DueChat[]) byNumber.set(chat.channel_account_id, [...(byNumber.get(chat.channel_account_id) ?? []), chat]);
    const results = await Promise.allSettled([...byNumber].map(([accountId, chats]) => syncAccount(accountId, chats)));
    for (const r of results) {
      if (r.status === "fulfilled") { total.done += r.value.done; total.failed += r.value.failed; }
      else console.error("[stage-labels] a number failed", r.reason instanceof Error ? r.reason.message : r.reason);
    }
    return total;
  } finally {
    running = false;
  }
}

/** A label was made, renamed or deleted on the phone. */
export async function rememberLabel(account: { accountId: string; orgId: string }, label: { id: string; name: string; deleted: boolean }) {
  if (!stageLabelsAllowed(account.orgId) || !isOwnLabel(label.id)) return;
  const name = label.name.trim().slice(0, 100);
  if (label.deleted) {
    for (const table of ["wa_stage_label_map", "wa_labels"]) {
      const { error } = await db.from(table).delete().eq("channel_account_id", account.accountId).eq("label_id", label.id);
      if (error) throw new Error(error.message);
    }
  } else if (name) {
    const { error } = await db.from("wa_labels").upsert(
      { channel_account_id: account.accountId, organization_id: account.orgId, label_id: label.id, name, updated_at: new Date().toISOString() },
      { onConflict: "channel_account_id,label_id" },
    );
    if (error) throw new Error(error.message);
  }
}
