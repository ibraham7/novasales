#!/usr/bin/env bash
# فحص بعد النقل: يقارن إعدادات القديمة والجديدة ويعرض الأخطاء الحقيقية. قراءة فقط.
. "$(dirname "$0")/lib.sh"
# فحص فقط: يكمل حتى لو فشل جزء.
set +e +o pipefail
same() { if diff "$1" "$2" > work/check.diff; then echo "   ✅ متطابقة"; else sed 's/^/   /' work/check.diff; fi; }
mkdir -p work
bak="$APP_ENV.before-db-move"; NEW_URL="$(envget .env PUBLIC_URL)"; anon="$(envget .env ANON_KEY)"
q="select 'role '||coalesce(r.rolname,'*')||' '||array_to_string(s.setconfig,' ') from pg_db_role_setting s left join pg_roles r on r.oid=s.setrole where coalesce(r.rolname,'*') in ('*','anon','authenticated','service_role','authenticator','postgres')
union all select 'db '||datcollate||' '||datctype from pg_database where datname='postgres'
union all select 'tz '||current_setting('TimeZone')
union all select 'auth trigger '||tgname from pg_trigger where tgrelid in ('auth.users'::regclass,'auth.identities'::regclass) and not tgisinternal
union all select 'publication '||p.pubname||' '||coalesce(t.schemaname||'.'||t.tablename,'-') from pg_publication p left join pg_publication_tables t on t.pubname=p.pubname where p.pubname not like 'supabase_realtime_messages%'
union all select 'bucket '||id||' public='||public||' limit='||coalesce(file_size_limit::text,'-')||' types='||coalesce(array_to_string(allowed_mime_types,','),'-') from storage.buckets
order by 1"
echo "1) إعدادات القاعدة (< القديمة  > الجديدة):"
if [ -f old-db.env ]; then same <(oldsql -At -c "$q") <(newsql -At -c "$q"); else echo "   (old-db.env محذوف، تخطيت)"; fi
echo "2) إعدادات الدخول (< القديمة  > الجديدة):"
if [ -f "$bak" ]; then
  o="$(envget "$bak" SUPABASE_URL)"; ok="$(envget "$bak" SUPABASE_PUBLISHABLE_KEY)"
  flat() { tr -d ' \n' | sed 's/[{,]/\n/g' | tr -d '}"' | grep -E ':(true|false|[0-9]+)$' | sort; }
  same <(curl -fsS -m 20 -H "apikey: $ok" "${o%/}/auth/v1/settings" | flat) <(curl -fsS -m 20 -H "apikey: $anon" "$NEW_URL/auth/v1/settings" | flat)
fi
echo "3) طلب بقائمة 600 معرّف:"
ids="$(for i in $(seq 600); do cat /proc/sys/kernel/random/uuid; done | paste -sd, | sed 's/,/%2C/g')"
echo "   $(curl -s -m 20 -o /dev/null -w '%{http_code}' -H "apikey: $anon" "$NEW_URL/rest/v1/crm_contacts?select=id&id=in.%28$ids%29") (المطلوب 200)"
echo "4) أخطاء بوابة القاعدة منذ التحويل:"
grep -h "db.novanoai.online" /var/log/nginx/error.log | grep -v "too big header" | sed -E 's/^([0-9/]+ [0-9:]+).*\] [0-9#]+: \*[0-9]+ ([^,]*).*request: "([A-Z]+ [^?" ]*).*/\1 \2 | \3/' | tail -n 5 | sed 's/^/   /'
[ -f /var/log/nginx/novasales-db.access.log ] && awk '$9>=400 {split($7,a,"?"); print $9, $6, a[1]}' /var/log/nginx/novasales-db.access.log | tr -d '"' | sort | uniq -c | sort -rn | head -n 12 | sed 's/^/   /'
echo "5) أخطاء الموقع خلال آخر ساعتين (مجمّعة):"
docker logs --since 2h "${WEB:-novasales-web}" 2>&1 | grep -iE "error|failed|PGRST|status (4|5)[0-9]{2}|fetch failed" | sed -E 's/[0-9a-f]{8}-[0-9a-f-]{27}/<id>/g; s/[0-9]{3,}/N/g' | cut -c1-160 | sort | uniq -c | sort -rn | head -n 15 | sed 's/^/   /'
echo "6) الذاكرة:"; free -h | head -2 | sed 's/^/   /'
