-- دوام يعبر منتصف الليل + مواعيد تعبر منتصف الليل داخل الوردية الليلية. تشمل ما في 20261129120000 (آمن لإعادة التشغيل).
-- 1) يُسمح بأن تكون نهاية الدوام قبل بدايته (تساوي البداية ممنوعة إلا 00:00 → 00:00 = اليوم كله).
do $$
declare _c record;
begin
  for _c in
    select c.conname, c.conrelid::regclass as tbl
    from pg_constraint c
    where c.contype = 'c'
      and ((c.conrelid = 'public.cal_settings'::regclass and pg_get_constraintdef(c.oid) like '%work_end%work_start%')
        or (c.conrelid = 'public.cal_availability'::regclass and pg_get_constraintdef(c.oid) like '%end_time%start_time%'))
  loop
    execute format('alter table %s drop constraint %I', _c.tbl, _c.conname);
  end loop;
end $$;
alter table public.cal_settings drop constraint if exists cal_settings_work_hours_check;
alter table public.cal_settings add constraint cal_settings_work_hours_check check (work_end <> work_start or work_end = '00:00');
alter table public.cal_availability drop constraint if exists cal_availability_hours_check;
alter table public.cal_availability add constraint cal_availability_hours_check check (end_time <> start_time or end_time = '00:00');

-- فحص الدوام عند كتابة الموعد.
create or replace function public.cal_meetings_before_write() returns trigger language plpgsql security definer set search_path = public as $$
declare
  _enabled boolean; _tz text; _ls timestamp; _le timestamp; _dow int; _si interval; _ei interval; _from interval; _to interval;
  _has boolean; _time_changed boolean; _final boolean; _p int; _tail interval; _own interval; _crossing boolean;
