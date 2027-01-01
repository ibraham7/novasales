-- بصمة بنية القاعدة: جداول وصلاحيات وسياسات ودوال ومشغّلات وفهارس. يجب أن تتطابق بين القديمة والجديدة.
set timezone to 'UTC'; set search_path to '';
with ns as (
  select oid, nspname from pg_catalog.pg_namespace where nspname = any (string_to_array(:'schemas', ','))
), rel as (
  select c.*, ns.nspname from pg_catalog.pg_class c join ns on ns.oid = c.relnamespace where c.relkind in ('r','p','v','m','S')
), acl as (
  select 'schema '||ns.nspname as obj, coalesce(n.nspacl, acldefault('n', n.nspowner)) as a from ns join pg_catalog.pg_namespace n on n.oid = ns.oid
  union all select 'rel '||nspname||'.'||relname, coalesce(relacl, acldefault(case when relkind='S' then 's'::"char" else 'r' end, relowner)) from rel
  union all select 'fn '||p.oid::regprocedure::text, coalesce(p.proacl, acldefault('f', p.proowner)) from pg_catalog.pg_proc p join ns on ns.oid = p.pronamespace
)
select line from (
  select 'acl '||obj||' '||case when x.grantee = 0 then 'PUBLIC' else r.rolname end||' '||string_agg(x.privilege_type, ',' order by x.privilege_type) as line
    from acl cross join lateral aclexplode(a) x left join pg_catalog.pg_roles r on r.oid = x.grantee
    where x.grantee = 0 or r.rolname in ('anon','authenticated','service_role') group by obj, x.grantee, r.rolname
  union all select 'rel '||nspname||'.'||relname||' '||relkind::text||' rls='||relrowsecurity||' force='||relforcerowsecurity from rel
  union all select 'col '||rel.nspname||'.'||rel.relname||'.'||a.attname||' '||format_type(a.atttypid,a.atttypmod)||' nn='||a.attnotnull||' def='||coalesce(pg_get_expr(d.adbin,d.adrelid),'-')
    from rel join pg_catalog.pg_attribute a on a.attrelid = rel.oid and a.attnum > 0 and not a.attisdropped left join pg_catalog.pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum where relkind <> 'S'
  union all select 'policy '||schemaname||'.'||tablename||' '||policyname||' '||cmd||' '||roles::text||' '||md5(coalesce(qual,'')||'|'||coalesce(with_check,'')) from pg_catalog.pg_policies where schemaname in (select nspname from ns)
  union all select 'fn '||p.oid::regprocedure::text||' '||p.prosecdef||' '||md5(replace(pg_get_functiondef(p.oid), :'oldhost', :'newhost')) from pg_catalog.pg_proc p join ns on ns.oid = p.pronamespace where p.prokind in ('f','p')
  union all select 'trg '||tgrelid::regclass::text||' '||tgenabled::text||' '||pg_get_triggerdef(t.oid) from pg_catalog.pg_trigger t join pg_catalog.pg_class c on c.oid = t.tgrelid
    where not tgisinternal and (c.relnamespace in (select oid from ns) or t.tgname = 'on_auth_user_created')
  union all select 'idx '||pg_get_indexdef(i.indexrelid)||' valid='||i.indisvalid from pg_catalog.pg_index i join rel on rel.oid = i.indrelid
  union all select 'con '||conrelid::regclass::text||' '||conname||' '||pg_get_constraintdef(k.oid)||' '||convalidated from pg_catalog.pg_constraint k join ns on ns.oid = k.connamespace where conrelid <> 0
  union all select 'ext '||extname from pg_catalog.pg_extension where extname in (select unnest(string_to_array(:'extensions', ',')))
) z order by line collate "C";
