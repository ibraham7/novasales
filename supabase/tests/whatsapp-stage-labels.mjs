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
const org = id(1), other = id(2), userA = id(3), userB = id(4), chan = id(6);

await db.exec(`insert into auth.users values ('${userA}'), ('${userB}');
insert into organizations(id, name, slug) values ('${org}', 'a', 'a'), ('${other}', 'b', 'b');
insert into msg_channels(id, organization_id, name, channel_type, provider) values ('${chan}', '${org}', 'w', 'whatsapp', 'evolution');
insert into crm_pipelines(id, organization_id, name) values ('${id(20)}', '${org}', 'p'), ('${id(25)}', '${other}', 'q');
insert into crm_pipeline_stages(id, pipeline_id, name, ord) values ('${id(26)}', '${id(25)}', 'x', 0);`);
const [A, B, C] = [id(21), id(22), id(23)], THEIRS = id(26);
for (const [i, s] of [A, B, C].entries()) await db.query("insert into crm_pipeline_stages(id, pipeline_id, name, ord) values ($1, $2, $3, $4)", [s, id(20), `s${i}`, i]);
const ON = id(30), OFF = id(31), FOREIGN = id(32);
for (const [a, o, st] of [[ON, org, "connected"], [OFF, org, "connected"], [FOREIGN, other, "connected"]])
  await db.query("insert into msg_channel_accounts(id, organization_id, channel_id, display_name, external_ref, identifier, status, owner_user_id) values ($1,$2,$3,'n',$6,$6,$4,$5)", [a, o, chan, st, userA, `ref-${a}`]);

const migration = await readFile(new URL("../migrations/20270102120000_whatsapp_stage_labels.sql", import.meta.url), "utf8");
await db.exec(migration);
await db.exec(migration); // safe to run twice

let next = 100;
/** A ticket with one chat on a number, already in a stage. */
const ticket = async (account, stage, o = org) => {
  const n = next++;
  await db.query("insert into crm_contacts(id, organization_id) values ($1, $2)", [id(n + 1000), o]);
  await db.query("insert into opp_opportunities(id, organization_id, contact_id, pipeline_id, stage_id) values ($1,$2,$3,$4,$5)", [id(n), o, id(n + 1000), o === org ? id(20) : id(25), stage]);
  await db.query("insert into msg_sessions(id, organization_id, channel_account_id, external_thread_id, peer_identifier) values ($1,$2,$3,$4,$4)", [id(n + 2000), o, account, `${n}@s.whatsapp.net`]);
  await db.query("insert into crm_opportunity_sessions(organization_id, opportunity_id, session_ref) values ($1,$2,$3)", [o, id(n), id(n + 2000)]);
  return { opp: id(n), session: id(n + 2000) };
};
const move = (t, stage) => db.query("update opp_opportunities set stage_id = $2 where id = $1", [t.opp, stage]);
const map = (account, stage, label, o = org) => db.query("insert into wa_stage_label_map(channel_account_id, stage_id, organization_id, label_id) values ($1,$2,$3,$4) on conflict (channel_account_id, stage_id) do update set label_id = excluded.label_id, mapped_at = now()", [account, stage, o, label]);
const due = (orgs = null, per = 50) => all("select session_id, target, placed, attempts, entry::text entry from wa_stage_labels_due($1, $2)", [orgs, per]);
const dueOf = async (t) => (await due()).find((r) => r.session_id === t.session);
/** What the server writes back after doing a chat. */
const done = (t, r, over = {}) => db.query(`insert into wa_stage_label_chats(session_id, organization_id, placed, handled_entry, tried_entry, attempts, next_try_at) values ($1,$2,$3,$4,$5,$6,$7)
  on conflict (session_id) do update set placed = excluded.placed, handled_entry = coalesce(excluded.handled_entry, wa_stage_label_chats.handled_entry), tried_entry = excluded.tried_entry, attempts = excluded.attempts, next_try_at = excluded.next_try_at`,
  [t.session, org, over.placed ?? (r.target ? [r.target] : []), over.failed ? null : r.entry, r.entry, over.attempts ?? 0, over.next ?? null]);

// Tickets that were there before the switch went on.
const old = await ticket(ON, A);
await map(ON, A, "4"); await map(ON, B, "7"); await map(OFF, A, "4"); await map(FOREIGN, THEIRS, "4", other);
assert.equal((await due()).length, 0, "nothing happens while the switch is off");
await db.query("insert into wa_stage_label_settings(channel_account_id, organization_id, enabled, enabled_at) values ($1,$2,true,now()), ($3,$2,false,null), ($4,$5,true,now())", [ON, org, OFF, FOREIGN, other]);
assert.equal((await due()).length, 0, "switching on does not label the tickets already in their stage");

