// Runs the migration on a throwaway in-memory database built from the real table structure.
//   LEAD_DB_MODULE = path of @electric-sql/pglite/dist/index.js,  LEAD_DB_SCHEMA = `pg_dump --schema-only --schema=public` file
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
const { PGlite } = await import(process.env.LEAD_DB_MODULE);
const { btree_gist } = await import(new URL("contrib/btree_gist.js", process.env.LEAD_DB_MODULE).href);
const db = new PGlite({ extensions: { btree_gist } });
await db.exec(`create extension btree_gist; create role anon; create role authenticated; create role service_role;
create schema auth; create table auth.users(id uuid primary key); create function auth.uid() returns uuid language sql as 'select null::uuid';
create function auth.role() returns text language sql as 'select null::text'; create function auth.jwt() returns jsonb language sql as 'select null::jsonb';
create schema storage; create table storage.objects(id uuid, bucket_id text, name text, metadata jsonb);
create schema extensions; create schema realtime; create function realtime.send(jsonb, text, text, boolean) returns void language sql as 'select';`);
const schema = (await readFile(process.env.LEAD_DB_SCHEMA, "utf8")).replace(/^\\.*$/gm, "").replace("CREATE SCHEMA public;", "");
await db.exec(schema);
await db.exec("set search_path = public");
const one = async (sql, p = []) => (await db.query(sql, p)).rows[0];
const all = async (sql, p = []) => (await db.query(sql, p)).rows;
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const org = id(1), other = id(2), userA = id(3), userB = id(4), dept = id(5), chan = id(6);
const PHONE = "900000000001";

await db.exec(`insert into auth.users values ('${userA}'), ('${userB}');
insert into organizations(id, name, slug) values ('${org}', 'a', 'a'), ('${other}', 'b', 'b');
insert into org_departments(id, organization_id, name) values ('${dept}', '${org}', 'd');
insert into msg_channels(id, organization_id, name, channel_type, provider) values ('${chan}', '${org}', 'w', 'whatsapp', 'evolution');`);

const account = (n, o = {}) => db.query(
  `insert into msg_channel_accounts(id, organization_id, channel_id, display_name, external_ref, identifier, status, owner_user_id, last_inbound_at, last_connected_at, created_at)
   values ($1, $2, $3, $4, $5, $5, $6, $7, $8, $9, $10)`,
  [id(n), o.org ?? org, chan, o.name ?? `n${n}`, `ref-${n}`, o.status ?? "disconnected", o.owner ?? userA, o.inbound ?? null, o.connected ?? null, o.created ?? "2027-01-01T00:00:00Z"]);
const plugin = (n, phone) => db.query("insert into plugin_whatsapp_evolution_instances(organization_id, channel_account_id, instance_name, phone_number) values ($1, $2, $3, $4)", [org, id(n), `ref-${n}`, phone]);
const chat = (n, acc, peer, at, unread = 0) => db.query(
  "insert into msg_sessions(id, organization_id, channel_account_id, external_thread_id, peer_identifier, last_message_at, last_message_preview, unread_count) values ($1, $2, $3, $4, $4, $5, $6, $7)",
  [id(n), org, id(acc), `${peer}@s.whatsapp.net`, at, `p${n}`, unread]);
const message = (session, ext) => db.query("insert into msg_messages(organization_id, session_id, direction, external_id) values ($1, $2, 'inbound', $3)", [org, id(session), ext]);
const ticket = async (n, o = {}) => {
  await db.query("insert into crm_contacts(id, organization_id) values ($1, $2)", [id(n + 1000), org]);
  await db.query("insert into opp_opportunities(id, organization_id, contact_id, outcome) values ($1, $2, $3, $4)", [id(n), org, id(n + 1000), o.outcome ?? null]);
};
const link = (session, opp) => db.query("insert into crm_opportunity_sessions(organization_id, opportunity_id, session_ref) values ($1, $2, $3)", [org, id(opp), id(session)]);

