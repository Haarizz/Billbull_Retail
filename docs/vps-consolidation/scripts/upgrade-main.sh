#!/usr/bin/env bash
# upgrade-main.sh — move every BillBull client on 62.72.59.119 to a new main build.
# Rehearsed 2026-11-30 on copies of all 15 databases (18 migrations each, alfahad 151 from scratch).
#
# Run ON 62.72.59.119 as root, only when `check` shows nobody working:
#   ./upgrade-main.sh check            who is active right now (read-only)
#   ./upgrade-main.sh backup           fresh dump of every client DB + copy to 189 (no downtime)
#   ./upgrade-main.sh postgres         Postgres tuning + restart (every client blips ~5 s)
#   ./upgrade-main.sh alfahad          code renames, Flyway on, new jar, constraint fix
#   ./upgrade-main.sh tenants [t ...]  new jar for each client, one at a time (default: all but alfahad)
#   ./upgrade-main.sh web              new Retail + POS bundles, POS service-worker cache rule
#   ./upgrade-main.sh status           versions, Flyway level and memory of every client (read-only)
# Undo one client:  ./upgrade-main.sh rollback <t>   (old jar + that client's dump from `backup`)
set -euo pipefail

REL=1c801f49
JAR=/root/billbull/jars/billbull-backend-$REL.jar
SRC=/root/billbull/release-$REL
TOP=160
STAMP_FILE=/root/backups/upgrade-main-$REL.dir      # remembers which backup folder `backup` made
EXPECTED_HOST=srv1783343
# tenant:port:heap:database   (idle-most-of-the-time clients first)
ALL="demo:8083:1g:billbull_demo qa:8087:1g:billbull_qa geebu:8088:1g:billbull_geebu helenz:8086:1g:billbull_helenz
     max:8095:1g:billbull_max hilite:8094:1g:billbull_hilite alamwag:8093:1g:billbull_alamwag
     bikevillage:8092:1g:billbull_bikevillage nest:8089:1g:billbull_nest albadar:8090:1g:billbull_alb
     leroyalflowers:8081:1536m:billbull_leroyalflowers leroyalgifts:8082:1536m:billbull_leroyalgifts
     royaltools:8080:1536m:billbull_royaltools agi:8085:1g:billbull_agi alfahad:8091:1g:billbull_alfahad"

say()  { printf '\n\033[1;34m== %s\033[0m\n' "$*"; }
ok()   { printf '   \033[32mOK\033[0m %s\n' "$*"; }
warn() { printf '   \033[33mWARN\033[0m %s\n' "$*"; }
die()  { printf '\n\033[1;31mSTOP: %s\033[0m\n' "$*" >&2; exit 1; }
psqlq() { sudo -u postgres psql -v ON_ERROR_STOP=1 -At "$@"; }
spec() { local s; for s in $ALL; do [ "${s%%:*}" = "$1" ] && { echo "$s"; return 0; }; done; return 1; }

[ "$(hostname)" = "$EXPECTED_HOST" ] || die "run this on 62.72.59.119 ($EXPECTED_HOST), not $(hostname)"
mkdir -p /root/backups/move
LOG=/root/backups/move/upgrade-main-$(date -u +%Y%m%dT%H%M%SZ)-${1:-none}.log
exec > >(tee -a "$LOG") 2>&1
echo "log: $LOG"

flyway_top() { psqlq -d "$1" -c "select version from flyway_schema_history where success and version is not null order by installed_rank desc limit 1" 2>/dev/null || echo none; }
flyway_failed() { psqlq -d "$1" -c "select count(*) from flyway_schema_history where not success" 2>/dev/null || echo 0; }

wait_up() {  # $1 tenant $2 port $3 since-epoch → waits for Spring "Started", or login answering for 30 s
  # No `grep -q` here: under pipefail its early exit SIGPIPEs journalctl and the test is always false.
  # journald also rate-limits the startup SQL logging, so "Started" can be dropped: the login check covers that.
  local i code started answering=0
  for i in $(seq 1 72); do
    started=$(journalctl -u "billbull-$1" --since "@$3" --no-pager -q 2>/dev/null | grep -c 'Started BillbullBackendApplication' || true)
    code=$(curl -s -o /dev/null -m 10 -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{}' "http://127.0.0.1:$2/api/auth/login" || true)
    case "$code" in 200|400|401|403) answering=$((answering+1)) ;; *) answering=0 ;; esac
    if { [ "${started:-0}" -gt 0 ] && [ "$answering" -gt 0 ]; } || [ "$answering" -ge 6 ]; then
      ok "billbull-$1 up after $((i*5))s, login answers $code"; return 0
    fi
    systemctl is-active --quiet "billbull-$1" || break
    sleep 5
  done
  journalctl -u "billbull-$1" --since "@$3" --no-pager -q | grep -E 'APPLICATION FAILED|Migration|Exception|ERROR' | tail -15
  return 1
}

