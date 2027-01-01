# دوال مشتركة. لا تطبع أي مفتاح أو كلمة سر.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
APP_DIR="${APP_DIR:-/opt/novasales}"
APP_ENV="$APP_DIR/.env"
DOMAIN="${DOMAIN:-db.novanoai.online}"
SITE="${SITE:-https://sales.novanoai.online}"
DB=novasales-db
die() { echo "❌ $*" >&2; exit 1; }
# قيمة من ملف env بدون علامات الاقتباس.
envget() { { grep -E "^$2=" "$1" || true; } | tail -n1 | cut -d= -f2- | sed -E "s/\r$//; s/^\"(.*)\"$/\1/; s/^'(.*)'$/\1/"; }
# يضيف القيمة أو يبدّلها في ملف env (awk حتى لا تفسد الرموز الخاصة).
envset() {
  K="$2" V="$3" awk 'BEGIN{k=ENVIRON["K"]; v=ENVIRON["V"]} index($0,k"=")==1{if(!d)print k"="v; d=1; next} {print} END{if(!d)print k"="v}' "$1" > "$1.tmp"
  chmod 600 "$1.tmp"; mv "$1.tmp" "$1"
}
newsql() { docker exec -i "$DB" psql -h localhost -U supabase_admin -d postgres -X -q -v ON_ERROR_STOP=1 "$@"; }
# القديمة: الرابط يمر كمتغير بيئة، فلا يظهر في قائمة العمليات. والجلسة للقراءة فقط.
olddb() { docker exec -i --env-file old-db.env "$DB" bash -c "$1"; }
oldsql() { local a; a="$(printf '%q ' "$@")"; olddb "psql \"\$OLD_DB_URL\" -X -q -v ON_ERROR_STOP=1 -c 'set default_transaction_read_only = on' $a"; }
