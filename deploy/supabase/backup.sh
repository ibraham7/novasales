#!/usr/bin/env bash
# نسخة احتياطية للقاعدة (تبقى آخر 14). للتشغيل اليومي: ./backup.sh --install
. "$(dirname "$0")/lib.sh"
if [ "${1:-}" = "--install" ]; then
  echo "30 3 * * * root /bin/bash $PWD/backup.sh >> /var/log/novasales-db-backup.log 2>&1" > /etc/cron.d/novasales-db-backup
  chmod 644 /etc/cron.d/novasales-db-backup; echo "✅ نسخة كل يوم 3:30 صباحاً"
fi
dir="${BACKUP_DIR:-/root/backups/novasales-db}"; umask 077; mkdir -p "$dir"
f="$dir/$(date +%Y%m%d-%H%M%S).dump"
docker exec "$DB" pg_dump -h localhost -U supabase_admin -Fc -d postgres > "$f.part" || { rm -f "$f.part"; die "فشلت النسخة"; }
docker exec -i "$DB" pg_restore --list < "$f.part" | grep -c 'TABLE DATA auth users' >/dev/null || { rm -f "$f.part"; die "النسخة غير صالحة"; }
mv "$f.part" "$f"
ls -1t "$dir"/*.dump | tail -n +15 | xargs -r rm -f
echo "✅ $(date '+%F %T') $f ($(du -h "$f" | cut -f1))"