// The old, unlinked record (10) and the new, live one (11) of the same number.
await account(10, { name: "old", inbound: "2026-12-31T15:00:00Z", connected: "2026-12-01T00:00:00Z", created: "2026-11-01T00:00:00Z" });
await account(11, { name: "new", status: "connected", owner: userB, inbound: "2027-01-01T12:00:00Z", connected: "2027-01-01T09:30:00Z" });
await plugin(10, `+${PHONE}`);
await plugin(11, PHONE);
await db.query("insert into msg_channel_account_departments(account_id, department_id, organization_id) values ($1, $2, $3)", [id(10), dept, org]);

// Run twice: it must be safe to repeat.
const sql = await readFile(new URL("../migrations/20270101120000_same_number_relink.sql", import.meta.url), "utf8");
await db.exec(sql);
await db.exec(sql);
await db.exec("set search_path = public");
assert.equal((await one("select meta->>'phone' p from msg_channel_accounts where id = $1", [id(10)])).p, PHONE, "the phone is kept on the record");

await chat(20, 10, "111", "2026-12-31T10:00:00Z", 2); // customer 1, old link
await chat(21, 11, "111", "2027-01-01T11:00:00Z", 1); // customer 1, new link
await chat(22, 10, "222", "2026-12-30T10:00:00Z"); // only old
await chat(23, 11, "333", "2027-01-01T10:00:00Z", 1); // only new
await chat(24, 10, "444", "2026-12-30T10:00:00Z"); // customer 4 by phone
await chat(25, 11, "9990001112223", "2027-01-01T10:30:00Z"); // customer 4 by hidden id
for (const [s, e] of [[20, "a1"], [20, "a2"], [21, "b1"], [22, "c1"], [23, "d1"], [24, "e1"], [25, "f1"]]) await message(s, e);
for (const t of [30, 32, 33]) await ticket(t);
await ticket(31, { outcome: "won" });
await link(20, 31); // closed ticket on the old chat
await link(21, 30); // open ticket on the new one
await link(22, 32);
await link(23, 33);
await db.query("insert into crm_contacts(id, organization_id) values ($1, $2)", [id(40), org]);
for (const ident of ["444", "9990001112223"]) await db.query("insert into crm_contact_points(organization_id, contact_id, channel_type, identifier) values ($1, $2, 'whatsapp', $3)", [org, id(40), ident]);
await db.query("insert into chat_user_state(organization_id, user_id, session_id, pinned_at, marked_unread) values ($1,$2,$3,now(),false), ($1,$2,$4,null,true), ($1,$5,$4,null,true)", [org, userA, id(20), id(21), userB]);
await db.query("insert into ai_reply_chats(session_id, organization_id, state, updated_at) values ($1,$3,'on','2026-12-01'), ($2,$3,'handover','2027-01-01')", [id(20), id(21), org]);
await db.query("insert into ai_reply_settings(organization_id, account_ids) values ($1, $2)", [org, [id(10), id(11)]]);
await db.query("insert into wa_send_quotas(organization_id, channel_account_id, bucket, bucket_key, messages, new_conversations) values ($1,$2,'day','k',5,1), ($1,$3,'day','k',7,2), ($1,$3,'hour','h',3,0)", [org, id(10), id(11)]);
await db.query("insert into wa_number_health_events(organization_id, channel_account_id, event_type) values ($1,$2,'disconnected'), ($1,$3,'connected')", [org, id(10), id(11)]);

