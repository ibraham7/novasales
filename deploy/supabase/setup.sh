#!/usr/bin/env bash
# يولّد المفاتيح (مرة واحدة) ويشغّل القاعدة الجديدة. لا يلمس الموقع ولا القاعدة القديمة. آمن للتكرار.
. "$(dirname "$0")/lib.sh"
command -v openssl >/dev/null || die "openssl غير موجود"
if [ ! -f .env ]; then
  [ -f "$APP_ENV" ] || die "$APP_ENV غير موجود"
  old_url="$(envget "$APP_ENV" SUPABASE_URL)"; old_pub="$(envget "$APP_ENV" SUPABASE_PUBLISHABLE_KEY)"
  [ -n "$old_url" ] && [ -n "$old_pub" ] || die "SUPABASE_URL أو SUPABASE_PUBLISHABLE_KEY غير موجود في $APP_ENV"
  # نفس إعدادات التسجيل الحالية (إعدادات عامة، ليست أسراراً).
  settings="$(curl -fsS -m 20 -H "apikey: $old_pub" "${old_url%/}/auth/v1/settings")" || die "تعذّرت قراءة إعدادات الدخول من القاعدة القديمة"
  flag() { echo "$settings" | grep -oE "\"$1\": ?(true|false)" | grep -oE 'true|false' || die "إعداد $1 غير معروف"; }
  signup="$(flag disable_signup)"; auto="$(flag mailer_autoconfirm)"
  b64() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }
  secret="$(openssl rand -hex 32)"
  jwt() {
    local now h p; now="$(date +%s)"
    h="$(printf '{"alg":"HS256","typ":"JWT"}' | b64)"
    p="$(printf '{"role":"%s","iss":"supabase","iat":%s,"exp":%s}' "$1" "$now" "$((now + 315360000))" | b64)"
    printf '%s.%s.%s' "$h" "$p" "$(printf '%s.%s' "$h" "$p" | openssl dgst -sha256 -hmac "$secret" -binary | b64)"
  }
  umask 077
  cat > .env.new <<ENV
PUBLIC_URL=https://$DOMAIN
SITE_URL=$SITE
POSTGRES_PASSWORD=$(openssl rand -hex 24)
JWT_SECRET=$secret
ANON_KEY=$(jwt anon)
SERVICE_ROLE_KEY=$(jwt service_role)
SECRET_KEY_BASE=$(openssl rand -hex 32)
REALTIME_ENC_KEY=$(openssl rand -hex 8)
DISABLE_SIGNUP=$signup
MAILER_AUTOCONFIRM=$auto
ENV
  mv .env.new .env
  echo "✅ تولّدت المفاتيح في $(pwd)/.env (لا ترسله لأحد)"
  echo "   إعدادات التسجيل منسوخة: disable_signup=$signup autoconfirm=$auto"
fi
docker compose up -d --wait --wait-timeout 300 || { docker compose ps; die "خدمة لم تعمل"; }
docker compose ps --format 'table {{.Name}}\t{{.Status}}'
free -h 2>/dev/null | head -3 || true
echo "✅ القاعدة الجديدة شغالة (فاضية). الموقع لم يتغيّر."
