/**
 * One customer = one customer card = one chat, whichever WhatsApp id a message arrives under.
 *
 * WhatsApp gives some customers two ids: their phone number (905…@s.whatsapp.net) and a hidden id (1…@lid). The same
 * conversation can then arrive in two halves: our agent writes from the phone to the number, the customer's replies come
 * under the hidden id. Before, each half opened its own customer card and its own chat, so each chat showed only one side.
 *
 * Here:
 *  - the customer is found by ANY id the message carries (the number, the hidden id, or the number WhatsApp gives next to it);
 *  - every id we learn is saved on that one customer;
 *  - when we learn that two existing customer cards are the same person, they are joined (their tickets merged);
 *  - the message goes into the chat that customer already has on this WhatsApp account, instead of opening a second one.
 *
 * Nothing is joined on a guess: only when WhatsApp itself sends both ids together. The database is passed in (tested with a fake).
 */
import { cleanPhoneDigits, looksLikeHiddenId, phoneTail, uniqueContact } from "../../crm/phone-match";

type Db = any;

export type MessageIds = {
  /** The real phone number (digits), when known. */
  phone: string | null;
  /** The hidden WhatsApp id (digits), when known. */
  lid: string | null;
  /** The id this message came under (digits): what the chat is keyed by when it is new. */
  own: string;
};

const digitsOf = (v: string | null | undefined): string => cleanPhoneDigits(String(v ?? "").split("@")[0] ?? "");

/** The ids a message carries. */
export function identityOf(msg: { peer: string; identifier: string; altIdentifier?: string | undefined; lidPeer?: string | undefined }): MessageIds {
  const own = digitsOf(msg.identifier || msg.peer);
  if (/@lid$/i.test(msg.peer)) {
    const alt = digitsOf(msg.altIdentifier);
    return { lid: own || null, phone: alt && alt !== own && !looksLikeHiddenId(alt) ? alt : null, own };
  }
  const lid = digitsOf(msg.lidPeer);
  return { phone: own || null, lid: lid && lid !== own ? lid : null, own };
}

/** Every way a chat with these digits can be keyed. */
export const peerForms = (d: string): string[] => [`${d}@s.whatsapp.net`, `${d}@lid`, d, `${d}@c.us`];

async function holdersOf(db: Db, org: string, identifier: string): Promise<string[]> {
  const { data } = await db
    .from("crm_contact_points")
    .select("contact_id")
    .eq("organization_id", org)
    .eq("channel_type", "whatsapp")
    .eq("identifier", identifier)
    .limit(5);
  return [...new Set(((data ?? []) as any[]).map((r) => r.contact_id as string))];
}

async function byTail(db: Db, org: string, phone: string): Promise<string | null> {
  const tail = phoneTail(phone);
  if (!tail) return null;
  const { data } = await db
    .from("crm_contact_points")
    .select("contact_id,identifier")
    .eq("organization_id", org)
    .eq("channel_type", "whatsapp")
    .like("identifier", `%${tail}`)
    .limit(6);
  return uniqueContact(data ?? []);
}

/**
 * The customer behind these ids, and any OTHER customer cards that hold one of them (the same person saved twice).
 * The number wins over the hidden id: it is what the team typed or wrote to.
 */
export async function findCustomer(db: Db, org: string, ids: MessageIds): Promise<{ contactId: string | null; duplicates: string[] }> {
  const byPhone = ids.phone ? await holdersOf(db, org, ids.phone) : [];
  const byLid = ids.lid ? await holdersOf(db, org, ids.lid) : [];
  let contactId: string | null = byPhone[0] ?? byLid[0] ?? null;
  if (!contactId && ids.phone) contactId = await byTail(db, org, ids.phone);
  const duplicates = [...new Set([...byPhone, ...byLid])].filter((id) => id !== contactId);
  return { contactId, duplicates };
}

/**
 * Saves the ids we just learned on the customer. A real number becomes the main one when the customer only had a hidden id.
 * An id that already belongs to another customer is left alone (that case is joined by `joinCustomers`).
 */