write_dropin() {  # $1 tenant $2 heap
  local t=$1 heap=$2 profile envline d=/etc/systemd/system/billbull-$1.service.d
  profile=$(grep -o -- '--spring.profiles.active=[^ ]*' "/etc/systemd/system/billbull-$t.service" | head -1)
  [ -n "$profile" ] || die "no profile in billbull-$t.service"
  [ -f "/etc/billbull/$t-119.env" ] || { printf 'SPRING_DATASOURCE_HIKARI_MAXIMUMPOOLSIZE=10\n' > "/etc/billbull/$t-119.env"; chmod 600 "/etc/billbull/$t-119.env"; }
  grep -q '^EnvironmentFile=/etc/billbull/'"$t"'-119.env' "/etc/systemd/system/billbull-$t.service" && envline="" \
    || envline="EnvironmentFile=/etc/billbull/$t-119.env"
  mkdir -p "$d"
  cat > "$d/zz-release.conf" <<EOF
# upgrade-main.sh $(date -u +%F): release $REL, heap cap, pool size, clean stop.
# Undo: ./upgrade-main.sh rollback $t   (or delete this file, daemon-reload, restore the DB dump)
[Service]
$envline
ExecStart=
ExecStart=/usr/bin/java -Xms256m -Xmx$heap -jar $JAR $profile
SuccessExitStatus=143
TimeoutStopSec=60
EOF
}

upgrade_one() {  # $1 tenant
  local s t port heap db since top
  s=$(spec "$1") || die "unknown tenant $1"
  IFS=: read -r t port heap db <<<"$s"
  say "$t (port $port, db $db, now at Flyway $(flyway_top "$db"))"
  write_dropin "$t" "$heap"; systemctl daemon-reload
  since=$(date +%s)
  if [ "$t" = agi ]; then systemctl reset-failed billbull-agi 2>/dev/null || true; systemctl enable billbull-agi -q; fi
  systemctl restart "billbull-$t"
  wait_up "$t" "$port" "$since" || die "billbull-$t did not come up on $REL. Undo: ./upgrade-main.sh rollback $t"
  top=$(flyway_top "$db")
  [ "$top" = "$TOP" ] && [ "$(flyway_failed "$db")" = 0 ] || die "$t is at Flyway $top (want $TOP) — check, or ./upgrade-main.sh rollback $t"
  ok "$t on $REL, Flyway $top"
}

step_check() {
  say "Activity (last 30 min, people only) — upgrade only if every line says idle"
  local s t port heap db r
  # audit_logs.created_at has no time zone: UAE local on most clients, UTC on some.
  # A row counts as recent on either clock (errs towards ACTIVE, never towards idle).
  local recent="username not in ('SYSTEM','anonymousUser','platform-agent') and (
      created_at between (now() at time zone 'UTC') - interval '30 minutes' and (now() at time zone 'UTC') + interval '1 minute'
   or created_at between (now() at time zone 'Asia/Dubai') - interval '30 minutes' and (now() at time zone 'Asia/Dubai') + interval '1 minute')"
  for s in $ALL; do
    IFS=: read -r t port heap db <<<"$s"
    systemctl is-active --quiet "billbull-$t" || { printf '   %-15s %s\n' "$t" "stopped"; continue; }
    r=$(psqlq -d "$db" -F ' ' -c "select case when count(*)=0 then 'idle' else 'ACTIVE' end, coalesce(string_agg(distinct username, ','), '') from audit_logs where $recent")
    printf '   %-15s %s   (last action %s)\n' "$t" "$r" \
      "$(psqlq -d "$db" -c "select coalesce(max(created_at)::timestamp(0)::text,'none') from audit_logs where username not in ('SYSTEM','anonymousUser','platform-agent')")"
  done
  echo "   UTC now $(date -u '+%F %T'), UAE now $(TZ=Asia/Dubai date '+%T')"
}

