#!/usr/bin/env bash
# ليلة التحويل: يوقف الموقع، ينسخ آخر البيانات، يقارن، يحوّل الموقع، يفحصه. إذا فشل أي شيء يرجع الموقع للقديمة وحده.
#   ./cutover.sh --prepare   أولاً: يبني نسخة الموقع التي تستعمل القاعدة الجديدة، والموقع الحالي شغال ولا يتغيّر
#   ./cutover.sh             التحويل (بدون بناء، فالوقفة قصيرة)
. "$(dirname "$0")/lib.sh"
WEB="${WEB:-novasales-web}"
[ -f .env ] || die "شغّل setup.sh أولاً"
NEW_URL="$(envget .env PUBLIC_URL)"; OLD_URL="$(envget "$APP_ENV" SUPABASE_URL)"
[ "${OLD_URL%/}" != "$NEW_URL" ] || die "الموقع محوّل أصلاً"
app() { (cd "$APP_DIR" && docker compose "$@"); }
code() { git -c safe.directory='*' -C "$APP_DIR" rev-parse HEAD 2>/dev/null || echo none; }
umask 077; mkdir -p work; next=work/app.env
img="$(app config --images | head -n1)"; [ -n "$img" ] || die "لم أعرف اسم نسخة الموقع"
anon="$(envget .env ANON_KEY)"
cp "$APP_ENV" "$next"
for k in SUPABASE_URL VITE_SUPABASE_URL; do envset "$next" $k "$NEW_URL"; done
for k in SUPABASE_PUBLISHABLE_KEY VITE_SUPABASE_PUBLISHABLE_KEY; do envset "$next" $k "$anon"; done
envset "$next" SUPABASE_SERVICE_ROLE_KEY "$(envget .env SERVICE_ROLE_KEY)"
# رموز فيسبوك وإنستغرام المحفوظة قد تكون مشفّرة بمفتاح Supabase القديم: نبقيه مفتاح تشفير حتى تبقى مقروءة.
if [ -z "$(envget "$APP_ENV" SOCIAL_TOKEN_KEY)" ]; then envset "$next" SOCIAL_TOKEN_KEY "$(envget "$APP_ENV" SUPABASE_SERVICE_ROLE_KEY)"
else echo "ملاحظة: SOCIAL_TOKEN_KEY موجود؛ أي ربط قديم مشفّر بمفتاح Supabase سيُطلب إدخاله من جديد."; fi

if [ "${1:-}" = "--prepare" ]; then
  cur="$(docker inspect -f '{{.Image}}' "$WEB")"
  docker tag "$cur" "$WEB:before-db-move"
  # القاعدة الجديدة غير مستعملة بعد: نوقفها أثناء البناء لتوفير الذاكرة، ثم نشغّلها. والاسم الأصلي يبقى للنسخة الحالية.
  done_() { docker tag "$cur" "$img"; docker compose up -d --wait >/dev/null 2>&1 || true; }
  trap done_ EXIT
  docker compose stop >/dev/null 2>&1
  app --env-file "$PWD/$next" build
  docker tag "$img" "$WEB:db-move"; code > work/prepared
  echo "✅ نسخة الموقع الجديدة جاهزة. الموقع الحالي لم يتغيّر."; exit 0
fi

docker image inspect "$WEB:db-move" "$WEB:before-db-move" >/dev/null 2>&1 && [ "$(cat work/prepared 2>/dev/null)" = "$(code)" ] || die "شغّل ./cutover.sh --prepare أولاً"
c="$(curl -s -m 15 -o /dev/null -w '%{http_code}' -H "apikey: $anon" "$NEW_URL/auth/v1/health" || true)"; [ "$c" = 200 ] || die "$NEW_URL لا يرد ($c). لم يتغيّر شيء."
echo "سيتوقف الموقع لدقائق، ثم يعمل على $NEW_URL"
read -r -p "اكتب YES للمتابعة: " a; [ "$a" = YES ] || die "أُلغي، ولم يتغيّر شيء."
bak="$APP_ENV.before-db-move"; cp -p "$APP_ENV" "$bak"
start() { docker tag "$WEB:$1" "$img"; app up -d --no-build --force-recreate --wait --wait-timeout 180; }
answers() { local i; for i in $(seq 1 20); do [ "$(curl -s -m 10 -o /dev/null -w '%{http_code}' "$SITE/auth" || true)" = 200 ] && return 0; sleep 3; done; return 1; }
back() {
  trap - ERR INT TERM; echo "↩️ أرجع الموقع للقاعدة القديمة..."
  cat "$bak" > "$APP_ENV"; start before-db-move || true
  if answers; then echo "الموقع رجع يعمل على القاعدة القديمة، ولم تضع أي بيانات."; else echo "❌ الموقع لم يرد بعد الرجوع. أرسل هذه الشاشة."; fi
  exit 1
}
trap back ERR INT TERM
app stop
bash ./migrate.sh --final
cat "$next" > "$APP_ENV"
start db-move
answers
# طلب حقيقي بالمفتاح الجديد من داخل الموقع نفسه.
docker exec "$WEB" node -e 'const u=process.env.SUPABASE_URL,k=process.env.SUPABASE_SERVICE_ROLE_KEY;fetch(u+"/rest/v1/profiles?select=id&limit=1",{headers:{apikey:k,Authorization:"Bearer "+k}}).then(async r=>{const b=await r.json();process.exit(r.ok&&b.length?0:1)}).catch(()=>process.exit(1))'
trap - ERR INT TERM
rm -f "$next"
echo "✅ الموقع الآن على القاعدة الجديدة. كل موظف يسجّل دخوله مرة واحدة بنفس كلمة السر."
echo "للرجوع: ./rollback.sh (ما كُتب بعد التحويل يبقى في الجديدة فقط)"
