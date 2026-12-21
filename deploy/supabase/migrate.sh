#!/usr/bin/env bash
# ينسخ القاعدة القديمة إلى الجديدة ثم يقارن. من القديمة قراءة فقط. يتكرر بأمان: كل مرة يبدأ من نسخة جديدة.
#   ./migrate.sh           تجربة والموقع شغال (قد يختلف محتوى جداول تغيّرت أثناء النسخ)
#   ./migrate.sh --final   والموقع متوقف: يجب أن يتطابق كل شيء
. "$(dirname "$0")/lib.sh"
FINAL=0; [ "${1:-}" = "--final" ] && FINAL=1
[ -f .env ] || die "شغّل setup.sh أولاً"
OLD_URL="$(envget "$APP_ENV" SUPABASE_URL)"; OLD_URL="${OLD_URL%/}"; OLD_KEY="$(envget "$APP_ENV" SUPABASE_SERVICE_ROLE_KEY)"
NEW_URL="$(envget .env PUBLIC_URL)"; NEW_KEY="$(envget .env SERVICE_ROLE_KEY)"
[ -n "$OLD_URL" ] && [ -n "$OLD_KEY" ] || die "SUPABASE_URL أو المفتاح غير موجود في $APP_ENV"
# أهم حماية: بعد التحويل يصبح الموقع على الجديدة، والنسخ فوقها يمسح بيانات حقيقية.
[ "$OLD_URL" != "$NEW_URL" ] || die "الموقع يعمل على القاعدة الجديدة أصلاً. النسخ الآن يمسح بياناتها، فتوقفت."
oldhost="${OLD_URL#*://}"; newhost="${NEW_URL#*://}"
if [ ! -f old-db.env ]; then
  ref="${oldhost%%.*}"
  read -r -s -p "كلمة سر قاعدة Supabase القديمة (لن تظهر): " pw; echo
  pw="$(printf '%s' "$pw" | od -An -v -tx1 | tr -d ' \n' | sed 's/../%&/g')"
  umask 077; ok=0
  for h in aws-0-eu-west-1 aws-1-eu-west-1; do
    echo "OLD_DB_URL=postgresql://postgres.$ref:$pw@$h.pooler.supabase.com:5432/postgres?sslmode=require&connect_timeout=15" > old-db.env
    if oldsql -At -c 'select 1' >/dev/null 2>work.err; then ok=1; break; fi
  done
  if [ "$ok" = 0 ]; then rm -f old-db.env; sed -E 's#://[^@]*@#://***@#g' work.err | tail -n 2; rm -f work.err; die "لم أستطع الاتصال. تأكد من كلمة السر."; fi
  rm -f work.err; unset pw
fi
umask 077; mkdir -p work
start=$(date +%s)

