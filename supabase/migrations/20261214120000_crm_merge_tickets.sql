-- دمج تذكرتين لنفس العميل (مثلاً عميل راسلنا بمعرّف مخفي من واتساب فانفتحت له جهة اتصال وتذكرة ثانية).
-- تبقى التذكرة p_keep، وتنتقل إليها محادثات التذكرة p_drop وأرقامها وكل ما يرتبط بجهة اتصالها، ثم تُؤرشف p_drop
-- وتُحذف جهة اتصالها الفارغة. كله بعملية واحدة (يتراجع كاملاً عند أي خطأ). آمن لإعادة التشغيل.
-- تُستدعى من السيرفر فقط (service_role).
create or replace function public.crm_merge_tickets(p_org uuid, p_keep uuid, p_drop uuid, p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_keep record;
  v_drop record;
  r record;
  rr record;
  v_sessions int := 0;
  v_points int := 0;
begin
  if p_keep = p_drop then raise exception 'لا يمكن دمج التذكرة مع نفسها'; end if;
  select * into v_keep from opp_opportunities where id = p_keep and organization_id = p_org and deleted_at is null for update;
  select * into v_drop from opp_opportunities where id = p_drop and organization_id = p_org and deleted_at is null for update;
  if v_keep.id is null or v_drop.id is null then raise exception 'إحدى التذكرتين غير موجودة'; end if;

  -- المحادثات: تنتقل لتذكرة الإبقاء (ما لم تكن مربوطة بها أصلاً).
  update crm_opportunity_sessions l set opportunity_id = p_keep
   where l.opportunity_id = p_drop and l.organization_id = p_org
     and not exists (select 1 from crm_opportunity_sessions k where k.opportunity_id = p_keep and k.session_ref = l.session_ref);
  get diagnostics v_sessions = row_count;
  delete from crm_opportunity_sessions where opportunity_id = p_drop and organization_id = p_org;

  -- كل ما يشير لتذكرة المحذوفة (ملاحظات، مهام، ملفات...) ينتقل لتذكرة الإبقاء.
  for r in
    select c.conrelid::regclass as tbl, a.attname as col
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
     where c.contype = 'f' and array_length(c.conkey, 1) = 1
       and c.confrelid = 'public.opp_opportunities'::regclass
       and c.conrelid not in ('public.crm_opportunity_sessions'::regclass, 'public.opp_opportunities'::regclass)
  loop
    begin
      execute format('update %s set %I = $1 where %I = $2', r.tbl, r.col, r.col) using p_keep, p_drop;
    exception when unique_violation or foreign_key_violation or check_violation then
      -- صف يتعارض مع موجود: ننقل الباقي صفاً صفاً بدل أن نخسر الكل.
      for rr in execute format('select ctid as rid from %s where %I = $1', r.tbl, r.col) using p_drop loop
        begin
          execute format('update %s set %I = $1 where ctid = $2', r.tbl, r.col) using p_keep, rr.rid;
        exception when unique_violation or foreign_key_violation or check_violation then null;
        end;
      end loop;
    end;
  end loop;

  -- جهة الاتصال: أرقامها وكل ما يرتبط بها ينتقل لجهة اتصال تذكرة الإبقاء.
  if v_drop.contact_id is not null and v_keep.contact_id is not null and v_drop.contact_id <> v_keep.contact_id then
    update crm_contact_points p set contact_id = v_keep.contact_id, is_primary = false
     where p.contact_id = v_drop.contact_id and p.organization_id = p_org
       and not exists (select 1 from crm_contact_points k where k.contact_id = v_keep.contact_id and k.channel_type = p.channel_type and k.identifier = p.identifier);
    get diagnostics v_points = row_count;
    delete from crm_contact_points where contact_id = v_drop.contact_id and organization_id = p_org;

    for r in
      select c.conrelid::regclass as tbl, a.attname as col
        from pg_constraint c
        join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
       where c.contype = 'f' and array_length(c.conkey, 1) = 1
         and c.confrelid = 'public.crm_contacts'::regclass
         and c.conrelid <> 'public.crm_contact_points'::regclass
    loop
      begin
        execute format('update %s set %I = $1 where %I = $2', r.tbl, r.col, r.col) using v_keep.contact_id, v_drop.contact_id;
      exception when unique_violation or foreign_key_violation or check_violation then
        for rr in execute format('select ctid as rid from %s where %I = $1', r.tbl, r.col) using v_drop.contact_id loop
          begin
            execute format('update %s set %I = $1 where ctid = $2', r.tbl, r.col) using v_keep.contact_id, rr.rid;
          exception when unique_violation or foreign_key_violation or check_violation then null;
          end;
        end loop;
      end;
    end loop;

    -- صورة العميل: إن لم تكن لجهة الإبقاء.
    update crm_contacts k set avatar_url = d.avatar_url
      from crm_contacts d
     where k.id = v_keep.contact_id and d.id = v_drop.contact_id and k.avatar_url is null and d.avatar_url is not null;

    begin
      delete from crm_contacts where id = v_drop.contact_id and organization_id = p_org;
    exception when foreign_key_violation then null;
    end;
  end if;

  -- أرشفة التذكرة المدموجة (تبقى بالأرشيف وتُسترجع منه).
  update opp_opportunities set deleted_at = now(), deleted_by = p_actor where id = p_drop and organization_id = p_org;

  return jsonb_build_object('sessions_moved', v_sessions, 'numbers_moved', v_points);
end;
$$;

revoke all on function public.crm_merge_tickets(uuid, uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.crm_merge_tickets(uuid, uuid, uuid, uuid) to service_role;
