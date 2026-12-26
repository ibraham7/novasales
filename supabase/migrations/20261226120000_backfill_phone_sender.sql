-- Old messages sent from an agent's own phone: remember who sent them, so the rep performance page
-- (response time) counts them too. New ones are marked when they arrive; this marks the old ones.
--
-- What is marked: outgoing, non-internal WhatsApp messages with no system sender (sent_by_user_id is
-- empty) and not marked yet. They get media_meta.phone_sender_id = the owner of the number they went
-- out from. sent_by_user_id is NOT touched (the risk checks use it to tell phone from system).
--
-- What is left out: messages an automation sent (found in wf_message_log: same organization, same text,
-- sent within 10 minutes). A number without an owner is left out too.
--
-- Nothing is deleted. Safe to run twice: a message already marked is skipped.
--
-- To see first how many would be marked, run only this (it changes nothing):
--   select count(*) from public.msg_messages m
--   join public.msg_sessions s on s.id = m.session_id
--   join public.msg_channel_accounts a on a.id = s.channel_account_id
--   where m.direction = 'outbound' and coalesce(m.is_internal, false) = false
--     and m.sent_by_user_id is null and a.owner_user_id is not null
--     and not (coalesce(m.media_meta, '{}'::jsonb) ? 'phone_sender_id');

do $$
declare
  automation_filter text := '';
  marked integer;
begin
  -- The automation log exists only where its file was run; without it there is nothing automatic to leave out.
  if to_regclass('public.wf_message_log') is not null then
    automation_filter := $f$
      and not exists (
        select 1 from public.wf_message_log w
        where w.organization_id = m.organization_id
          and w.status = 'sent'
          and w.body = m.content
          and w.sent_at between m.created_at - interval '10 minutes' and m.created_at + interval '10 minutes'
      )$f$;
  end if;
  execute $q$
    update public.msg_messages m
    set media_meta = coalesce(m.media_meta, '{}'::jsonb) || jsonb_build_object('phone_sender_id', a.owner_user_id)
    from public.msg_sessions s
    join public.msg_channel_accounts a on a.id = s.channel_account_id
    where s.id = m.session_id
      and s.organization_id = m.organization_id
      and m.direction = 'outbound'
      and coalesce(m.is_internal, false) = false
      and m.sent_by_user_id is null
      and a.owner_user_id is not null
      and not (coalesce(m.media_meta, '{}'::jsonb) ? 'phone_sender_id')$q$ || automation_filter;
  get diagnostics marked = row_count;
  raise notice 'marked % messages', marked;
end $$;