await db.exec(`set session_replication_role = replica`);
await db.query("insert into cmp_templates(id, organization_id, name, body) values ($1,$2,'t','b')", [id(51), org]);
await db.query("insert into cmp_campaigns(id, organization_id, name, channel_account_id, template_id, template_version, audience_filter) values ($1,$2,'c',$3,$4,1,$5)", [id(50), org, id(11), id(51), { send_from: [id(11), id(12), id(10)], kind: "x" }]);
await db.query("insert into cmp_recipients(campaign_id, organization_id, contact_id, phone, variables) values ($1,$2,$3,'111',$4)", [id(50), org, id(1030), { name: "n", account_id: id(11) }]);
await db.query("insert into wf_workflows(organization_id, name, trigger_type, definition) values ($1,'w','event',$2)", [org, { steps: [{ config: { channel_account_id: id(11) } }] }]);
await db.query("insert into cmp_recipients(campaign_id, organization_id, contact_id, phone, status, variables) values ($1,$2,$3,'222','sent',$4)", [id(50), org, id(1032), { account_id: id(11) }]);
await db.exec(`set session_replication_role = origin`);

// Refusals: another number, another organization. Nothing changes.
await account(12, { status: "connected" });
await assert.rejects(db.query("select wa_join_numbers($1,$2,$3,true)", [org, id(10), id(12)]), /ليسا لنفس الرقم/);
await assert.rejects(db.query("select wa_join_numbers($1,$2,$3,true)", [other, id(10), id(11)]), /غير موجود/);
await assert.rejects(db.query("select wa_join_numbers($1,$2,$2,true)", [org, id(10)]), /نفسه/);

const before = (await one("select count(*)::int n from msg_messages")).n;
const res = (await one("select wa_join_numbers($1,$2,$3,true,$4) r", [org, id(10), id(11), userB])).r;
assert.deepEqual(res, { chats_moved: 1, chats_joined: 2 });
assert.equal((await one("select count(*)::int n from msg_messages")).n, before, "no message is lost");
assert.equal(await one("select 1 from msg_channel_accounts where id = $1", [id(11)]), undefined);
const acc = await one("select * from msg_channel_accounts where id = $1", [id(10)]);
assert.equal(acc.external_ref, "ref-11");
assert.equal(acc.status, "connected");
assert.equal(acc.display_name, "old");
assert.equal(acc.owner_user_id, userB);
assert.deepEqual(acc.meta.joined, [id(11)]);
assert.equal(acc.meta.phone, PHONE);
assert.ok(acc.last_relinked_at);
assert.equal(new Date(acc.meta.catch_up.from).toISOString() <= "2026-12-31T14:50:00.000Z" || Date.parse(acc.meta.catch_up.from) > Date.now() - 8 * 86400000, true);
assert.equal(new Date(acc.meta.catch_up.to).toISOString(), "2027-01-01T09:40:00.000Z");
const plugins = await all("select instance_name, channel_account_id from plugin_whatsapp_evolution_instances");
assert.deepEqual(plugins, [{ instance_name: "ref-11", channel_account_id: id(10) }]);

// Chats: one per customer.
assert.deepEqual((await all("select id from msg_sessions order by id")).map((r) => r.id), [20, 22, 23, 24].map(id));
assert.equal((await one("select count(*)::int n from msg_sessions where channel_account_id = $1", [id(10)])).n, 4);
const joined = await one("select * from msg_sessions where id = $1", [id(20)]);
assert.equal(joined.unread_count, 3);
assert.equal(joined.last_message_preview, "p21");
assert.equal((await one("select count(*)::int n from msg_messages where session_id = $1", [id(20)])).n, 3);
assert.equal((await one("select count(*)::int n from msg_messages where session_id = $1", [id(24)])).n, 2, "the hidden-id chat joins its customer");
// Tickets: the open one wins over the closed one; the others stay.
const links = Object.fromEntries((await all("select session_ref, opportunity_id from crm_opportunity_sessions")).map((r) => [r.session_ref, r.opportunity_id]));
assert.deepEqual(links, { [id(20)]: id(30), [id(22)]: id(32), [id(23)]: id(33) });
// Marks, assistant state, settings, limits, history.
const marks = await all("select user_id, pinned_at is not null pinned, marked_unread from chat_user_state where session_id = $1 order by user_id", [id(20)]);
assert.deepEqual(marks, [{ user_id: userA, pinned: true, marked_unread: true }, { user_id: userB, pinned: false, marked_unread: true }]);
assert.equal((await one("select state from ai_reply_chats where session_id = $1", [id(20)])).state, "handover");
assert.deepEqual((await one("select account_ids from ai_reply_settings where organization_id = $1", [org])).account_ids, [id(10)]);
assert.deepEqual(await all("select bucket, messages, new_conversations from wa_send_quotas order by bucket"), [{ bucket: "day", messages: 12, new_conversations: 3 }, { bucket: "hour", messages: 3, new_conversations: 0 }]);
assert.equal((await one("select count(*)::int n from wa_number_health_events where channel_account_id = $1", [id(10)])).n, 2);
assert.equal((await one("select count(*)::int n from msg_channel_account_departments where account_id = $1", [id(10)])).n, 1);

