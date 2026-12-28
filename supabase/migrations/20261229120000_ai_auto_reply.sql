-- AI auto reply (phase 1, WhatsApp). Everything is OFF until a manager switches it on in «الإعدادات ← الرد الذكي».
--  * ai_reply_settings: one row per organization (the AI key is stored encrypted, never readable by the browser);
--  * ai_reply_files: PDF files the assistant may answer from;
--  * ai_reply_chats: per chat: on, paused (a person took over) or handed over by the assistant;
--  * ai_reply_jobs: replies waiting to be written; one per chat, so messages sent back to back get one answer, and a restart loses none;
--  * ai_reply_log: what happened to each one (for limits and for finding out why it stayed silent).
-- Server-only tables. Safe to run more than once. Changes nothing that exists.

create table if not exists public.ai_reply_settings (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  enabled boolean not null default false,
  model text not null default 'gemini-3.5-flash-lite',
  api_key_sealed text,
  -- Only these WhatsApp numbers are answered. Empty = none.
  account_ids uuid[] not null default '{}',
  -- Test mode: when not empty, only these customers are answered.
  test_numbers text[] not null default '{}',
  persona text not null default '' check (length(persona) <= 12000),
  -- 0 = formal, 100 = playful
  tone integer not null default 40 check (tone between 0 and 100),
  max_chars integer not null default 400 check (max_chars between 80 and 1000),
  handover_message text not null default '' check (length(handover_message) <= 500),
  -- Both empty = all day. From later than to = overnight.
  hours_from time,
  hours_to time,
  timezone text not null default 'Europe/Istanbul',
  daily_limit integer not null default 200 check (daily_limit between 1 and 5000),
  last_error text,
  last_error_at timestamptz,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  check ((hours_from is null) = (hours_to is null))
);

create table if not exists public.ai_reply_files (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (length(name) between 1 and 200),
  path text not null unique,
  size integer not null check (size > 0),
  created_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists ai_reply_files_org on public.ai_reply_files (organization_id, created_at);

create table if not exists public.ai_reply_chats (
  session_id uuid primary key references public.msg_sessions(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  state text not null check (state in ('on', 'paused', 'handover')),
  -- Someone switched the assistant back on at this moment: what people wrote before it no longer silences it.
  resumed_at timestamptz,
  changed_by uuid,
  updated_at timestamptz not null default now()
);
create index if not exists ai_reply_chats_org on public.ai_reply_chats (organization_id);

create table if not exists public.ai_reply_jobs (
  session_id uuid primary key references public.msg_sessions(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  due_at timestamptz not null,
  claimed_at timestamptz,
  attempts integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists ai_reply_jobs_due on public.ai_reply_jobs (due_at);

create table if not exists public.ai_reply_log (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  session_id uuid references public.msg_sessions(id) on delete cascade,
  outcome text not null check (outcome in ('sent', 'handover', 'skipped', 'failed')),
  detail text,
  input_tokens integer,
  output_tokens integer,
  created_at timestamptz not null default now()
);
create index if not exists ai_reply_log_org on public.ai_reply_log (organization_id, created_at desc);
create index if not exists ai_reply_log_session on public.ai_reply_log (session_id, created_at desc);

do $$ declare t text; begin
  foreach t in array array['ai_reply_settings', 'ai_reply_files', 'ai_reply_chats', 'ai_reply_jobs', 'ai_reply_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

notify pgrst, 'reload schema';