echo "1/6 قراءة البنية من القديمة..."
schemas="$(oldsql -At -c "select string_agg(nspname, ',' order by nspname) from pg_namespace n where nspname !~ '^(pg_|_)' and nspname not in ('information_schema','auth','storage','realtime','extensions','graphql','graphql_public','vault','net','cron','pgbouncer','pgmq','pgsodium','pgsodium_masks','supabase_functions','supabase_migrations') and not exists (select 1 from pg_depend d where d.classid = 'pg_namespace'::regclass and d.objid = n.oid and d.deptype = 'e')")"
[ -n "$schemas" ] || die "لم أجد جداول التطبيق"
extensions="$(oldsql -At -c "select string_agg(extname, ',' order by extname) from pg_extension e join pg_namespace n on n.oid = e.extnamespace where n.nspname in ('extensions','public')")"
echo "   أقسام: $schemas | إضافات: $extensions"
args=""; for s in ${schemas//,/ }; do args="$args --schema=$s"; done
olddb "pg_dump \"\$OLD_DB_URL\" --no-owner $args" > work/app.raw.sql
# الجداول الداخلية: الأعمدة المشتركة بين النسختين فقط (نسخة Supabase السحابية قد تكون أحدث).
cols() { echo "select string_agg(quote_ident(column_name), ',' order by column_name) from information_schema.columns where table_schema='$1' and table_name='$2' and is_generated='NEVER'"; }
: > work/system.sql
for t in auth.users auth.identities storage.buckets; do
  o="$(oldsql -At -c "$(cols "${t%.*}" "${t#*.}")" | tr , '\n' | LC_ALL=C sort)"; n="$(newsql -At -c "$(cols "${t%.*}" "${t#*.}")" | tr , '\n' | LC_ALL=C sort)"
  both="$(LC_ALL=C comm -12 <(echo "$o") <(echo "$n") | paste -sd,)"; only="$(LC_ALL=C comm -23 <(echo "$o") <(echo "$n") | paste -sd,)"
  [ -n "$both" ] || die "لا أعمدة مشتركة في $t"
  [ -z "$only" ] || echo "   ملاحظة: أعمدة في القديمة فقط ولم تُنقل ($t): $only"
  { echo "copy $t ($both) from stdin;"; oldsql -c "copy (select $both from $t) to stdout"; echo '\.'; } >> work/system.sql
done

POLICIES="select format('create policy %I on %I.%I as %s for %s to %s', policyname, schemaname, tablename, permissive, cmd, (select string_agg(quote_ident(r), ', ') from unnest(roles) r)) || coalesce(' using (' || qual || ')', '') || coalesce(' with check (' || with_check || ')', '') || ';' from pg_policies where schemaname in ('realtime','storage') order by 1"

echo "2/6 تجهيز ملف الاسترجاع..."
sed -e "s/^CREATE SCHEMA \([^;]*\);/CREATE SCHEMA IF NOT EXISTS \1;/" -e '/^ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin/d' -e '/^\\\(un\)\?restrict /d' -e "s/${oldhost//./\\.}/$newhost/g" work/app.raw.sql > work/app.sql
{
  echo "set session_replication_role = replica;"
  for e in ${extensions//,/ }; do echo "create extension if not exists \"$e\" with schema extensions;"; done
  for s in ${schemas//,/ }; do echo "drop schema if exists \"$s\" cascade;"; done
  # الجداول التابعة لها (الجلسات وغيرها) تُفرَّغ معها. أقسام التطبيق حُذفت قبلها.
  echo "truncate auth.users cascade;"
  # المجلدات: نُبقي الملفات التي نُسخت سابقاً ونضيف الناقص فقط.
  echo "delete from storage.buckets b where not exists (select 1 from storage.objects o where o.bucket_id = b.id);"
  echo "alter table storage.buckets disable trigger user;"
  sed '/^copy storage\.buckets /,/^\\\.$/d' work/system.sql
  c="$(grep -m1 '^copy storage\.buckets ' work/system.sql | sed -E 's/^copy storage\.buckets \((.*)\) from stdin;$/\1/')"
  echo "create temp table b_in (like storage.buckets);"
  echo "copy b_in ($c) from stdin;"; sed -n '/^copy storage\.buckets /,/^\\\.$/p' work/system.sql | sed 1d
  echo "insert into storage.buckets ($c) select $c from b_in on conflict (id) do update set $(echo "$c" | tr , '\n' | grep -vx 'id' | sed 's/.*/& = excluded.&/' | paste -sd,);"
  echo "alter table storage.buckets enable trigger user;"
  echo "grant create on database postgres to postgres;"
  # نفس الصلاحية الأولية التي يفترضها pg_dump للقسم public.
  echo "create schema if not exists public; grant usage on schema public to public;"
  echo "alter schema public owner to postgres;"
  echo "set role postgres;"
  cat work/app.sql
  echo "reset role; reset search_path;"
  echo "alter schema public owner to pg_database_owner;"
  echo "drop trigger if exists on_auth_user_created on auth.users;"
  # سياسات التطبيق على الأقسام الداخلية (الرسائل الفورية والملفات).
  newsql -At -c "select format('drop policy if exists %I on %I.%I;', policyname, schemaname, tablename) from pg_policies where schemaname in ('realtime','storage')"
  oldsql -At -c "$POLICIES"
  oldsql -At -c "select pg_get_triggerdef(oid) || ';' from pg_trigger where tgrelid = 'auth.users'::regclass and not tgisinternal"
  echo "set session_replication_role = origin;"
  echo "notify pgrst, 'reload schema';"
} > work/restore.sql

echo "3/6 استرجاع في الجديدة..."
newsql --single-transaction -f - < work/restore.sql > work/restore.log 2>&1 || { grep -m3 -E 'ERROR|FATAL' work/restore.log; die "فشل الاسترجاع، ولم يتغيّر شيء في الجديدة"; }
newsql -c "analyze" >/dev/null 2>&1 || true

echo "4/6 مقارنة البنية والصلاحيات..."
v=(-v schemas="$schemas" -v extensions="$extensions" -v oldhost="$oldhost" -v newhost="$newhost" -At -f -)
oldsql "${v[@]}" < fingerprint.sql > work/shape-old.txt; newsql "${v[@]}" < fingerprint.sql > work/shape-new.txt
oldsql -At -c "$POLICIES" >> work/shape-old.txt; newsql -At -c "$POLICIES" >> work/shape-new.txt
if ! diff work/shape-old.txt work/shape-new.txt > work/shape.diff; then head -n 20 work/shape.diff | cut -c1-220; die "البنية مختلفة ($(grep -c '^[<>]' work/shape.diff) سطر). لا تحوّل الموقع."; fi
echo "   ✅ متطابقة ($(wc -l < work/shape-old.txt) عنصر)"

echo "5/6 مقارنة البيانات..."
oldsql "${v[@]}" < data.sql > work/data-old.txt; newsql "${v[@]}" < data.sql > work/data-new.txt
if diff work/data-old.txt work/data-new.txt > work/data.diff; then echo "   ✅ متطابقة ($(wc -l < work/data-old.txt) جدول، ومحتواها)"
elif [ "$FINAL" = 1 ]; then head -n 20 work/data.diff; die "البيانات مختلفة. لا تحوّل الموقع."
else echo "   جداول تغيّرت أثناء التجربة (طبيعي لأن الموقع شغال):"; grep '^<' work/data.diff | awk '{print "   -",$2,$3}'; fi

echo "6/6 الملفات..."
fq="copy (select json_build_object('bucket', bucket_id, 'name', name, 'size', (metadata->>'size')::bigint, 'type', metadata->>'mimetype', 'cache', metadata->>'cacheControl')::text from storage.objects where name not like '%.emptyFolderPlaceholder' order by 1) to stdout with (format csv, quote e'\x01', delimiter e'\x02')"
oldsql -c "$fq" > work/files-old.ndjson; newsql -c "$fq" > work/files-new.ndjson
printf 'OLD_URL=%s\nOLD_KEY=%s\nNEW_URL=http://storage:5000\nNEW_KEY=%s\n' "$OLD_URL" "$OLD_KEY" "$NEW_KEY" > work/files.env
docker run --rm --network novasales-db_default --env-file work/files.env -v "$PWD/files.mjs:/files.mjs:ro" -v "$PWD/work:/work:ro" node:24-bookworm-slim node /files.mjs || { rm -f work/files.env; die "بعض الملفات لم تُنسخ. أعد الأمر، يكمل من حيث وقف."; }
rm -f work/files.env
newsql -c "$fq" > work/files-new.ndjson
sz() { sed -E 's/, "type".*//' "$1" | sed -E 's/"type".*//' | LC_ALL=C sort; }
miss="$(LC_ALL=C comm -23 <(sz work/files-old.ndjson) <(sz work/files-new.ndjson) | wc -l)"
[ "$miss" = 0 ] || die "$miss ملف ناقص"
echo "   ✅ كل الملفات موجودة وبنفس الحجم ($(wc -l < work/files-old.ndjson))"
rm -f work/app.raw.sql work/app.sql work/system.sql work/restore.sql
echo "✅ تم خلال $(( $(date +%s) - start )) ثانية. الموقع لم يتغيّر."
