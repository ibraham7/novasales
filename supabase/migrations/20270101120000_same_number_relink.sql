-- نفس رقم الواتساب إذا انفصل ورجع بجلسة جديدة: يرجع لسجله القديم بكل محادثاته، بدل أن يُعامل كرقم ثانٍ.
--   * wa_join_numbers: يجمع سجلّين لنفس الرقم بعملية واحدة (تتراجع كاملة عند أي خطأ). يبقى السجل القديم ويأخذ الربط الجديد.
--   * wa_join_chats: يجمع محادثتين لنفس الزبون في محادثة واحدة.
--   * الرقم المحذوف (status = 'removed') تبقى محادثاته محفوظة ولا يُحسب من حد الأرقام بالاشتراك.
-- لا يرسل شيئاً لأي زبون. آمن لإعادة التشغيل. تُستدعى الدوال من السيرفر فقط (service_role).

-- رقم الهاتف يُحفظ على سجل الرقم نفسه، فيبقى معروفاً بعد الفصل.
update public.msg_channel_accounts a
   set meta = a.meta || jsonb_build_object('phone', regexp_replace(p.phone_number, '\D', '', 'g'))
  from public.plugin_whatsapp_evolution_instances p
 where p.channel_account_id = a.id
   and length(regexp_replace(coalesce(p.phone_number, ''), '\D', '', 'g')) >= 7
   and a.meta ->> 'phone' is null;

-- ينقل كل ما يشير (foreign key) إلى صف من جدول p_ref نحو صف آخر. الصف الذي يتعارض مع موجود يبقى مكانه.
create or replace function public.wa_repoint(p_ref regclass, p_from uuid, p_to uuid, p_skip regclass[] default '{}')
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  rr record;
begin
  for r in
    select c.conrelid::regclass as tbl, a.attname as col
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
     where c.contype = 'f' and array_length(c.conkey, 1) = 1 and c.confrelid = p_ref
       and not (c.conrelid::regclass = any (p_skip))
  loop
    begin
      execute format('update %s set %I = $1 where %I = $2', r.tbl, r.col, r.col) using p_to, p_from;
    exception when unique_violation then
      for rr in execute format('select ctid as rid from %s where %I = $1', r.tbl, r.col) using p_from loop
        begin
          execute format('update %s set %I = $1 where ctid = $2', r.tbl, r.col) using p_to, rr.rid;
        exception when unique_violation then null;
        end;
      end loop;
    end;
  end loop;
end;
$$;