export async function rememberIds(db: Db, org: string, contactId: string, ids: MessageIds): Promise<boolean> {
  let added = false;
  const { data: points } = await db
    .from("crm_contact_points")
    .select("identifier,is_primary")
    .eq("organization_id", org)
    .eq("contact_id", contactId)
    .eq("channel_type", "whatsapp");
  const mine = ((points ?? []) as any[]).map((p) => String(p.identifier));
  const primaryIsHidden = ((points ?? []) as any[]).some((p) => p.is_primary && looksLikeHiddenId(String(p.identifier)));
  const hasRealNumber = mine.some((p) => !looksLikeHiddenId(p));

  for (const [identifier, kind] of [[ids.phone, "phone"], [ids.lid, "lid"]] as const) {
    if (!identifier || mine.includes(identifier)) continue;
    if ((await holdersOf(db, org, identifier)).length) continue;
    const makePrimary = mine.length === 0 || (kind === "phone" && (primaryIsHidden || !hasRealNumber));
    if (makePrimary && mine.length) {
      await db.from("crm_contact_points").update({ is_primary: false }).eq("organization_id", org).eq("contact_id", contactId).eq("channel_type", "whatsapp");
    }
    await db.from("crm_contact_points").insert({ organization_id: org, contact_id: contactId, channel_type: "whatsapp", identifier, is_primary: makePrimary, verified: true });
    mine.push(identifier);
    added = true;
  }
  return added;
}

/** The order of a ticket's stage (further along = higher); -1 when unknown. */
async function stageOrders(db: Db, stageIds: string[]): Promise<Map<string, number>> {
  const ids = stageIds.filter(Boolean);
  if (!ids.length) return new Map();
  const { data } = await db.from("crm_pipeline_stages").select("id, ord").in("id", ids);
  return new Map(((data ?? []) as any[]).map((s) => [s.id as string, Number(s.ord ?? -1)]));
}

/** Which of two open tickets stays: the one further along the pipeline, else the older one (the conversation started there). */
export function pickKeeper<T extends { id: string; stage_ord: number; opened_at: string | null }>(a: T, b: T): [keep: T, drop: T] {
  if (a.stage_ord !== b.stage_ord) return a.stage_ord > b.stage_ord ? [a, b] : [b, a];
  const ta = a.opened_at ? Date.parse(a.opened_at) : Infinity;
  const tb = b.opened_at ? Date.parse(b.opened_at) : Infinity;
  return ta <= tb ? [a, b] : [b, a];
}

/**
 * Two customer cards turned out to be one person (WhatsApp sent both ids together). Their tickets are merged with the same
 * database routine the «merge tickets» button uses (chats, numbers, notes, tasks, files all move; the other ticket is archived).
 * Returns the customer that remains. Never throws: a failure only leaves the cards as they were, and is logged.
 */
/** The name fields of a customer card, read before the card is folded into another one. */
async function nameSnapshot(db: Db, org: string, contactId: string | null | undefined) {
  if (!contactId) return null;
  const { data } = await db.from("crm_contacts").select("display_name, full_name, avatar_url").eq("organization_id", org).eq("id", contactId).maybeSingle();
  return (data ?? null) as { display_name: string | null; full_name: string | null; avatar_url: string | null } | null;
}

/** The card that stays takes the name (and picture) of the card that went, wherever its own are empty: the customer never loses their name in a join. */
async function inheritNames(db: Db, org: string, keepId: string, snap: Awaited<ReturnType<typeof nameSnapshot>>) {
  if (!snap) return;
  for (const col of ["display_name", "full_name", "avatar_url"] as const) {
    if (!snap[col]) continue;
    await db.from("crm_contacts").update({ [col]: snap[col] }).eq("organization_id", org).eq("id", keepId).is(col, null);
  }
}

