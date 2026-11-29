#!/usr/bin/env bash
# billbull-nightly-backup — installed on 62.72.59.119 by phase0-prepare-119.sh as
# /usr/local/sbin/billbull-nightly-backup, run by /etc/cron.d/billbull-nightly-backup.
#
# Dumps every billbull_* database (custom format, checked with pg_restore --list), copies
# /etc/billbull + systemd units + nginx, and mirrors uploads/ — then pushes it all to
# 189.72.155.179:/root/backups/billbull-119 (a backup on the same disk is not a backup).
# Keeps 7 days here and 30 days on 189. Exit code 1 if anything failed (see the log).
set -uo pipefail

APP=/root/billbull/billbull-backend
LOCAL=/var/backups/billbull
REMOTE_HOST=root@189.72.155.179
REMOTE_DIR=/root/backups/billbull-119
KEEP_LOCAL_DAYS=7
KEEP_REMOTE_DAYS=30

stamp=$(date -u +%Y%m%dT%H%M%SZ)
dir="$LOCAL/$stamp"
mkdir -p "$dir"; chmod 700 "$LOCAL" "$dir"
fail=0
log() { echo "$(date -u +%FT%TZ) $*"; }

log "start $stamp"
for db in $(sudo -u postgres psql -Atc "select datname from pg_database where datname like 'billbull\_%' and datname not like '%rolledback%' order by 1"); do
  if sudo -u postgres pg_dump -Fc -d "$db" > "$dir/$db.dump" && sudo -u postgres pg_restore --list < "$dir/$db.dump" > /dev/null; then
    log "ok   $db $(du -h "$dir/$db.dump" | cut -f1)"
  else
    log "FAIL $db"; fail=1
  fi
done

tar czf "$dir/config.tgz" /etc/billbull /etc/systemd/system/billbull-* /etc/nginx/sites-available /etc/nginx/snippets 2>/dev/null \
  && log "ok   config" || { log "FAIL config"; fail=1; }
( cd "$dir" && sha256sum ./*.dump config.tgz > SHA256SUMS )

find "$LOCAL" -mindepth 1 -maxdepth 1 -type d -mtime +"$KEEP_LOCAL_DAYS" -exec rm -rf {} +

if rsync -a -e "ssh -o BatchMode=yes -o ConnectTimeout=20" "$dir" "$REMOTE_HOST:$REMOTE_DIR/" \
   && rsync -a -e "ssh -o BatchMode=yes -o ConnectTimeout=20" "$APP/uploads/" "$REMOTE_HOST:$REMOTE_DIR/uploads-mirror/"; then
  log "ok   pushed to 189"
  ssh -o BatchMode=yes "$REMOTE_HOST" "find $REMOTE_DIR -mindepth 1 -maxdepth 1 -type d -name '20*' -mtime +$KEEP_REMOTE_DAYS -exec rm -rf {} +" || true
else
  log "FAIL push to 189"; fail=1
fi
log "end status=$fail"
exit $fail