begin
  if TG_OP = 'INSERT' then
    select cal_enabled into _enabled from public.cal_settings where organization_id = NEW.organization_id;
    if _enabled is not true then raise exception 'CAL_DISABLED'; end if;
    if NEW.status not in ('booked','confirmed') then raise exception 'CAL_BAD_STATUS'; end if;
    _time_changed := true;
  else
    NEW.organization_id := OLD.organization_id; NEW.created_by := OLD.created_by; NEW.created_at := OLD.created_at;
    NEW.updated_at := now();
    _final := OLD.status in ('completed','cancelled','no_show');
    _time_changed := NEW.starts_at <> OLD.starts_at or NEW.ends_at <> OLD.ends_at or NEW.owner_user_id <> OLD.owner_user_id;
    if NEW.status is distinct from OLD.status and not (
      (OLD.status = 'booked' and NEW.status in ('confirmed','in_progress','completed','cancelled','no_show')) or
      (OLD.status = 'confirmed' and NEW.status in ('booked','in_progress','completed','cancelled','no_show')) or
      (OLD.status = 'in_progress' and NEW.status in ('completed','cancelled'))) then
      raise exception 'CAL_BAD_TRANSITION';
    end if;
    if _final and (_time_changed or NEW.meeting_type_id is distinct from OLD.meeting_type_id) then raise exception 'CAL_FINAL_STATUS'; end if;
  end if;
  if NEW.status = 'completed' and (TG_OP = 'INSERT' or OLD.status <> 'completed') then NEW.completed_at := now(); end if;

  -- كل الروابط تتبع نفس المؤسسة.
  if NEW.contact_id is not null and (TG_OP = 'INSERT' or NEW.contact_id is distinct from OLD.contact_id)
     and not exists (select 1 from public.crm_contacts where id = NEW.contact_id and organization_id = NEW.organization_id) then raise exception 'CAL_CROSS_ORG'; end if;
  if NEW.lead_id is not null and (TG_OP = 'INSERT' or NEW.lead_id is distinct from OLD.lead_id)
     and not exists (select 1 from public.crm_leads where id = NEW.lead_id and organization_id = NEW.organization_id) then raise exception 'CAL_CROSS_ORG'; end if;
  if NEW.opportunity_id is not null and (TG_OP = 'INSERT' or NEW.opportunity_id is distinct from OLD.opportunity_id)
     and not exists (select 1 from public.opp_opportunities where id = NEW.opportunity_id and organization_id = NEW.organization_id) then raise exception 'CAL_CROSS_ORG'; end if;
  if NEW.meeting_type_id is not null and (TG_OP = 'INSERT' or NEW.meeting_type_id is distinct from OLD.meeting_type_id)
     and not exists (select 1 from public.cal_meeting_types where id = NEW.meeting_type_id and organization_id = NEW.organization_id) then raise exception 'CAL_CROSS_ORG'; end if;

  if NEW.status in ('cancelled','no_show','completed') then return NEW; end if;
  if TG_OP = 'UPDATE' and not _time_changed and OLD.status in ('booked','confirmed','in_progress') then return NEW; end if;

  -- المندوب عضو فعّال في المؤسسة.
  if not exists (select 1 from public.org_memberships where organization_id = NEW.organization_id and user_id = NEW.owner_user_id and is_active) then
    raise exception 'CAL_BAD_OWNER';
  end if;
  -- لا موعدين متداخلين للشخص نفسه عبر كل المؤسسات (الرسالة عامة). القيد cal_meetings_owner_no_overlap شبكة أمان للسباقات.
  if exists (select 1 from public.cal_meetings m where m.owner_user_id = NEW.owner_user_id and m.id is distinct from NEW.id
             and m.status in ('booked','confirmed','in_progress','completed') and tstzrange(m.starts_at, m.ends_at) && tstzrange(NEW.starts_at, NEW.ends_at)) then
    raise exception 'CAL_OWNER_BUSY';
  end if;
  -- المندوب مشارك في موعد آخر بنفس الوقت (موعد مع المدير مثلاً).
  if exists (select 1 from public.cal_meeting_attendees a join public.cal_meetings m on m.id = a.meeting_id
             where a.user_id = NEW.owner_user_id and m.id is distinct from NEW.id
               and m.status in ('booked','confirmed','in_progress','completed') and tstzrange(m.starts_at, m.ends_at) && tstzrange(NEW.starts_at, NEW.ends_at)) then
    raise exception 'CAL_OWNER_BUSY';
  end if;
  -- عند تغيير الوقت: كل مشارك في هذا الموعد يجب أن يكون متاحاً.
  if TG_OP = 'UPDATE' and exists (select 1 from public.cal_meeting_attendees a where a.meeting_id = NEW.id
                                  and public.cal_person_busy(a.user_id, NEW.starts_at, NEW.ends_at, NEW.id)) then
    raise exception 'CAL_ATTENDEE_BUSY';
  end if;

  -- الدوام والاستراحة والإجازة بتوقيت المندوب/المؤسسة.
  _tz := public.cal_effective_tz(NEW.organization_id, NEW.owner_user_id);
  _ls := NEW.starts_at at time zone _tz; _le := NEW.ends_at at time zone _tz;
  -- موعد يعبر منتصف الليل مسموح داخل وردية ليلية فقط (يُفحص أدناه)؛ غير ذلك يجب أن ينتهي عند منتصف الليل بالضبط.
  _crossing := _le::date > _ls::date and not (_le::date = _ls::date + 1 and _le::time = '00:00');
  _dow := extract(dow from _ls)::int;
  _si := _ls::time - time '00:00';
  _ei := case when _le::date > _ls::date then interval '24 hours' else _le::time - time '00:00' end;
  if exists (select 1 from public.cal_time_off t where t.organization_id = NEW.organization_id and t.user_id = NEW.owner_user_id and _ls::date between t.starts_on and t.ends_on) then
    raise exception 'CAL_TIME_OFF';
  end if;
  select exists (select 1 from public.cal_availability a where a.organization_id = NEW.organization_id and a.user_id = NEW.owner_user_id) into _has;
  _p := (_dow + 6) % 7;
  -- وردية تعبر منتصف الليل (نهايتها قبل بدايتها): في يومها تغطي من البداية حتى منتصف الليل، وصباح اليوم التالي يغطيه ذيلها.
  if _has then
    select a.start_time - time '00:00', case when a.end_time = '00:00' or a.end_time < a.start_time then interval '24 hours' else a.end_time - time '00:00' end into _from, _to
      from public.cal_availability a where a.organization_id = NEW.organization_id and a.user_id = NEW.owner_user_id and a.weekday = _dow;
    select a.end_time - time '00:00' into _tail
      from public.cal_availability a where a.organization_id = NEW.organization_id and a.user_id = NEW.owner_user_id and a.weekday = _p and a.end_time < a.start_time and a.end_time <> '00:00';
    select a.end_time - time '00:00' into _own
      from public.cal_availability a where a.organization_id = NEW.organization_id and a.user_id = NEW.owner_user_id and a.weekday = _dow and a.end_time < a.start_time and a.end_time <> '00:00';
    if _from is null and _tail is null then raise exception 'CAL_OFF_DAY'; end if;
  else
    select s.work_start - time '00:00', case when s.work_end = '00:00' or s.work_end < s.work_start then interval '24 hours' else s.work_end - time '00:00' end into _from, _to
      from public.cal_settings s where s.organization_id = NEW.organization_id and _dow = any (s.working_days);
    select s.work_end - time '00:00' into _tail
      from public.cal_settings s where s.organization_id = NEW.organization_id and _p = any (s.working_days) and s.work_end < s.work_start and s.work_end <> '00:00';
    select s.work_end - time '00:00' into _own
      from public.cal_settings s where s.organization_id = NEW.organization_id and _dow = any (s.working_days) and s.work_end < s.work_start and s.work_end <> '00:00';
    if _from is null and _tail is null then raise exception 'CAL_CLOSED_DAY'; end if;
  end if;
  if _crossing then
    if not (_from is not null and _own is not null and _si >= _from and (_le::time - time '00:00') <= _own) then raise exception 'CAL_OUTSIDE_HOURS'; end if;
  elsif not ((_from is not null and _si >= _from and _ei <= _to) or (_tail is not null and _ei <= _tail)) then raise exception 'CAL_OUTSIDE_HOURS'; end if;
  if exists (select 1 from public.cal_breaks b where b.organization_id = NEW.organization_id and b.user_id = NEW.owner_user_id and b.weekday = _dow
             and (b.start_time - time '00:00') < _ei and (b.end_time - time '00:00') > _si) then
    raise exception 'CAL_ON_BREAK';
  end if;
  return NEW;
end $$;
