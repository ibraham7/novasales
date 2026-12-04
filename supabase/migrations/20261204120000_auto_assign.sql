-- Automatic assignment of new tickets (off by default; the settings live in plugin_settings, key «auto_assign»).
-- This table is the audit trail of what the automatic assignment did, and the counter that keeps the shares fair.
-- Server-only. Safe to run again. Changes nothing that exists.
create table if not exists public.crm_auto_assign_log (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id) on delete cascade,
 opportunity_id uuid references public.opp_opportunities(id) on delete set null,
 to_user_id uuid not null references auth.users(id) on delete cascade,
 mode text not null check(mode in ('equal','speed')),
 created_at timestamptz not null default now()
);
create index if not exists crm_auto_assign_log_org_idx on public.crm_auto_assign_log(organization_id,created_at desc);
create index if not exists crm_auto_assign_log_agent_idx on public.crm_auto_assign_log(organization_id,to_user_id,created_at desc);
alter table public.crm_auto_assign_log enable row level security;
revoke all on public.crm_auto_assign_log from anon,authenticated;
grant all on public.crm_auto_assign_log to service_role;
