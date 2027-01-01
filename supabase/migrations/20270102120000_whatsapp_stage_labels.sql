-- Pipeline stages on the phone as WhatsApp Business labels (phase 1: from the system to the phone only).
-- Everything is OFF until a manager links stages to labels and switches it on for a number.
--  * wa_stage_label_settings: the switch of each WhatsApp number, and since when it is on;
--  * wa_stage_label_map: stage -> label, per number (labels belong to the phone they were made on);
--  * wa_labels: the labels' names (the engine drops Arabic letters from the names it keeps);
--  * wa_stage_label_chats: which labels WE put on each chat. Only these are ever taken off.
-- Server-only tables. Safe to run more than once. Changes nothing that exists.

create table if not exists public.wa_stage_label_settings (
  channel_account_id uuid primary key references public.msg_channel_accounts(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  enabled boolean not null default false,
  -- Tickets that entered their stage before this moment are left as they are.
  enabled_at timestamptz,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  check (not enabled or enabled_at is not null)
);

create table if not exists public.wa_stage_label_map (
  channel_account_id uuid not null references public.msg_channel_accounts(id) on delete cascade,
  stage_id uuid not null references public.crm_pipeline_stages(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  label_id text not null check (label_id ~ '^[0-9]{1,10}$'),
  -- A new link applies to tickets that enter the stage after it, never to those already there.
  mapped_at timestamptz not null default now(),
  primary key (channel_account_id, stage_id)
);

create table if not exists public.wa_labels (
  channel_account_id uuid not null references public.msg_channel_accounts(id) on delete cascade,
  label_id text not null check (label_id ~ '^[0-9]{1,10}$'),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (length(name) between 1 and 100),
  updated_at timestamptz not null default now(),
  primary key (channel_account_id, label_id)
);

create table if not exists public.wa_stage_label_chats (
  session_id uuid primary key references public.msg_sessions(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  -- Labels we put on the chat and have not taken off: normally one, two when taking the old one off failed.
  placed text[] not null default '{}',
  -- The ticket's stage_entered_at that is done with (also when we gave up on it).
  handled_entry timestamptz,
  -- The id WhatsApp files the chat under on the phone.
  chat_jid text,
  tried_entry timestamptz,
  attempts integer not null default 0,
  next_try_at timestamptz,
  last_error text,
  updated_at timestamptz not null default now()
);
create index if not exists wa_stage_label_chats_org on public.wa_stage_label_chats (organization_id, updated_at desc);

-- Chats whose ticket entered a stage since the switch went on and whose label is not right yet: new moves before retries, then oldest first.
-- stage_entered_at is kept by a trigger on the tickets table, so every way of moving a ticket is covered.
create or replace function public.wa_stage_labels_due(p_orgs uuid[], p_per_number integer)
returns table (
  session_id uuid, organization_id uuid, channel_account_id uuid, peer text, chat_jid text,
  entry timestamptz, target text, placed text[], attempts integer
)
language sql stable set search_path = '' as $$
  select r.session_id, r.organization_id, r.channel_account_id, r.peer, r.chat_jid, r.entry, r.target, r.placed, r.attempts
  from (
  select d.*, row_number() over (partition by d.channel_account_id order by d.attempts, d.entry, d.session_id) as n
  from (
    select s.id as session_id, a.organization_id, a.id as channel_account_id, s.peer_identifier as peer, c.chat_jid,
      o.stage_entered_at as entry, m.label_id as target, coalesce(c.placed, '{}') as placed,
      case when c.tried_entry = o.stage_entered_at then c.attempts else 0 end as attempts
    from public.wa_stage_label_settings st
    join public.msg_channel_accounts a on a.id = st.channel_account_id and a.organization_id = st.organization_id
    join public.msg_sessions s on s.channel_account_id = a.id
    join public.crm_opportunity_sessions l on l.organization_id = a.organization_id and l.session_ref = s.id::text
    join public.opp_opportunities o on o.id = l.opportunity_id and o.organization_id = a.organization_id
    left join public.wa_stage_label_map m on m.channel_account_id = a.id and m.stage_id = o.stage_id
    left join public.wa_stage_label_chats c on c.session_id = s.id
    where st.enabled
      and a.status = 'connected'
      and (p_orgs is null or a.organization_id = any (p_orgs))
      and o.deleted_at is null
      and o.stage_id is not null
      and o.stage_entered_at >= st.enabled_at
      and (m.label_id is null or m.mapped_at <= o.stage_entered_at)
      and c.handled_entry is distinct from o.stage_entered_at
      and coalesce(c.placed, '{}') <> case when m.label_id is null then '{}'::text[] else array[m.label_id] end
      and (c.next_try_at is null or c.next_try_at <= now() or c.tried_entry is distinct from o.stage_entered_at)
  ) d
  ) r
  where r.n <= greatest(p_per_number, 0)
  order by r.attempts, r.entry, r.session_id
$$;
revoke all on function public.wa_stage_labels_due(uuid[], integer) from public, anon, authenticated;
grant execute on function public.wa_stage_labels_due(uuid[], integer) to service_role;

-- Two chats of one customer joined into one: what we put on the phone for either stays known to the one that remains.
create or replace function public.wa_stage_label_chats_join() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.session_id is distinct from old.session_id then
    update public.wa_stage_label_chats k
       set placed = (select coalesce(array_agg(distinct x), '{}') from unnest(k.placed || old.placed) x),
           chat_jid = coalesce(k.chat_jid, old.chat_jid), handled_entry = null, updated_at = now()
     where k.session_id = new.session_id;
    if found then return null; end if; -- the other row goes with its chat
  end if;
  return new;
end $$;
revoke all on function public.wa_stage_label_chats_join() from public, anon, authenticated;
drop trigger if exists wa_stage_label_chats_join on public.wa_stage_label_chats;
create trigger wa_stage_label_chats_join before update of session_id on public.wa_stage_label_chats
  for each row execute function public.wa_stage_label_chats_join();

do $$ declare t text; begin
  foreach t in array array['wa_stage_label_settings', 'wa_stage_label_map', 'wa_labels', 'wa_stage_label_chats'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

notify pgrst, 'reload schema';