export async function joinCustomers(db: Db, org: string, a: string, b: string): Promise<string> {
  if (a === b) return a;
  try {
    const { data: opps } = await db
      .from("opp_opportunities")
      .select("id, contact_id, stage_id, opened_at")
      .eq("organization_id", org)
      .in("contact_id", [a, b])
      .is("deleted_at", null)
      .is("outcome", null);
    const latest = new Map<string, any>();
    for (const o of (opps ?? []) as any[]) {
      const cur = latest.get(o.contact_id);
      if (!cur || Date.parse(o.opened_at ?? 0) > Date.parse(cur.opened_at ?? 0)) latest.set(o.contact_id, o);
    }
    const oa = latest.get(a);
    const ob = latest.get(b);

    if (oa && ob) {
      const orders = await stageOrders(db, [oa.stage_id, ob.stage_id]);
      const [keep, drop] = pickKeeper(
        { ...oa, stage_ord: orders.get(oa.stage_id) ?? -1 },
        { ...ob, stage_ord: orders.get(ob.stage_id) ?? -1 },
      );
      if (typeof db.rpc !== "function") return a;
      const dropName = await nameSnapshot(db, org, drop.contact_id);
      const { error } = await db.rpc("crm_merge_tickets", { p_org: org, p_keep: keep.id, p_drop: drop.id, p_actor: null });
      if (error) {
        console.warn("[identity] could not merge the two tickets of the same customer (run the SQL file 20261214120000_crm_merge_tickets.sql)", error.message);
        return a;
      }
      console.log(`[identity] same customer under two WhatsApp ids: ticket ${drop.id} merged into ${keep.id}`);
      await inheritNames(db, org, keep.contact_id as string, dropName);
      return keep.contact_id as string;
    }

    // At most one of them has an open ticket: that card stays, the other card's numbers move to it.
    const [keepId, dropId] = ob && !oa ? [b, a] : [a, b];
    const dropName = await nameSnapshot(db, org, dropId);
    const { data: dropPoints } = await db
      .from("crm_contact_points")
      .select("identifier, channel_type")
      .eq("organization_id", org)
      .eq("contact_id", dropId);
    for (const p of (dropPoints ?? []) as any[]) {
      const { data: has } = await db
        .from("crm_contact_points")
        .select("contact_id")
        .eq("organization_id", org)
        .eq("contact_id", keepId)
        .eq("channel_type", p.channel_type)
        .eq("identifier", p.identifier)
        .limit(1);
      if ((has ?? []).length) {
        await db.from("crm_contact_points").delete().eq("organization_id", org).eq("contact_id", dropId).eq("channel_type", p.channel_type).eq("identifier", p.identifier);
      } else {
        await db.from("crm_contact_points").update({ contact_id: keepId, is_primary: false }).eq("organization_id", org).eq("contact_id", dropId).eq("channel_type", p.channel_type).eq("identifier", p.identifier);
      }
    }
    // Closed tickets of the other card follow the customer too.
    await db.from("opp_opportunities").update({ contact_id: keepId }).eq("organization_id", org).eq("contact_id", dropId);
    const { error: delError } = await db.from("crm_contacts").delete().eq("organization_id", org).eq("id", dropId);
    if (delError) console.warn("[identity] the emptied customer card was kept", delError.message);
    await inheritNames(db, org, keepId, dropName);
    console.log(`[identity] same customer under two WhatsApp ids: card ${dropId} joined into ${keepId}`);
    return keepId;
  } catch (e) {
    console.warn("[identity] joining two cards of the same customer failed", e instanceof Error ? e.message : e);
    return a;
  }
}

/**
 * The chat this message belongs in on this WhatsApp account: the chat under its own id when there is one, otherwise the chat
 * this customer already has under their other id. Null = no chat yet (a new one is opened under the message's own id).
 */
export async function findChat(db: Db, org: string, accountId: string, ownPeer: string, contactId: string | null): Promise<{ id: string; unread_count: number | null; peer_identifier: string } | null> {
  const { data: own } = await db
    .from("msg_sessions")
    .select("id, unread_count, peer_identifier")
    .eq("organization_id", org)
    .eq("channel_account_id", accountId)
    .eq("peer_identifier", ownPeer)
    .limit(1);
  if ((own ?? []).length) return (own as any[])[0];
  if (!contactId) return null;
  const { data: points } = await db
    .from("crm_contact_points")
    .select("identifier")
    .eq("organization_id", org)
    .eq("contact_id", contactId)
    .eq("channel_type", "whatsapp");
  const forms = [...new Set(((points ?? []) as any[]).flatMap((p) => peerForms(digitsOf(p.identifier))).filter((f) => f !== ownPeer))];
  if (!forms.length) return null;
  const { data: others } = await db
    .from("msg_sessions")
    .select("id, unread_count, peer_identifier, last_message_at")
    .eq("organization_id", org)
    .eq("channel_account_id", accountId)
    .in("peer_identifier", forms);
  const list = ((others ?? []) as any[]).sort((x, y) => Date.parse(y.last_message_at ?? 0) - Date.parse(x.last_message_at ?? 0));
  return list[0] ?? null;
}

