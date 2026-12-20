-- People search (Hunter): the people found at a business's website domain, and a log of every lookup (it is also the monthly
-- allowance counter and the 30-day cache: the same domain is not looked up twice in a month). Server-only tables.
-- Safe to run again. Changes nothing that exists.
create table if not exists public.ob_people (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id) on delete cascade,
 prospect_id uuid not null references public.ob_prospects(id) on delete cascade,
 provider text not null default 'hunter',
 first_name text,
 last_name text,
 position text,
 seniority text,
 department text,
 email text not null check(length(email) between 3 and 320),
 email_confidence integer check(email_confidence between 0 and 100),
 email_status text,
 linkedin text,
 phone text,
 fetched_at timestamptz not null default now(),
 created_at timestamptz not null default now(),
 unique(organization_id,prospect_id,email)
);
create index if not exists ob_people_org_idx on public.ob_people(organization_id,created_at desc);
create index if not exists ob_people_prospect_idx on public.ob_people(prospect_id);

create table if not exists public.ob_people_lookups (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id) on delete cascade,
 prospect_id uuid references public.ob_prospects(id) on delete set null,
 domain text not null,
 provider text not null default 'hunter',
 status text not null default 'done' check(status in ('done','failed')),
 results_count integer not null default 0,
 error text,
 created_by uuid references auth.users(id) on delete set null,
 created_at timestamptz not null default now()
);
create index if not exists ob_people_lookups_org_idx on public.ob_people_lookups(organization_id,created_at desc);
create index if not exists ob_people_lookups_domain_idx on public.ob_people_lookups(organization_id,domain,created_at desc);

do $$ declare t text; begin
 foreach t in array array['ob_people','ob_people_lookups'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from anon,authenticated',t);
  execute format('grant all on public.%I to service_role',t);
 end loop;
end $$;
