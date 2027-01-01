#!/usr/bin/env bash
# يرجّع الموقع للقاعدة القديمة. لا يحذف شيئاً من الجديدة، لكن ما كُتب بعد التحويل لا يظهر في القديمة.
. "$(dirname "$0")/lib.sh"
bak="$APP_ENV.before-db-move"; [ -f "$bak" ] || die "لا توجد نسخة $bak"
read -r -p "سيرجع الموقع للقديمة، وما كُتب بعد التحويل لن يظهر فيها. اكتب YES: " a; [ "$a" = YES ] || die "أُلغي."
cat "$bak" > "$APP_ENV"; (cd "$APP_DIR" && docker compose up -d --build --wait)
echo "✅ رجع الموقع للقاعدة القديمة."
