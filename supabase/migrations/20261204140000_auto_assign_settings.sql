-- Where the automatic-assignment settings are kept: one row per organization. (The first version used a generic
-- «plugin_settings» table that this database does not have.) Server-only. Safe to run again.
create table if not exists public.crm_auto_assign_settings (
 organization_id uuid primary key references public.organizations(id) on delete cascade,
 value jsonb not null default '{}',
 updated_by uuid references auth.users(id) on delete set null,
 updated_at timestamptz not null default now()
);
alter table public.crm_auto_assign_settings enable row level security;
revoke all on public.crm_auto_assign_settings from anon,authenticated;
grant all on public.crm_auto_assign_settings to service_role;