// A moved ticket and a new one are due; a number that is off is not, nor an organization that is not open.
await move(old, B);
const fresh = await ticket(ON, A), silent = await ticket(OFF, A), foreign = await ticket(FOREIGN, THEIRS, other);
assert.deepEqual((await due([org])).map((r) => [r.session_id, r.target]), [[old.session, "7"], [fresh.session, "4"]], "oldest move first");
assert.equal((await due([])).length, 0);
assert.ok((await due(null)).some((r) => r.session_id === foreign.session) && !(await dueOf(silent)));
assert.equal((await due([org], 1)).length, 1, "the limit is per number");

// Done once, it does not come back; the next move brings the label we put, to be taken off.
await done(old, await dueOf(old));
assert.equal(await dueOf(old), undefined);
await move(old, A);
assert.deepEqual([(await dueOf(old)).target, (await dueOf(old)).placed], ["4", ["7"]]);
// There and back before the minute passed: nothing to change.
await move(old, B);
assert.equal(await dueOf(old), undefined);
// To a stage without a label: ours comes off. Then a label linked to that stage later leaves it alone.
await move(old, C);
assert.deepEqual([(await dueOf(old)).target, (await dueOf(old)).placed], [null, ["7"]]);
await done(old, await dueOf(old));
await map(ON, C, "8");
assert.equal(await dueOf(old), undefined, "a new link does not label tickets already in the stage");
await move(old, B);
await done(old, await dueOf(old));
await move(old, C);
assert.equal((await dueOf(old)).target, "8", "coming back after the link does");
await done(old, await dueOf(old));
// A stage linked to another label: the tickets in it stay as they are.
await map(ON, C, "9");
assert.equal(await dueOf(old), undefined);

// A failure waits for its time, but a new move is not held back by it. The tries count per move.
const f = await dueOf(fresh);
await done(fresh, f, { failed: true, placed: [], attempts: 2, next: "2999-01-01" });
assert.equal(await dueOf(fresh), undefined);
await db.query("update wa_stage_label_chats set next_try_at = now() - interval '1 minute' where session_id = $1", [fresh.session]);
assert.equal((await dueOf(fresh)).attempts, 2);
await db.query("update wa_stage_label_chats set next_try_at = '2999-01-01' where session_id = $1", [fresh.session]);
await move(fresh, B);
assert.deepEqual([(await dueOf(fresh)).target, (await dueOf(fresh)).attempts], ["7", 0]);
// Given up (handled without the label on it): left alone until the next move.
await done(fresh, await dueOf(fresh), { placed: [] });
assert.equal(await dueOf(fresh), undefined);

// Trash and a number that is not connected wait.
await move(fresh, A);
await db.query("update opp_opportunities set deleted_at = now() where id = $1", [fresh.opp]);
assert.equal(await dueOf(fresh), undefined);
await db.query("update opp_opportunities set deleted_at = null where id = $1", [fresh.opp]);
await db.query("update msg_channel_accounts set status = 'disconnected' where id = $1", [ON]);
assert.equal(await dueOf(fresh), undefined);
await db.query("update msg_channel_accounts set status = 'connected' where id = $1", [ON]);
assert.ok(await dueOf(fresh));

// New moves go before retries.
const late = await ticket(ON, B);
await done(fresh, await dueOf(fresh), { failed: true, placed: [], attempts: 3 });
assert.deepEqual((await due([org])).map((r) => r.session_id), [late.session, fresh.session]);
await done(late, await dueOf(late));

// The customer's two chats are joined (wa_join_chats): the label put for the one that goes is still taken off later.
await db.exec(await readFile(new URL("../migrations/20270101120000_same_number_relink.sql", import.meta.url), "utf8"));
const keep = await ticket(ON, A), drop = await ticket(ON, B);
await done(keep, await dueOf(keep)); await done(drop, await dueOf(drop));
await db.query("select wa_join_chats($1, $2, $3)", [org, keep.session, drop.session]);
assert.deepEqual([(await dueOf(keep)).target, (await dueOf(keep)).placed.sort()], ["4", ["4", "7"]]);
// The chat that stays had none of ours: it takes them over.
const keep2 = await ticket(ON, C), drop2 = await ticket(ON, B);
await done(drop2, await dueOf(drop2));
await db.query("select wa_join_chats($1, $2, $3)", [org, keep2.session, drop2.session]);
assert.deepEqual((await dueOf(keep2)).placed, ["7"]);

// The browser can read none of it, and deleting a chat or a number takes its rows along.
for (const t of ["wa_stage_label_settings", "wa_stage_label_map", "wa_labels", "wa_stage_label_chats"])
  for (const role of ["anon", "authenticated"]) assert.equal((await one("select has_table_privilege($1, $2, 'select') ok", [role, t])).ok, false);
assert.equal((await one("select has_function_privilege('authenticated', 'wa_stage_labels_due(uuid[], integer)', 'execute') ok")).ok, false);
assert.equal((await one("select has_function_privilege('service_role', 'wa_stage_labels_due(uuid[], integer)', 'execute') ok")).ok, true);
await db.query("delete from msg_sessions where id = $1", [fresh.session]);
assert.equal((await all("select 1 from wa_stage_label_chats where session_id = $1", [fresh.session])).length, 0);
console.log("whatsapp stage labels: all checks passed");
