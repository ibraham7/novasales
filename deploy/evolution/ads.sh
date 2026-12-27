#!/usr/bin/env bash
# Fixes three things in the Evolution already on this server: the first message of customers who come from Meta ads arrives,
# WhatsApp no longer holds messages back for minutes or hours, and a missing answer about a picture no longer stops the rest.
#   bash deploy/evolution/ads.sh          apply the fix (Evolution restarts once, the numbers stay linked)
#   bash deploy/evolution/ads.sh undo     go back to the image that was there before
# The version does not change. It stops before touching anything if something is not as expected.
set -euo pipefail
cd "$(dirname "$0")"

NAME="${EVOLUTION_CONTAINER:-evolution_api}"
stop() { echo "✋ $1"; echo "ما تغيّر شي."; exit 1; }
label() { docker inspect -f "{{index .Config.Labels \"com.docker.compose.$1\"}}" "$NAME"; }

docker inspect "$NAME" >/dev/null 2>&1 || stop "ما لقيت حاوية اسمها $NAME"
IMAGE="$(docker inspect -f '{{.Config.Image}}' "$NAME")"
RUNNING="$(docker inspect -f '{{.Image}}' "$NAME")"
DIR="$(label project.working_dir)"; FILES="$(label project.config_files)"; PROJECT="$(label project)"; SERVICE="$(label service)"
[ -n "$SERVICE" ] && [ -d "$DIR" ] || stop "الحاوية مو مشغّلة من docker compose"
case "$IMAGE" in *@sha256:*|sha256:*) stop "صورة Evolution مثبتة برقم ($IMAGE)، بدها تعديل يدوي";; esac
BACKUP="evolution-before-ads:$PROJECT"

compose() {
  local args=() file
  IFS=, read -ra list <<<"$FILES"
  for file in "${list[@]}"; do args+=(-f "$file"); done
  (cd "$DIR" && docker compose -p "$PROJECT" --project-directory "$DIR" "${args[@]}" "$@")
}

# How many WhatsApp numbers are connected now. The key is read inside the container and never printed.
connected() {
  docker exec "$NAME" node -e '
    fetch("http://localhost:" + (process.env.SERVER_PORT || 8080) + "/instance/fetchInstances", { headers: { apikey: process.env.AUTHENTICATION_API_KEY || "" }, signal: AbortSignal.timeout(5000) })
      .then((r) => r.json()).then((l) => console.log(Array.isArray(l) ? l.filter((i) => (i.connectionStatus || i.instance?.status) === "open").length : "?")).catch(() => console.log("?"))' 2>/dev/null || echo "?"
}

restart() {
  local before="$1" now="?" i
  compose up -d --no-deps --pull never "$SERVICE"
  echo "عم يشتغل من جديد…"
  for i in $(seq 1 45); do
    sleep 2
    now="$(connected)"
    if [ "$now" != "?" ]; then
      if [ "$before" = "?" ] || [ "$now" -ge "$before" ]; then echo "✅ خلص. الأرقام المتصلة: $now (قبل: $before)"; return; fi
    fi
  done
  echo "⚠️ الأرقام المتصلة هلق: $now (قبل: $before). إذا ما رجعت خلال دقيقتين، ارجع للوضع القديم:"
  echo "   bash $PWD/ads.sh undo"
  exit 1
}

HASH_NOW="$(label config-hash)"
HASH_FILE="$(compose config --hash "$SERVICE" 2>/dev/null | awk '{print $2}')" || stop "ما قدرت أقرأ ملف compose تبع Evolution"
[ "$HASH_NOW" = "$HASH_FILE" ] || stop "ملف compose تبع Evolution تغيّر من بعد آخر تشغيل. لازم نراجعه أول"

# The keys that keep the numbers linked must live outside the container, or a restart would ask for the QR again.
MOUNTED="$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/evolution/instances"}}yes{{end}}{{end}}' "$NAME")"
REDIS="$(docker exec "$NAME" sh -c 'echo "${CACHE_REDIS_ENABLED:-}"')"
[ "$MOUNTED" = yes ] || [ "$REDIS" = true ] || stop "بيانات ربط الأرقام محفوظة جوّا الحاوية، وإعادة التشغيل بتطلب QR من جديد"

if [ "${1:-}" = undo ]; then
  docker image inspect "$BACKUP" >/dev/null 2>&1 || stop "ما في نسخة قديمة نرجعلها"
  BEFORE="$(connected)"
  docker tag "$BACKUP" "$IMAGE"
  restart "$BEFORE"
  exit
fi
[ -z "${1:-}" ] || stop "أمر غير معروف: $1"

has() { docker exec "$NAME" grep -q "$1" "node_modules/baileys/lib/Socket/$2"; }
if has nova-ads messages-recv.js && has nova-pictures chats.js && has nova-offline socket.js; then echo "✅ التعديل موجود من قبل."; exit; fi
VERSION="$(docker exec "$NAME" node -p 'require("./package.json").version')"
BAILEYS="$(docker exec "$NAME" node -p 'JSON.parse(require("fs").readFileSync("node_modules/baileys/package.json")).version')"
echo "Evolution $VERSION / Baileys $BAILEYS"
[ "$BAILEYS" = 7.0.0-rc.9 ] || stop "هالنسخة غير اللي جربنا عليها"

# Built from the image that is running, not from whatever «latest» means today.
# When an earlier version of this change is running, the original is the saved one: never save a changed image over it.
if has nova-ads messages-recv.js; then
  docker image inspect "$BACKUP" >/dev/null 2>&1 || stop "النسخة الأصلية المحفوظة مو موجودة"
else
  docker tag "$RUNNING" "$BACKUP"
fi
docker build -q --build-arg BASE="$BACKUP" -t evolution-with-ads:new . >/dev/null || stop "ما زبط بناء النسخة المعدّلة"
docker run --rm --entrypoint sh evolution-with-ads:new -c 'node --check node_modules/baileys/lib/Socket/messages-recv.js && node --check node_modules/baileys/lib/Socket/chats.js && node --check node_modules/baileys/lib/Socket/socket.js && node --check node_modules/baileys/lib/Utils/process-message.js' || stop "النسخة المعدّلة فيها خطأ"
BEFORE="$(connected)"
docker tag evolution-with-ads:new "$IMAGE"
restart "$BEFORE"
