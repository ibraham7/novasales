import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { resolveAudience, waitsForOlder } from "./audience.server";
import { checked } from "./access.server";
import { INTERRUPTED } from "./exclude-core";
import { catchUpStatus } from "./recipient-status.server";
import { ensureActionsRegistered, getAction } from "@/modules/workflow/actions/registry.server";
import { campaignPacing, retryDelayMinutes } from "./pacing";
import { senderIds } from "./senders-core";
import { assignSenders, claimInTurns, failDeletedNumbers, restNumber, splitSenders, waitingNote } from "./senders.server";
import { dayStart, daysSince, decideNext, parseSchedule } from "./send-schedule";
const db = supabaseAdmin as any;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
export async function tickCampaigns(organizationId?: string): Promise<{ processed: number }> {
  const now = new Date().toISOString();
  let due = db
    .from("cmp_campaigns")
    .update({ status: "running", started_at: now })
    .eq("status", "scheduled")
    .lte("scheduled_at", now);
  if (organizationId) due = due.eq("organization_id", organizationId);
  await checked(due);
  let query = db
    .from("cmp_campaigns")
    .select("*")
    .eq("status", "running")
    .order("created_at")
    .limit(100);
  if (organizationId) query = query.eq("organization_id", organizationId);
  const campaigns = await checked<any[]>(query);
  await ensureActionsRegistered();
  const handler = getAction("messaging.send");
  if (!handler) throw new Error("محرك إرسال الحملات غير جاهز");
  let processed = 0;
  for (const c of campaigns) {
    const token = crypto.randomUUID(),
      org = c.organization_id;
    const claimed = await checked(
      db.rpc("cmp_claim_campaign", { p_id: c.id, p_org: org, p_token: token }),
    );
    if (!claimed) continue;
    try {
      // Unknown sends after a crashed worker are never automatically retried.
      await checked(
        db
          .from("cmp_recipients")
          .update({
            status: "failed",
            failed_at: now,
            error: INTERRUPTED,
          })
          .eq("campaign_id", c.id)
          .eq("organization_id", org)
          .eq("status", "sending")
          .lt("claimed_at", new Date(Date.now() - 600000).toISOString()),
      );
      // Several numbers: every customer is written to by one of them, decided once, when the campaign starts.
      const numbers = senderIds(c);
      const several = numbers.length > 1;
      if (!c.audience_ready) {
        if (await waitsForOlder(org, c)) continue;
        const audience = await resolveAudience(org, c.audience_filter ?? {});
        const senders = several ? await assignSenders(org, audience.map((r) => r.contact_id), numbers) : null;
        if (senders && audience.some((r) => !senders.has(r.contact_id))) throw new Error("أرقام هذه الحملة لم تعد موجودة");
        for (let i = 0; i < audience.length; i += 200)
          await checked(
            db.from("cmp_recipients").upsert(
              audience.slice(i, i + 200).map((r) => ({
                organization_id: org,
                campaign_id: c.id,
                contact_id: r.contact_id,
                phone: r.phone,
                variables: { name: r.display_name, ...(senders ? { account_id: senders.get(r.contact_id)!.accountId } : {}) },
                status: "queued",
              })),
              { onConflict: "campaign_id,phone", ignoreDuplicates: true },
            ),
          );
        await checked(
          db
            .from("cmp_campaigns")
            .update({ audience_ready: true })
            .eq("id", c.id)
            .eq("organization_id", org),
        );
      }
      const { pickBestAccountForOutreach } = await import("@/modules/risk/risk.server");
      const split = several ? await splitSenders(org, numbers) : null;
      if (split?.gone.length) await failDeletedNumbers(org, c.id, split.gone);
      const account = several ? null : await pickBestAccountForOutreach(org, [c.channel_account_id]);
      if (!several && !account) continue;
      // A slow schedule (a daily limit inside a window of hours): one message at a time, with a random gap
      // that spreads the day's messages over the window; outside the window or past the limit the campaign
      // simply waits for the next opening. Without a schedule: spread over the minute as before.
      const schedule = parseSchedule(c.send_schedule);
      let paced: { gapMs: number } | null = null;
      if (schedule) {
        const nowAt = new Date();
        const today = await checked<any[]>(
          db
            .from("cmp_recipients")
            .select("id")
            .eq("campaign_id", c.id)
            .eq("organization_id", org)
            .in("status", ["sent", "delivered", "read"])
            .gte("sent_at", dayStart(nowAt, schedule.timezone).toISOString())
            .limit(1001),
        );
        const decision = decideNext(schedule, nowAt, today.length, daysSince(new Date(c.started_at ?? c.created_at ?? nowAt), nowAt, schedule.timezone));
        if (decision.action === "wait") {
          await checked(db.from("cmp_campaigns").update({ next_batch_at: decision.until.toISOString() }).eq("id", c.id).eq("organization_id", org));
          continue;
        }
        paced = { gapMs: decision.gapMs };
      }
      // Messages are spread over the minute with a random gap, never sent in one burst.
      const pacing = paced ? { batch: 1, budgetMs: 50000, gapMs: () => 0 } : campaignPacing(c.throttle_per_minute);
      let batch = split
        ? await claimInTurns(org, c.id, split.ready, pacing.batch)
        : await checked<any[]>(
            db.rpc("cmp_claim_recipients", {
              p_id: c.id,
              p_org: org,
              p_token: token,
              p_limit: pacing.batch,
            }),
          );
      // Numbers on the organization's «do not send» list are skipped, in every kind of campaign.
      const { blockedPhones } = await import("@/modules/marketing/outbound-core");
      let blocked = new Set<string>();
      try {
        blocked = await blockedPhones(db, org, batch.map((r) => r.phone));
      } catch (e) {
        // Outbound campaigns must never send without this check; the regular campaigns keep working
        // even before the marketing tables exist.
        if (c.kind === "outbound") throw e;
        console.warn("[campaigns] do-not-send check skipped", e instanceof Error ? e.message : e);
      }
      if (blocked.size) {
        await checked(
          db
            .from("cmp_recipients")
            .update({ status: "skipped", error: "ضمن قائمة لا ترسل" })
            .in("id", batch.filter((r) => blocked.has(r.phone)).map((r) => r.id))
            .eq("organization_id", org)
            .eq("status", "sending"),
        );
        batch = batch.filter((r) => !blocked.has(r.phone));
      }
      const started = Date.now();
      const requeue = (ids: string[]) =>
        ids.length
          ? checked(
              db
                .from("cmp_recipients")
                .update({ status: "queued", claimed_at: null })
                .in("id", ids)
                .eq("organization_id", org)
                .eq("status", "sending"),
            )
          : Promise.resolve();
      let waiting: { reason: string; minutes: number } | null = null;
      let sentHere = 0;
      const rested = new Set<string>();
      for (const [index, r] of batch.entries()) {
        const { account_id: ownNumber, ...variables } = (r.variables ?? {}) as Record<string, unknown>;
        const from = several ? String(ownNumber ?? "") : account!;
        // This number reached a limit a moment ago: its customers wait for it, the other numbers go on.
        if (rested.has(from)) {
          await requeue([r.id]);
          continue;
        }
        if (index > 0) {
          if (Date.now() - started > pacing.budgetMs) {
            await requeue(batch.slice(index).map((x) => x.id));
            break;
          }
          await sleep(pacing.gapMs());
        }
        const current = await checked<any>(
          db
            .from("cmp_campaigns")
            .select("status,lease_token,lease_until")
            .eq("id", c.id)
            .eq("organization_id", org)
            .single(),
        );
        if (
          current.status !== "running" ||
          current.lease_token !== token ||
          Date.parse(current.lease_until) <= Date.now()
        ) {
          await checked(
            db
              .from("cmp_recipients")
              .update({ status: "queued", claimed_at: null })
              .eq("id", r.id)
              .eq("organization_id", org)
              .eq("status", "sending"),
          );
          continue;
        }
        let result;
        try {
          result = await handler(
            {
              channel: "whatsapp",
              channel_account_id: from,
              risk_source: "campaign",
              phone: r.phone,
              contact_id: r.contact_id,
              template_id: c.template_id,
              template_version: c.template_version,
              variables,
            },
            {
              organizationId: org,
              runId: c.id,
              workflowId: c.id,
              triggerPayload: {},
              runContext: {},
            },
          );
        } catch {
          result = { ok: false, error: "تعذر الإرسال؛ تحقق من اتصال واتساب" };
        }
        // A protection limit of the number (per hour, per day, new chats, new number): the message
        // waits for a later run instead of failing, together with the rest of this batch.
        const delay = result.ok ? null : retryDelayMinutes(result.error);
        if (delay !== null && several) {
          await requeue([r.id]);
          restNumber(from, delay);
          rested.add(from);
          continue;
        }
        if (delay !== null) {
          await requeue(batch.slice(index).map((x) => x.id));
          waiting = { reason: String(result.error), minutes: delay };
          break;
        }
        await checked(
          db
            .from("cmp_recipients")
            .update(
              result.ok
                ? {
                    status: "sent",
                    sent_at: new Date().toISOString(),
                    external_message_id: result.output?.external_id ?? null,
                  }
                : {
                    status: "failed",
                    failed_at: new Date().toISOString(),
                    error: result.error ?? "تعذر الإرسال",
                  },
            )
            .eq("id", r.id)
            .eq("organization_id", org)
            .eq("status", "sending"),
        );
        if (result.ok) {
          await catchUpStatus(org, r.id, result.output?.external_id as string | null);
          processed++;
          sentHere++;
          // An outbound business that was approved is now «contacted».
          if (r.ob_prospect_id) {
            try {
              await db
                .from("ob_prospects")
                .update({ status: "contacted", updated_at: new Date().toISOString() })
                .eq("id", r.ob_prospect_id)
                .eq("organization_id", org)
                .eq("status", "approved");
            } catch {
              /* the message was sent; the status can be fixed later */
            }
          }
        }
      }
      if (waiting) {
        const circuit = waiting.reason === "circuit_breaker";
        await checked(
          db
            .from("cmp_campaigns")
            .update({
              ...(circuit ? { status: "paused" } : {}),
              next_batch_at: new Date(Date.now() + waiting.minutes * 60000).toISOString(),
              error: circuit
                ? "أوقف النظام الإرسال من هذا الرقم مؤقتًا لحمايته من الحظر؛ استأنف الحملة لاحقًا"
                : `الحملة بانتظار حدود حماية الرقم (${waiting.reason})؛ ستكمل تلقائيًا بعد ${waiting.minutes} دقيقة`,
            })
            .eq("id", c.id)
            .eq("organization_id", org),
        );
        continue;
      }
      if (paced && sentHere)
        await checked(db.from("cmp_campaigns").update({ next_batch_at: new Date(Date.now() + paced.gapMs).toISOString() }).eq("id", c.id).eq("organization_id", org));
      if (split) {
        const note = await waitingNote(org, c.id, rested.size ? (await splitSenders(org, numbers)).waiting : split.waiting);
        if (note !== (c.error ?? null)) await checked(db.from("cmp_campaigns").update({ error: note }).eq("id", c.id).eq("organization_id", org));
      } else if (sentHere && c.error)
        await checked(db.from("cmp_campaigns").update({ error: null }).eq("id", c.id).eq("organization_id", org));
      const pending = await checked<any[]>(
        db
          .from("cmp_recipients")
          .select("id")
          .eq("campaign_id", c.id)
          .eq("organization_id", org)
          .in("status", ["queued", "sending"])
          .limit(1),
      );
      if (!pending.length)
        await checked(
          db
            .from("cmp_campaigns")
            .update({ status: "completed", finished_at: new Date().toISOString() })
            .eq("id", c.id)
            .eq("organization_id", org)
            .eq("status", "running"),
        );
    } catch (e) {
      await checked(
        db
          .from("cmp_campaigns")
          .update({ status: "failed", error: e instanceof Error ? e.message : "تعذر تشغيل الحملة" })
          .eq("id", c.id)
          .eq("organization_id", org)
          .eq("status", "running"),
      );
    } finally {
      await checked(
        db
          .from("cmp_campaigns")
          .update({ lease_token: null, lease_until: null })
          .eq("id", c.id)
          .eq("organization_id", org)
          .eq("lease_token", token),
      );
    }
  }
  return { processed };
}
