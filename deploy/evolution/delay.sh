#!/usr/bin/env bash
# Reads only: how late each number's incoming messages reached Evolution in the last 24 hours, before and after its last restart.
#   bash deploy/evolution/delay.sh
# Prints counts and times, and the names of your own numbers: no messages, no customer numbers, no keys.
set -euo pipefail
NAME="${EVOLUTION_CONTAINER:-evolution_api}"; PG="${EVOLUTION_POSTGRES:-evolution_postgres}"
STARTED="$(docker inspect -f '{{.State.StartedAt}}' "$NAME")"
echo "Evolution شغال من: $STARTED"
# How many times WhatsApp closed a connection, and how many of those were over a contact's status nobody confirmed.
docker logs --since 24h "$NAME" 2>&1 | awk '/"tag":"stream:error"/ { n++; if (/"class":"status"/) s++ } END { print "قطع واتساب الاتصال بآخر 24 ساعة: " n+0 " مرة، منها بسبب الحالات: " s+0 }'
# The names your team gave the numbers; without them the codes are shown.
NAMES="$(docker exec "${NOVASALES_DB:-novasales-db}" psql -U postgres -tAc "select json_object_agg(external_ref, display_name) from public.msg_channel_accounts where external_ref is not null" 2>/dev/null || true)"
[ -n "$NAMES" ] || NAMES='{}'
# Only the database name and schema are read from the connection address; the rest of it is never printed.
WHERE="$(docker exec "$NAME" node -e '
  let uri = process.env.DATABASE_CONNECTION_URI || "";
  if (!uri) try { uri = (require("fs").readFileSync("/evolution/.env", "utf8").match(/^DATABASE_CONNECTION_URI=(.*)$/m) || [])[1] || ""; } catch {}
  const [, db, rest = ""] = uri.replace(/["\x27\s]/g, "").match(/\/([^\/?@]+)(?:\?([^@\/]*))?$/) || [];
  console.log(db || "postgres", new URLSearchParams(rest).get("schema") || "public");')"
read -r DB SCHEMA <<<"$WHERE"
# A row's id starts with the moment it was saved (base 36), and messageTimestamp is when the customer sent it.
docker exec -i -e PGOPTIONS="-c default_transaction_read_only=on -c search_path=$SCHEMA" "$PG" sh -c 'psql -X -q -v ON_ERROR_STOP=1 -v started="$1" -v names="$3" -U "${POSTGRES_USER:-postgres}" -d "$2"' sh "$STARTED" "$DB" "$NAMES" <<'SQL'
with saved as (
  select "instanceId" as i, "messageTimestamp" as sent, x.at
  from "Message" m
  cross join lateral (
    select sum((strpos('0123456789abcdefghijklmnopqrstuvwxyz', substr(m.id, p, 1)) - 1) * power(36::numeric, 9 - p)) / 1000 as at
    from generate_series(2, 9) p) x
  where m."messageTimestamp" > extract(epoch from now()) - 86400
    and m.id ~ '^c[0-9a-z]{24}$' and m.key->>'fromMe' = 'false' and m.key->>'remoteJid' !~ '(@g.us|broadcast|newsletter)'
), timed as (
  select *, at - sent as late,
    case when at < extract(epoch from :'started'::timestamptz) then 'قبل' else 'بعد' end as part
  from saved
)
select coalesce(:'names'::jsonb ->> n.name, n.name) as "الرقم", part as "إعادة التشغيل", count(*) as "رسائل",
  round(percentile_cont(0.5) within group (order by late)::numeric) as "التأخير الوسطي (ث)", round(max(late)) as "أكبر تأخير (ث)",
  count(*) filter (where late > 120) as "متأخرة أكثر من دقيقتين", round((array_agg(late order by at desc))[1]) as "تأخير آخر رسالة (ث)"
from timed join "Instance" n on n.id = i group by 1, 2 order by 1, 2 desc;
SQL
