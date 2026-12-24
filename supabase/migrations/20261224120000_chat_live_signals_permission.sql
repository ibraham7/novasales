-- Live chat updates: the database sends the «this chat changed» signal, but the permission to receive it was never added here,
-- so every browser was refused. This is the last part of 20261015090000_chat_realtime_broadcast.sql, safe to run again.
-- realtime.messages belongs to the database administrator: run it as supabase_admin.
begin;

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

-- Only an active member of the organization may join its private chats topic; it answers for the calling user only.
create or replace function private.can_join_chat_topic(_topic text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists (
  select 1 from public.org_memberships m
  where m.user_id = (select auth.uid()) and m.is_active
   and _topic = 'org:' || m.organization_id || ':chats'
 )
$$;
revoke all on function private.can_join_chat_topic(text) from public, anon;
grant execute on function private.can_join_chat_topic(text) to authenticated;

drop policy if exists "org members receive chat signals" on realtime.messages;
create policy "org members receive chat signals" on realtime.messages
for select to authenticated
using (
 realtime.messages.extension = 'broadcast'
 and (select private.can_join_chat_topic((select realtime.topic())))
);

-- Opening a chat reads its latest messages; without this the whole table is read every time.
create index if not exists msg_messages_session_created_idx on public.msg_messages (session_id, created_at desc);

commit;