step_backup() {
  local d=/root/backups/pre-main-$REL-$(date -u +%Y%m%dT%H%M%SZ) s t port heap db
  say "Backup every client DB → $d (+ copy to 189)"
  mkdir -p "$d"
  for s in $ALL; do
    IFS=: read -r t port heap db <<<"$s"
    sudo -u postgres pg_dump -Fc -d "$db" > "$d/$db.dump" || die "pg_dump $db failed"
    ok "$db $(du -h "$d/$db.dump" | cut -f1)"
  done
  sudo -u postgres pg_dumpall --globals-only > "$d/globals.sql"
  (cd "$d" && sha256sum *.dump globals.sql > SHA256SUMS)
  rsync -a "$d" root@189.72.155.179:/root/backups/from-119/ || die "copy to 189 failed"
  echo "$d" > "$STAMP_FILE"; ok "copied to 189:/root/backups/from-119/$(basename "$d")"
}

step_postgres() {
  say "PostgreSQL tuning (now max_connections=$(psqlq -c 'show max_connections'), shared_buffers=$(psqlq -c 'show shared_buffers'))"
  psqlq -q -c "ALTER SYSTEM SET max_connections = 200" -c "ALTER SYSTEM SET shared_buffers = '2GB'" \
    -c "ALTER SYSTEM SET effective_cache_size = '12GB'" -c "ALTER SYSTEM SET work_mem = '16MB'" \
    -c "ALTER SYSTEM SET maintenance_work_mem = '512MB'"
  systemctl restart postgresql@16-main; sleep 5
  ok "max_connections=$(psqlq -c 'show max_connections'), shared_buffers=$(psqlq -c 'show shared_buffers') (undo: ALTER SYSTEM RESET ALL + restart)"
  echo "   clients reconnect by themselves; checking each login endpoint:"
  local s t port heap db
  for s in $ALL; do IFS=: read -r t port heap db <<<"$s"; systemctl is-active --quiet "billbull-$t" || continue
    printf '   %-15s %s\n' "$t" "$(curl -s -o /dev/null -m 10 -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{}' "http://127.0.0.1:$port/api/auth/login")"; done
}

step_alfahad() {
  local db=billbull_alfahad
  [ -f "$STAMP_FILE" ] || die "run ./upgrade-main.sh backup first"
  say "alfahad baseline (no Flyway history yet)"
  [ "$(psqlq -d $db -c "select to_regclass('flyway_schema_history') is null")" = t ] || warn "alfahad already has Flyway history — skipping renames, just upgrading"
  systemctl stop billbull-alfahad
  psqlq -d $db -c "update products set code='PRD82680-OLD' where id=389 and code='PRD82680'" \
               -c "update products set code='BR-14442626' where id=1019 and code='8713678306801'"
  [ "$(psqlq -d $db -c "select count(*) from (select code from products where branch_id is null group by code having count(*)>1) x")" = 0 ] \
    || die "alfahad still has duplicate product codes; restore: ./upgrade-main.sh rollback alfahad"
  ok "product codes renamed (8MM FIX BOLT → PRD82680-OLD, BROMAT nail → BR-14442626)"
  sed -i '/^SPRING_FLYWAY_ENABLED=/d' /etc/billbull/alfahad-119.env; ok "Flyway enabled for alfahad"
  upgrade_one alfahad
  sudo -u postgres psql -q -d $db < "$(dirname "$(readlink -f "$0")")/alfahad-constraints.sql" || die "constraint fix failed (rolled back by its transaction) — alfahad still runs; fix by hand"
  ok "alfahad constraints aligned with the other clients"
}

step_tenants() {
  local list="$*" t
  [ -f "$STAMP_FILE" ] || die "run ./upgrade-main.sh backup first"
  [ -n "$list" ] || list=$(for s in $ALL; do t=${s%%:*}; [ "$t" = alfahad ] || echo "$t"; done)
  for t in $list; do upgrade_one "$t"; done
  ok "done: $(echo $list)"
}

