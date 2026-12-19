-- Calls over WhatsApp (phase 1): one row per call an employee starts from the system.
-- Who called, whom (the customer and the ticket), when it started, was answered and ended, how long, and how it ended.
-- No audio is ever stored. Only the server (service role) reads and writes this table; the app checks roles itself.
-- Safe to run more than once.

create table if not exists public.call_logs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  caller_user_id uuid not null,
  opportunity_id uuid references public.opp_opportunities(id) on delete set null,
  contact_id uuid references public.crm_contacts(id) on delete set null,
  -- The ticket's department when the call was made, so a department supervisor sees their department's calls.
  department_id uuid,
  phone text not null,
  status text not null default 'requested'
    check (status in ('requested', 'ringing', 'in_call', 'answered', 'no_answer', 'busy', 'failed', 'cancelled')),
  failure_reason text,
  started_at timestamptz not null default now(),
  answered_at timestamptz,
  ended_at timestamptz,
  duration_seconds integer check (duration_seconds is null or duration_seconds >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists call_logs_org_started_idx on public.call_logs (organization_id, started_at desc);
create index if not exists call_logs_org_caller_idx on public.call_logs (organization_id, caller_user_id, started_at desc);
create index if not exists call_logs_org_opportunity_idx on public.call_logs (organization_id, opportunity_id);
-- The line is shared: finding a call still in progress must be quick.
create index if not exists call_logs_org_active_idx on public.call_logs (organization_id)
  where status in ('requested', 'ringing', 'in_call');

alter table public.call_logs enable row level security;
revoke all on public.call_logs from anon, authenticated;
grant all on public.call_logs to service_role;

notify pgrst, 'reload schema';