/** The real number WhatsApp put next to a hidden id (or the hidden id next to a number) in a stored message, if any. */
export function idsFromHistoryRecord(record: any): { phone: string | null; lid: string | null } {
  const key = record?.key ?? {};
  const fields = [key.remoteJid, key.remoteJidAlt, key.senderPn, key.senderLid, key.participantAlt, record?.remoteJidAlt, record?.senderPn, record?.senderLid];
  const phoneJid = fields.find((v) => typeof v === "string" && v.endsWith("@s.whatsapp.net"));
  const lidJid = fields.find((v) => typeof v === "string" && v.endsWith("@lid"));
  const phone = phoneJid ? digitsOf(phoneJid) : "";
  const lid = lidJid ? digitsOf(lidJid) : "";
  return { phone: phone && !looksLikeHiddenId(phone) ? phone : null, lid: lid || null };
}

/**
 * One customer with two chats on the same WhatsApp account (one per id): the messages of the newer chat move into the older
 * one, so the conversation reads as one, in order. Returns the chat that remains (null when there was nothing to join).
 */
export async function joinChats(db: Db, org: string, accountId: string, contactId: string): Promise<string | null> {
  const { data: points } = await db
    .from("crm_contact_points")
    .select("identifier")
    .eq("organization_id", org)
    .eq("contact_id", contactId)
    .eq("channel_type", "whatsapp");
  const forms = [...new Set(((points ?? []) as any[]).flatMap((p) => peerForms(digitsOf(p.identifier))))];
  if (forms.length < 2) return null;
  const { data: rows } = await db
    .from("msg_sessions")
    .select("id, created_at, last_message_at, last_message_preview, unread_count, push_name")
    .eq("organization_id", org)
    .eq("channel_account_id", accountId)
    .in("peer_identifier", forms);
  const chats = ((rows ?? []) as any[]).sort((a, b) => Date.parse(a.created_at ?? 0) - Date.parse(b.created_at ?? 0));
  if (chats.length < 2) return null;
  const keep = chats[0];
  let unread = Number(keep.unread_count ?? 0);
  let last = keep;
  let pushName: string | null = keep.push_name ?? null;
  for (const drop of chats.slice(1)) {
    const { error: moveError } = await db.from("msg_messages").update({ session_id: keep.id }).eq("organization_id", org).eq("session_id", drop.id);
    if (moveError) {
      console.warn("[identity] could not move a chat's messages", moveError.message);
      continue;
    }
    unread += Number(drop.unread_count ?? 0);
    pushName = pushName ?? drop.push_name ?? null;
    if (Date.parse(drop.last_message_at ?? 0) > Date.parse(last.last_message_at ?? 0)) last = drop;
    // The emptied chat's ticket link now points at the chat that remains (unless it is linked there already).
    const { data: links } = await db.from("crm_opportunity_sessions").select("opportunity_id").eq("organization_id", org).eq("session_ref", drop.id);
    for (const l of (links ?? []) as any[]) {
      const { data: has } = await db.from("crm_opportunity_sessions").select("opportunity_id").eq("organization_id", org).eq("session_ref", keep.id).eq("opportunity_id", l.opportunity_id).limit(1);
      if ((has ?? []).length) await db.from("crm_opportunity_sessions").delete().eq("organization_id", org).eq("session_ref", drop.id).eq("opportunity_id", l.opportunity_id);
      else await db.from("crm_opportunity_sessions").update({ session_ref: keep.id }).eq("organization_id", org).eq("session_ref", drop.id).eq("opportunity_id", l.opportunity_id);
    }
    // The stage labels we put on the phone for it stay known (the database joins them when both chats have some).
    await db.from("wa_stage_label_chats").update({ session_id: keep.id }).eq("session_id", drop.id);
    const { error: delError } = await db.from("msg_sessions").delete().eq("organization_id", org).eq("id", drop.id);
    if (delError) {
      // Something else still points at it: keep it, but empty, so it does not show as a second chat with old text.
      await db.from("msg_sessions").update({ last_message_preview: null, unread_count: 0 }).eq("id", drop.id);
    }
    console.log(`[identity] chat ${drop.id} joined into ${keep.id} (same customer, two WhatsApp ids)`);
  }
  await db.from("msg_sessions").update({ unread_count: unread, last_message_at: last.last_message_at, last_message_preview: last.last_message_preview, ...(pushName && !keep.push_name ? { push_name: pushName } : {}) }).eq("id", keep.id);
  // A card with no name takes the customer's WhatsApp name from their chat.
  if (pushName) {
    await db.from("crm_contacts").update({ display_name: pushName }).eq("organization_id", org).eq("id", contactId).is("display_name", null);
    await db.from("crm_contacts").update({ full_name: pushName }).eq("organization_id", org).eq("id", contactId).is("full_name", null);
  }
  return keep.id as string;
}