step_web() {
  local ts; ts=$(date -u +%Y%m%dT%H%M%SZ)
  say "Web bundles (old ones kept as *.old-$ts)"
  rm -rf /var/www/billbull.new /var/www/billbull-pos/pos.new
  mkdir -p /var/www/billbull.new /var/www/billbull-pos/pos.new
  tar -xzf "$SRC/web-$REL.tgz" -C /var/www/billbull.new
  tar -xzf "$SRC/pos-$REL.tgz" -C /var/www/billbull-pos/pos.new
  [ -f /var/www/billbull.new/index.html ] && [ -f /var/www/billbull-pos/pos.new/sw.js ] || die "bundles incomplete"
  mv /var/www/billbull "/var/www/billbull.old-$ts" && mv /var/www/billbull.new /var/www/billbull
  mv /var/www/billbull-pos/pos "/var/www/billbull-pos/pos.old-$ts" && mv /var/www/billbull-pos/pos.new /var/www/billbull-pos/pos
  ok "Retail + POS replaced (undo: swap the .old-$ts folders back)"
  local snip=/etc/nginx/snippets/billbull-pos.conf
  if ! grep -q 'sw-manifest' "$snip"; then
    cp "$snip" "/root/backups/move/billbull-pos.conf.bak-$ts"
    cat >> "$snip" <<'EOF'

# Offline POS service worker + its precache manifest: always revalidate
location ~ ^/pos/(sw\.js|sw-manifest\.json)$ {
    root /var/www/billbull-pos;
    add_header Cache-Control "no-cache" always;
}
EOF
    nginx -t 2>&1 | tail -1 | grep -q successful || { cp "/root/backups/move/billbull-pos.conf.bak-$ts" "$snip"; die "nginx -t failed, snippet restored"; }
    systemctl reload nginx; ok "nginx: no-cache rule for /pos/sw.js and /pos/sw-manifest.json"
  fi
  printf '   royaltools /pos/sw.js → %s\n' "$(curl -sk --resolve royaltools.billbull.app:443:127.0.0.1 -o /dev/null -w '%{http_code}' https://royaltools.billbull.app/pos/sw.js)"
}

step_rollback() {
  local s t port heap db d since owner failed
  s=$(spec "${1:-}") || die "usage: rollback <tenant>"
  IFS=: read -r t port heap db <<<"$s"
  d=$(cat "$STAMP_FILE" 2>/dev/null) || die "no backup folder recorded"
  [ -f "$d/$db.dump" ] || die "no dump $d/$db.dump"
  say "Rollback $t → old jar + $d/$db.dump"
  systemctl stop "billbull-$t"
  rm -f "/etc/systemd/system/billbull-$t.service.d/zz-release.conf"; systemctl daemon-reload
  owner=$(psqlq -c "select pg_get_userbyid(datdba) from pg_database where datname='$db'")
  failed=${db}_failed_$(date -u +%m%d%H%M)
  psqlq -c "ALTER DATABASE $db RENAME TO $failed"      # kept for inspection, never dropped here
  sudo -u postgres createdb -O "$owner" "$db"
  psqlq -q -d "$db" -c 'CREATE EXTENSION IF NOT EXISTS btree_gist'
  sudo -u postgres pg_restore -d "$db" --no-owner --no-acl --role="$owner" < "$d/$db.dump" 2>&1 | grep ERROR | grep -v 'must be owner of extension' || true
  [ "$t" = alfahad ] && { grep -q '^SPRING_FLYWAY_ENABLED=' /etc/billbull/alfahad-119.env || echo 'SPRING_FLYWAY_ENABLED=false' >> /etc/billbull/alfahad-119.env; }
  since=$(date +%s); systemctl start "billbull-$t"
  wait_up "$t" "$port" "$since" || die "$t did not start on the old jar either — read the journal"
  ok "$t back on the old version and pre-upgrade data (failed DB kept as $failed)"
}

step_status() {
  say "Status"
  local s t port heap db pid
  for s in $ALL; do
    IFS=: read -r t port heap db <<<"$s"
    pid=$(systemctl show -p MainPID --value "billbull-$t")
    printf '   %-15s %-9s flyway=%-5s jar=%-34s rss=%s\n' "$t" "$(systemctl is-active "billbull-$t")" "$(flyway_top "$db")" \
      "$( [ "$pid" != 0 ] && basename "$(tr '\0' ' ' < /proc/$pid/cmdline | grep -o '[^ ]*\.jar')" || echo -)" \
      "$( [ "$pid" != 0 ] && echo "$(( $(awk '/VmRSS/{print $2}' /proc/$pid/status) / 1024 ))MB" || echo -)"
  done
  free -h | sed -n 2p
  echo "   postgres connections: $(psqlq -c 'select count(*) from pg_stat_activity')/$(psqlq -c 'show max_connections')"
}

case "${1:-}" in
  check) step_check ;; backup) step_backup ;; postgres) step_postgres ;; alfahad) step_alfahad ;;
  tenants) shift; step_tenants "$@" ;; web) step_web ;; rollback) step_rollback "${2:-}" ;; status) step_status ;;
  *) sed -n '2,15p' "$0"; exit 2 ;;
esac
