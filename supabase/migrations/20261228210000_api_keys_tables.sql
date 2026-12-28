-- The keys for the REST API and for Claude, and one line for every use of them. The app has always expected these two tables,
-- but no migration made them, so they were missing in this database and no key could be created.
-- A key itself is never stored, only its hash. Only the server (service role) reads and writes here; the app checks roles itself.
-- Safe to run more than once: nothing existing is changed or removed.

begin;

create table if not exists public.integ_api_keys (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  key_prefix text not null,
  key_hash text not null unique,
  scopes text[] not null default '{}',
  -- Whose key it is: a key for Claude acts as this person.
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_used_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz
);
create index if not exists integ_api_keys_org_idx on public.integ_api_keys (organization_id, created_at desc);

create table if not exists public.integ_api_request_logs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  -- The history stays when the key is deleted.
  api_key_id uuid references public.integ_api_keys(id) on delete set null,
  oauth_auth_id uuid,
  method text not null,
  path text not null,
  status_code integer not null,
  duration_ms integer,
  ip text,
  user_agent text,
  created_at timestamptz not null default now()
);
create index if not exists integ_api_request_logs_org_idx on public.integ_api_request_logs (organization_id, created_at desc);
create index if not exists integ_api_request_logs_key_idx on public.integ_api_request_logs (api_key_id, created_at desc);

alter table public.integ_api_keys enable row level security;
alter table public.integ_api_request_logs enable row level security;
revoke all on public.integ_api_keys, public.integ_api_request_logs from public, anon, authenticated;
grant all on public.integ_api_keys, public.integ_api_request_logs to service_role;

commit;

notify pgrst, 'reload schema';
