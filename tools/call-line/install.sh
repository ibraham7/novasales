#!/usr/bin/env bash
# Installs or updates the calling service on the server. Safe to run again. Never prints the secret.
#   bash tools/call-line/install.sh <organization id> <numbers that may be called, comma separated>
set -euo pipefail
ORG="${1:?organization id}"; NUMBERS="${2:?numbers, digits only}"
[[ "$ORG" =~ ^[0-9a-f-]{36}$ ]] || { echo "❌ organization id looks wrong"; exit 1; }
[[ "$NUMBERS" =~ ^[0-9,]+$ || "$NUMBERS" == "*" ]] || { echo "❌ numbers: digits and commas only"; exit 1; }
SRC="$(cd "$(dirname "$0")" && pwd)"; APP="${APP_DIR:-/opt/novasales}"; LINE=/opt/call-line
SITE=/etc/nginx/sites-available/novasales; OLD=/opt/call-spike
[ -f "$APP/.env" ] || { echo "❌ $APP/.env not found"; exit 1; }

put() { # file key value: replaces the line or adds it
  local tmp; tmp="$(mktemp)"
  { grep -v "^$2=" "$1" || true; } > "$tmp"
  # A file whose last line has no line break would swallow the next one.
  [ -s "$tmp" ] && [ -n "$(tail -c1 "$tmp")" ] && echo >> "$tmp"
  printf '%s=%s\n' "$2" "$3" >> "$tmp"
  cat "$tmp" > "$1"; rm -f "$tmp"
}

mkdir -p "$LINE/data"
cp "$SRC"/{Dockerfile,docker-compose.yml,package.json,start.sh,rules.mjs,whatsapp.mjs,server.mjs} "$LINE/"
[ -f "$LINE/.env" ] || { install -m 600 /dev/null "$LINE/.env"; cat "$SRC/.env.example" > "$LINE/.env"; }
SECRET="$(sed -n 's/^CALL_LINE_SECRET=//p' "$LINE/.env" | tail -1)"
[ "${#SECRET}" -ge 32 ] || SECRET="$(openssl rand -hex 32)"
cp -p "$APP/.env" "$APP/.env.before-calls"
put "$LINE/.env" CALL_LINE_SECRET "$SECRET"; put "$LINE/.env" CALL_LINE_NUMBERS "$NUMBERS"
put "$APP/.env" CALL_LINE_SECRET "$SECRET"; put "$APP/.env" CALL_LINE_NUMBERS "$NUMBERS"; put "$APP/.env" CALL_LINE_ORGS "$ORG"
echo "✅ settings saved"

if ! grep -q "location = /call-line" "$SITE"; then
  cp -p "$SITE" /root/novasales.nginx.before-calls
  python3 - "$SITE" <<'PY'
import sys
p = sys.argv[1]; s = open(p).read(); mark = "    location / {\n"
assert s.count(mark) == 1, "unexpected nginx file"
s = s.replace(mark, """    # The voice of a call between the employee's page and the calling service.
    location = /call-line {
        proxy_pass http://127.0.0.1:18095;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_buffering off;
        proxy_read_timeout 60s;
    }

""" + mark)
open(p, "w").write(s)
PY
  nginx -t 2>/dev/null || { cp -p /root/novasales.nginx.before-calls "$SITE"; echo "❌ nginx refused the change; the old file is back"; exit 1; }
  systemctl reload nginx
fi
echo "✅ nginx"

# One WhatsApp session must never run in two browsers: the test tool stops before its login moves here.
if [ ! -d "$LINE/data/profile" ] && [ -d "$OLD/data/profile" ]; then
  (cd "$OLD" && docker compose down)
  cp -a "$OLD/data/profile" "$LINE/data/profile"
  echo "✅ WhatsApp login moved from the test tool"
fi
cd "$LINE" && docker compose up -d --build --quiet-pull 2>&1 | tail -1
for _ in $(seq 1 45); do
  state="$(curl -fsS -m 3 http://127.0.0.1:18095 2>/dev/null || true)"
  [[ "$state" == *'"ready":true'* ]] && { echo "✅ calling service is on and WhatsApp is logged in"; exit 0; }
  sleep 2
done
echo "⚠️  the service is not logged in yet. See: cd $LINE && docker compose logs --tail 60"
exit 1
