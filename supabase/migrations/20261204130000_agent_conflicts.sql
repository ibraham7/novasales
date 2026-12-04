-- Customers handled by two or more agents at once (by mistake, or on purpose): one row per customer, found by a periodic scan
-- of the WhatsApp chats of the agents' own numbers. The supervisor decides: keep it with one agent, or mark it as intended.
-- Server-only. Safe to run again. Changes nothing that exists.
create table if not exists public.crm_agent_conflicts (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id) on delete cascade,
 contact_id uuid not null references public.crm_contacts(id) on delete cascade,
 opportunity_id uuid references public.opp_opportunities(id) on delete set null,
 owner_user_id uuid references auth.users(id) on delete set null,
 agent_ids uuid[] not null,
 details jsonb not null default '[]',
 status text not null default 'open' check(status in ('open','resolved','dismissed')),
 detected_at timestamptz not null default now(),
 last_seen_at timestamptz not null default now(),
 resolved_by uuid references auth.users(id) on delete set null,
 resolved_at timestamptz,
 note text check(length(note) <= 300),
 unique(organization_id,contact_id)
);
create index if not exists crm_agent_conflicts_open on public.crm_agent_conflicts(organization_id,status,last_seen_at desc);
alter table public.crm_agent_conflicts enable row level security;
revoke all on public.crm_agent_conflicts from anon,authenticated;
grant all on public.crm_agent_conflicts to service_role;
