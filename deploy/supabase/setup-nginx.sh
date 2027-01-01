#!/usr/bin/env bash
# يفتح https://db.novanoai.online ويوصله بالقاعدة الجديدة. لا يلمس إعدادات المواقع الأخرى.
. "$(dirname "$0")/lib.sh"
conf=/etc/nginx/sites-available/novasales-db; link=/etc/nginx/sites-enabled/novasales-db
command -v certbot >/dev/null || die "certbot غير موجود"
nginx -t 2>/dev/null || die "إعدادات nginx فيها خطأ من قبل؛ لم أغيّر شيئاً"
getent ahostsv4 "$DOMAIN" >/dev/null || die "الدومين $DOMAIN لم يشتغل بعد"
if [ ! -f "$conf" ]; then
  sed -e "s/__DOMAIN__/$DOMAIN/; s/__UPSTREAM__/127.0.0.1/" nginx.conf.template > "$conf"
  ln -sfn "$conf" "$link"
  if ! nginx -t; then rm -f "$link" "$conf"; die "الإعداد الجديد فيه خطأ، ورجّعت كل شيء"; fi
  systemctl reload nginx
fi
grep -q ssl_certificate "$conf" || certbot --nginx -d "$DOMAIN" --redirect --non-interactive || die "لم تصدر الشهادة"
key="$(envget .env ANON_KEY)"
for p in auth/v1/health storage/v1/status; do
  c="$(curl -s -m 15 -o /dev/null -w '%{http_code}' -H "apikey: $key" "https://$DOMAIN/$p" || true)"
  [ "$c" = 200 ] || die "$p رجّع $c"
done
echo "✅ https://$DOMAIN شغال"