const campaign = await one("select channel_account_id, audience_filter from cmp_campaigns where id = $1", [id(50)]);
assert.equal(campaign.channel_account_id, id(10));
assert.deepEqual(campaign.audience_filter, { send_from: [id(10), id(12)], kind: "x" });
assert.deepEqual((await one("select variables from cmp_recipients where status = 'queued'")).variables, { name: "n", account_id: id(10) });
assert.equal((await one("select definition from wf_workflows")).definition.steps[0].config.channel_account_id, id(10));

// Linked again before the first outage was read: both stretches are read.
const firstFrom = new Date(Date.now() - 2 * 86400000).toISOString();
await db.query("update msg_channel_accounts set status = 'disconnected', last_inbound_at = now(), meta = jsonb_set(meta, '{catch_up,from}', to_jsonb($2::text)) where id = $1", [id(10), firstFrom]);
await account(17, { status: "connected", connected: new Date().toISOString() });
await db.query("update msg_channel_accounts set meta = jsonb_build_object('phone', $2::text) where id = $1", [id(17), PHONE]);
await db.query("select wa_join_numbers($1,$2,$3,true)", [org, id(10), id(17)]);
assert.equal(new Date((await one("select meta #>> '{catch_up,from}' f from msg_channel_accounts where id = $1", [id(10)])).f).toISOString(), firstFrom);
await db.query("update msg_channel_accounts set external_ref = 'ref-11', meta = jsonb_set(meta, '{joined}', $2) where id = $1", [id(10), JSON.stringify([id(11)])]);

// A second, older dead record of the same number: only its chats move; the live link stays as it is.
await account(13, { status: "removed" });
await db.query("update msg_channel_accounts set meta = jsonb_build_object('phone', $2::text) where id = $1", [id(13), PHONE]);
await chat(26, 13, "555", "2026-10-01T10:00:00Z");
await db.query("select wa_join_numbers($1,$2,$3,false)", [org, id(10), id(13)]);
const again = await one("select external_ref, status, meta from msg_channel_accounts where id = $1", [id(10)]);
assert.equal(again.external_ref, "ref-11");
assert.equal(again.status, "connected");
assert.deepEqual(again.meta.joined, [id(11), id(13)]);
assert.equal((await one("select channel_account_id a from msg_sessions where id = $1", [id(26)])).a, id(10));

// Plan limit: a removed number does not take a place.
await db.exec(`create or replace function billing_get_effective_limits(_org_id uuid) returns table(limit_key text, limit_value integer) language sql stable as $$ select 'whatsapp_accounts', 3 $$`);
await account(14, { status: "removed" });
await account(15);
await assert.rejects(account(16), /whatsapp_accounts/);

// Only the server may call them.
const open = await all(`select p.proname, r.rolname from pg_proc p cross join pg_roles r where p.proname in ('wa_repoint','wa_join_chats','wa_join_numbers') and r.rolname in ('anon','authenticated') and has_function_privilege(r.oid, p.oid, 'execute')`);
assert.deepEqual(open, []);
console.log("same-number relink: all database checks passed");
