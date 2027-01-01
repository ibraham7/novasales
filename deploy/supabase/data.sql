-- لكل جدول: عدد الصفوف وبصمة المحتوى (بعد توحيد عنوان الملفات القديم والجديد).
set timezone to 'UTC'; set extra_float_digits to 1;
select format($q$select %L || ' rows=' || count(*) || ' hash=' || coalesce(sum(hashtextextended(replace(t::text, %L, %L), 0)::numeric), 0) from %I.%I t$q$,
  n.nspname || '.' || c.relname, :'oldhost', :'newhost', n.nspname, c.relname)
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where c.relkind = 'r' and n.nspname = any (string_to_array(:'schemas', ',')) order by n.nspname, c.relname
\gexec
select 'auth.users rows=' || count(*) || ' hash=' || coalesce(sum(hashtextextended(concat_ws('|', id, email, encrypted_password, email_confirmed_at, banned_until, raw_user_meta_data, raw_app_meta_data, created_at), 0)::numeric), 0) from auth.users;
select 'auth.identities rows=' || count(*) || ' hash=' || coalesce(sum(hashtextextended(concat_ws('|', id, user_id, provider, provider_id, identity_data), 0)::numeric), 0) from auth.identities;
select 'sequence ' || schemaname || '.' || sequencename || ' ' || coalesce(last_value::text, '-') from pg_sequences where schemaname = any (string_to_array(:'schemas', ',')) order by 1;