create or replace function public.wa_join_chats(p_org uuid, p_keep uuid, p_drop uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  k msg_sessions%rowtype;
  d msg_sessions%rowtype;
  kl record;
  dl record;
begin
  if p_keep = p_drop then raise exception 'لا يمكن جمع المحادثة مع نفسها'; end if;
  perform 1 from msg_sessions where id in (p_keep, p_drop) and organization_id = p_org order by id for update;
  select * into k from msg_sessions where id = p_keep and organization_id = p_org;
  select * into d from msg_sessions where id = p_drop and organization_id = p_org;
  if k.id is null or d.id is null then raise exception 'إحدى المحادثتين غير موجودة'; end if;

  -- التذكرة: المحادثة لها تذكرة واحدة. تبقى تذكرتها، إلا إذا كانت مغلقة وتذكرة الثانية مفتوحة.
  select l.id, l.opportunity_id, (o.deleted_at is null and o.outcome is null) as is_open into kl
    from crm_opportunity_sessions l join opp_opportunities o on o.id = l.opportunity_id
   where l.organization_id = p_org and l.session_ref = p_keep::text;
  select l.id, l.opportunity_id, (o.deleted_at is null and o.outcome is null) as is_open into dl
    from crm_opportunity_sessions l join opp_opportunities o on o.id = l.opportunity_id
   where l.organization_id = p_org and l.session_ref = p_drop::text;
  if dl.id is not null then
    if kl.id is not null and dl.is_open and not kl.is_open then
      delete from crm_opportunity_sessions where id = kl.id;
      kl.id := null;
    end if;
    if kl.id is null then
      update crm_opportunity_sessions set session_ref = p_keep::text where id = dl.id;
    else
      delete from crm_opportunity_sessions where id = dl.id;
    end if;
  end if;

  -- علامات كل موظف (تثبيت، كتم، غير مقروءة، مسح من عندي).
  insert into chat_user_state as s (organization_id, user_id, session_id, pinned_at, muted, marked_unread, cleared_at)
  select organization_id, user_id, p_keep, pinned_at, muted, marked_unread, cleared_at from chat_user_state where session_id = p_drop
  on conflict (user_id, session_id) do update
     set pinned_at = coalesce(s.pinned_at, excluded.pinned_at),
         muted = s.muted or excluded.muted,
         marked_unread = s.marked_unread or excluded.marked_unread,
         cleared_at = greatest(s.cleared_at, excluded.cleared_at),
         updated_at = now();
  delete from chat_user_state where session_id = p_drop;

  -- حالة الرد الآلي: الأحدث.
  insert into ai_reply_chats as s (session_id, organization_id, state, resumed_at, changed_by, updated_at)
  select p_keep, organization_id, state, resumed_at, changed_by, updated_at from ai_reply_chats where session_id = p_drop
  on conflict (session_id) do update
     set state = excluded.state, resumed_at = excluded.resumed_at, changed_by = excluded.changed_by, updated_at = excluded.updated_at
   where excluded.updated_at > s.updated_at;
  delete from ai_reply_chats where session_id = p_drop;

  -- الرسائل وكل ما بقي.
  perform wa_repoint('public.msg_sessions'::regclass, p_drop, p_keep);
  if exists (select 1 from msg_messages where session_id = p_drop) then raise exception 'لم تنتقل كل الرسائل'; end if;
  delete from msg_sessions where id = p_drop;

  update msg_sessions
     set unread_count = coalesce(k.unread_count, 0) + coalesce(d.unread_count, 0),
         push_name = coalesce(k.push_name, d.push_name),
         profile_pic_url = coalesce(k.profile_pic_url, d.profile_pic_url),
         last_message_at = greatest(k.last_message_at, d.last_message_at),
         last_message_preview = case when d.last_message_at is not null and (k.last_message_at is null or d.last_message_at > k.last_message_at)
                                     then d.last_message_preview else k.last_message_preview end,
         updated_at = now()
   where id = p_keep;
end;
$$;

-- p_take_link = true: السجل الباقي مفصول، ويأخذ ربط السجل الثاني المتصل. false: السجل الثاني قديم ومفصول، تنتقل محادثاته فقط.
create or replace function public.wa_join_numbers(p_org uuid, p_keep uuid, p_drop uuid, p_take_link boolean, p_owner uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  k msg_channel_accounts%rowtype;
  d msg_channel_accounts%rowtype;
  s record;
  v_match uuid;
  v_moved int := 0;
  v_joined int := 0;
  v_meta jsonb;
begin
  if p_keep = p_drop then raise exception 'لا يمكن جمع الرقم مع نفسه'; end if;
  perform 1 from msg_channel_accounts where id in (p_keep, p_drop) and organization_id = p_org order by id for update;
  select * into k from msg_channel_accounts where id = p_keep and organization_id = p_org;
  select * into d from msg_channel_accounts where id = p_drop and organization_id = p_org;
  if k.id is null or d.id is null then raise exception 'أحد الرقمين غير موجود'; end if;
  if k.meta ->> 'phone' is null or k.meta ->> 'phone' is distinct from d.meta ->> 'phone' then raise exception 'السجلّان ليسا لنفس الرقم'; end if;

  for s in select id, external_thread_id, split_part(peer_identifier, '@', 1) as peer from msg_sessions where channel_account_id = p_drop order by created_at, id loop
    -- محادثة نفس الزبون على السجل الباقي: بنفس المعرّف، أو بمعرّفه الثاني (واتساب يعطي بعض الزبائن معرّفاً مخفياً).
    select m.id into v_match
      from msg_sessions m
     where m.channel_account_id = p_keep
       and (m.external_thread_id = s.external_thread_id
            or split_part(m.peer_identifier, '@', 1) = s.peer
            or split_part(m.peer_identifier, '@', 1) in (
                 select regexp_replace(b.identifier, '\D', '', 'g')
                   from crm_contact_points a
                   join crm_contact_points b on b.contact_id = a.contact_id and b.organization_id = a.organization_id and b.channel_type = a.channel_type
                  where a.organization_id = p_org and a.channel_type = 'whatsapp' and regexp_replace(a.identifier, '\D', '', 'g') = s.peer))
     order by (m.external_thread_id = s.external_thread_id) desc, m.last_message_at desc nulls last
     limit 1;
    if v_match is null then
      update msg_sessions set channel_account_id = p_keep where id = s.id;
      v_moved := v_moved + 1;
    else
      perform wa_join_chats(p_org, v_match, s.id);
      v_joined := v_joined + 1;
    end if;
  end loop;

  -- عدّاد الإرسال (حماية الرقم): يُجمع ولا يبدأ من الصفر.
  insert into wa_send_quotas as q (organization_id, channel_account_id, bucket, bucket_key, messages, new_conversations)
  select organization_id, p_keep, bucket, bucket_key, messages, new_conversations from wa_send_quotas where channel_account_id = p_drop
  on conflict (channel_account_id, bucket, bucket_key) do update
     set messages = q.messages + excluded.messages, new_conversations = q.new_conversations + excluded.new_conversations, updated_at = now();
  delete from wa_send_quotas where channel_account_id = p_drop;

  delete from plugin_whatsapp_evolution_instances where channel_account_id = case when p_take_link then p_keep else p_drop end;
  perform wa_repoint('public.msg_channel_accounts'::regclass, p_drop, p_keep);
  update wf_message_log set account_id = p_keep where organization_id = p_org and account_id = p_drop;
  update ai_reply_settings
     set account_ids = (select coalesce(array_agg(distinct case when x = p_drop then p_keep else x end), '{}') from unnest(account_ids) x)
   where organization_id = p_org and p_drop = any (account_ids);

  -- الحملات التي ترسل من أكثر من رقم، وخطوات الأتمتة التي حُدّد فيها الرقم.
  update cmp_campaigns c
     set audience_filter = jsonb_set(c.audience_filter, '{send_from}', (
           select jsonb_agg(x.v order by x.n)
             from (select case when e.v = p_drop::text then p_keep::text else e.v end as v, min(e.n) as n
                     from jsonb_array_elements_text(c.audience_filter -> 'send_from') with ordinality e(v, n) group by 1) x))
   where c.organization_id = p_org and jsonb_typeof(c.audience_filter -> 'send_from') = 'array' and c.audience_filter -> 'send_from' ? p_drop::text;
  update cmp_recipients set variables = variables || jsonb_build_object('account_id', p_keep)
   where organization_id = p_org and variables ->> 'account_id' = p_drop::text and status in ('queued', 'sending');
  update wf_workflows set definition = replace(definition::text, p_drop::text, p_keep::text)::jsonb
   where organization_id = p_org and position(p_drop::text in definition::text) > 0;
  update wf_runs set definition = replace(definition::text, p_drop::text, p_keep::text)::jsonb
   where organization_id = p_org and status in ('running', 'waiting') and position(p_drop::text in definition::text) > 0;

  if exists (select 1 from msg_sessions where channel_account_id = p_drop) then raise exception 'لم تنتقل كل المحادثات'; end if;
  delete from msg_channel_accounts where id = p_drop;

  -- السجل القديم يبقى معروفاً بمعرّفات السجلات التي انضمت إليه (شاشة الربط المفتوحة تسأل بالمعرّف الجديد).
  v_meta := k.meta || jsonb_build_object('joined', coalesce(k.meta -> 'joined', '[]'::jsonb) || coalesce(d.meta -> 'joined', '[]'::jsonb) || to_jsonb(p_drop::text));
  if p_take_link then
    -- ما كُتب أثناء الانقطاع يُقرأ لاحقاً من محرّك الواتساب ويدخل بوقته الأصلي (catch-up.server.ts).
    v_meta := v_meta || jsonb_build_object('catch_up', jsonb_build_object(
      -- انقطاع سابق لم تُقرأ رسائله بعد يبقى ضمن الفترة.
      'from', greatest(least(coalesce(greatest(k.last_inbound_at, k.last_outbound_at), k.last_connected_at, now()) - interval '10 minutes',
                             (k.meta #>> '{catch_up,from}')::timestamptz, (d.meta #>> '{catch_up,from}')::timestamptz), now() - interval '7 days'),
      'to', coalesce(d.last_connected_at, now()) + interval '10 minutes',
      'due', now() + interval '2 minutes',
      'rounds', 0));
    update msg_channel_accounts
       set channel_id = d.channel_id, external_ref = d.external_ref, identifier = d.identifier, status = d.status,
           webhook_configured = d.webhook_configured, provider_meta = d.provider_meta, meta = v_meta,
           owner_user_id = coalesce(p_owner, k.owner_user_id, d.owner_user_id),
           department_id = coalesce(k.department_id, d.department_id),
           health_state = d.health_state, observation_started_at = d.observation_started_at,
           observation_hours = d.observation_hours, observation_source = d.observation_source,
           send_paused_at = coalesce(d.send_paused_at, k.send_paused_at),
           provider_error_count = d.provider_error_count, last_provider_error = d.last_provider_error,
           last_connected_at = greatest(k.last_connected_at, d.last_connected_at),
           last_inbound_at = greatest(k.last_inbound_at, d.last_inbound_at),
           last_outbound_at = greatest(k.last_outbound_at, d.last_outbound_at),
           last_webhook_at = greatest(k.last_webhook_at, d.last_webhook_at),
           last_relinked_at = now(), updated_at = now()
     where id = p_keep;
  else
    update msg_channel_accounts set meta = v_meta, updated_at = now() where id = p_keep;
  end if;

  return jsonb_build_object('chats_moved', v_moved, 'chats_joined', v_joined);
end;
$$;

revoke all on function public.wa_repoint(regclass, uuid, uuid, regclass[]), public.wa_join_chats(uuid, uuid, uuid), public.wa_join_numbers(uuid, uuid, uuid, boolean, uuid) from public, anon, authenticated;
grant execute on function public.wa_join_chats(uuid, uuid, uuid), public.wa_join_numbers(uuid, uuid, uuid, boolean, uuid) to service_role;

-- حد الأرقام بالاشتراك: الرقم المحذوف لا يُحسب. باقي الدالة كما هي.
create or replace function public.billing_check_row_limit() returns trigger language plpgsql security invoker set search_path=public as $$
declare k text;max_value integer;current_value bigint;new_active boolean:=true;old_active boolean:=false;s record;
begin
 case TG_TABLE_NAME
 when 'org_memberships' then k='seats';new_active=new.is_active;if TG_OP='UPDATE' then old_active=old.is_active;end if;
 when 'wf_workflows' then k='active_workflows';new_active=new.is_active;if TG_OP='UPDATE' then old_active=old.is_active;end if;
 when 'cmp_campaigns' then k='active_campaigns';new_active=new.status in ('scheduled','running');if TG_OP='UPDATE' then old_active=old.status in ('scheduled','running');end if;
 when 'msg_channel_accounts' then k='whatsapp_accounts';old_active=TG_OP='UPDATE';
 when 'crm_leads' then k='leads';old_active=TG_OP='UPDATE';
 when 'crm_contacts' then k='contacts';old_active=TG_OP='UPDATE';
 when 'opp_opportunities' then k='opportunities';old_active=TG_OP='UPDATE';
 end case;
 if not new_active or old_active then return new;end if;
 perform pg_advisory_xact_lock(hashtextextended(new.organization_id::text,0));
 select * into s from billing_subscriptions where organization_id=new.organization_id;
 if found and (s.status not in ('active','trialing') or (s.current_period_end is not null and s.current_period_end<=now()) or (s.status='trialing' and (s.trial_ends_at is null or s.trial_ends_at<=now()))) then raise exception 'اشتراك المؤسسة غير فعّال؛ تواصل مع الإدارة';end if;
 select limit_value into max_value from billing_get_effective_limits(new.organization_id) where limit_key=k;
 if max_value is null or max_value=-1 then return new;end if;
 if TG_TABLE_NAME in ('org_memberships','wf_workflows') then execute format('select count(*) from public.%I where organization_id=$1 and is_active',TG_TABLE_NAME) into current_value using new.organization_id;
 elsif TG_TABLE_NAME='cmp_campaigns' then select count(*) into current_value from cmp_campaigns where organization_id=new.organization_id and status in ('scheduled','running');
 elsif TG_TABLE_NAME='msg_channel_accounts' then select count(*) into current_value from msg_channel_accounts where organization_id=new.organization_id and status<>'removed';
 else execute format('select count(*) from public.%I where organization_id=$1',TG_TABLE_NAME) into current_value using new.organization_id;end if;
 if current_value>=max_value then raise exception 'تم الوصول إلى الحد الأقصى للاشتراك: %',k;end if;
 return new;
end $$;

notify pgrst, 'reload schema';
