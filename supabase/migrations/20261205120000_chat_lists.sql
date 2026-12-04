-- Chat lists (labels) and each agent's own chat settings, like WhatsApp Business:
--  * chat_labels: a list an agent made for themselves (name + colour); nobody else sees it;
--  * chat_label_links: which chats are in which list;
--  * chat_user_state: per agent and chat: pinned, muted, marked unread, and «cleared» (messages before that moment are hidden
--    from that agent only; nothing is deleted, so the team's records stay intact).
-- Server-only tables. Safe to run again. Changes nothing that exists.
create table if not exists public.chat_labels (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id) on delete cascade,
 owner_user_id uuid not null references auth.users(id) on delete cascade,
 name text not null check(length(name) between 1 and 40),
 color text not null default '#25d366' check(color ~ '^#[0-9a-fA-F]{6}$'),
 created_at timestamptz not null default now()
);
create unique index if not exists chat_labels_owner_name on public.chat_labels(organization_id,owner_user_id,lower(name));

create table if not exists public.chat_label_links (
 label_id uuid not null references public.chat_labels(id) on delete cascade,
 session_id uuid not null references public.msg_sessions(id) on delete cascade,
 organization_id uuid not null references public.organizations(id) on delete cascade,
 created_at timestamptz not null default now(),
 primary key(label_id,session_id)
);
create index if not exists chat_label_links_session on public.chat_label_links(session_id);

create table if not exists public.chat_user_state (
 organization_id uuid not null references public.organizations(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 session_id uuid not null references public.msg_sessions(id) on delete cascade,
 pinned_at timestamptz,
 muted boolean not null default false,
 marked_unread boolean not null default false,
 cleared_at timestamptz,
 updated_at timestamptz not null default now(),
 primary key(user_id,session_id)
);
create index if not exists chat_user_state_org on public.chat_user_state(organization_id,user_id);

do $$ declare t text; begin
 foreach t in array array['chat_labels','chat_label_links','chat_user_state'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from anon,authenticated',t);
  execute format('grant all on public.%I to service_role',t);
 end loop;
end $$;
