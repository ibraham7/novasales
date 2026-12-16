-- Atomic "+1 unread" for a chat. Two messages arriving together used to read the same number and both write n+1.
-- Safe to run more than once.
create or replace function public.msg_session_bump_unread(p_session uuid)
returns integer
language sql
security definer
set search_path = public
as $$
  update public.msg_sessions
     set unread_count = coalesce(unread_count, 0) + 1
   where id = p_session
  returning unread_count;
$$;

revoke all on function public.msg_session_bump_unread(uuid) from public, anon, authenticated;
grant execute on function public.msg_session_bump_unread(uuid) to service_role;
