#!/usr/bin/env bash
# phase0-prepare-119.sh — Night 1: prepare 62.72.59.119 to host every BillBull tenant.
#
# Run ON 62.72.59.119 as root, after the last shop has closed. Each step asks first and can be
# run on its own:
#   ./phase0-prepare-119.sh all          every step below, in order
#   ./phase0-prepare-119.sh backup       full safety backup of this server (no downtime)
#   ./phase0-prepare-119.sh sshkeys      SSH key from here to the other 3 servers (asks each root password once)
#   ./phase0-prepare-119.sh offsite      copy that safety backup to 189.72.155.179
#   ./phase0-prepare-119.sh swap         4 GB swap file (no downtime)
#   ./phase0-prepare-119.sh postgres     max_connections 200, shared_buffers 2GB ... (Postgres restart: a few seconds)
#   ./phase0-prepare-119.sh jvm          heap limit + pool size + clean stop for each tenant (restarts them one by one)
#   ./phase0-prepare-119.sh agi          start agi again (it was stopped by hand on 2026-11-24, not broken)
#   ./phase0-prepare-119.sh firewall     ufw: only 22, 80, 443 from outside
#   ./phase0-prepare-119.sh nightly      install the nightly backup to 189 (cron 22:30 UTC)
#   ./phase0-prepare-119.sh status       show what is running (read-only)
set -euo pipefail

EXPECTED_HOST=srv1783343
APP=/root/billbull/billbull-backend
JAR=target/billbull-backend-0.0.1-SNAPSHOT.jar
HERE=$(dirname "$(readlink -f "$0")")
BK=/root/backups/pre-consolidation
OTHERS="77.37.49.42 77.37.54.38 189.72.155.179"
# tenant:port:heap for the tenants already on this server
TENANTS="royaltools:8080:1536m leroyalflowers:8081:1536m leroyalgifts:8082:1536m demo:8083:1g agi:8085:1g helenz:8086:1g qa:8087:1g geebu:8088:1g"

say()  { printf '\n\033[1;34m== %s\033[0m\n' "$*"; }
ok()   { printf '   \033[32mOK\033[0m %s\n' "$*"; }
warn() { printf '   \033[33mWARN\033[0m %s\n' "$*"; }
die()  { printf '\n\033[1;31mSTOP: %s\033[0m\n' "$*" >&2; exit 1; }
ask()  { local a; read -r -p "   $1 [y/N] " a; [ "$a" = y ]; }
port_listening() { ss -ltnH "sport = :$1" | grep -q .; }

[ "$(id -u)" = 0 ] || die "run as root"
[ "$(hostname)" = "$EXPECTED_HOST" ] || die "this must run on 62.72.59.119 ($EXPECTED_HOST), not $(hostname)"
mkdir -p /root/backups/move
LOG=/root/backups/move/phase0-$(date -u +%Y%m%dT%H%M%SZ).log
exec > >(tee -a "$LOG") 2>&1
echo "log: $LOG"

wait_port() {  # $1 unit  $2 port
  local i
  for i in $(seq 1 60); do
    port_listening "$2" && { ok "$1 listening on $2 after $((i*5))s"; return 0; }
    systemctl is-active --quiet "$1" || { journalctl -u "$1" -n 40 --no-pager; return 1; }
    sleep 5
  done
  return 1
}

step_backup() {
  say "1. Safety backup of this server → $BK"
  ask "Dump every billbull_* database, /etc/billbull, units, nginx and uploads now?" || return 0
  mkdir -p "$BK"; chmod 700 "$BK"
  for db in $(sudo -u postgres psql -Atc "select datname from pg_database where datname like 'billbull\_%'"); do
    sudo -u postgres pg_dump -Fc -d "$db" > "$BK/$db.dump"
    sudo -u postgres pg_restore --list < "$BK/$db.dump" > /dev/null
    ok "$db $(du -h "$BK/$db.dump" | cut -f1)"
  done
  sudo -u postgres pg_dumpall --globals-only > "$BK/globals.sql"
  tar czf "$BK/config.tgz" /etc/billbull /etc/systemd/system/billbull-* /etc/nginx /etc/letsencrypt /etc/postgresql
  tar czf "$BK/uploads.tgz" -C "$APP" uploads
  ( cd "$BK" && sha256sum ./* > SHA256SUMS )
  ok "backup complete: $(du -sh "$BK" | cut -f1)"
}

step_sshkeys() {
  say "2. SSH key from this server to: $OTHERS"
  [ -f /root/.ssh/id_ed25519 ] || ssh-keygen -t ed25519 -N '' -C "billbull-119" -f /root/.ssh/id_ed25519
  local h
  for h in $OTHERS; do
    if ssh -o BatchMode=yes -o ConnectTimeout=10 "root@$h" true 2>/dev/null; then ok "$h already works"; continue; fi
    echo "   Enter the root password of $h:"
    ssh-copy-id -o StrictHostKeyChecking=accept-new -i /root/.ssh/id_ed25519.pub "root@$h"
    ssh -o BatchMode=yes "root@$h" true && ok "$h works"
  done
}

step_offsite() {
  say "3. Copy the safety backup to 189.72.155.179:/root/backups/from-119/"
  [ -d "$BK" ] || die "run the backup step first"
  ssh -o BatchMode=yes root@189.72.155.179 "mkdir -p /root/backups/from-119 && chmod 700 /root/backups/from-119"
  rsync -a "$BK" root@189.72.155.179:/root/backups/from-119/
  ssh -o BatchMode=yes root@189.72.155.179 "cd /root/backups/from-119/pre-consolidation && sha256sum -c --quiet SHA256SUMS" && ok "copied and checksums verified on 189"
}

step_swap() {
  say "4. Swap"
  if swapon --show | grep -q .; then ok "swap already on: $(swapon --show --noheadings | awk '{print $1, $3}')"; return 0; fi
  ask "Create a 4 GB /swapfile?" || return 0
  fallocate -l 4G /swapfile; chmod 600 /swapfile; mkswap /swapfile >/dev/null; swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  echo 'vm.swappiness=10' > /etc/sysctl.d/90-billbull-swap.conf; sysctl -q -p /etc/sysctl.d/90-billbull-swap.conf
  ok "4 GB swap on"
}

step_postgres() {
  say "5. PostgreSQL tuning (currently: max_connections=$(sudo -u postgres psql -Atc 'show max_connections'), shared_buffers=$(sudo -u postgres psql -Atc 'show shared_buffers'))"
  ask "Set max_connections=200, shared_buffers=2GB, effective_cache_size=12GB, work_mem=16MB, maintenance_work_mem=512MB and restart Postgres (all tenants blip a few seconds)?" || return 0
  sudo -u postgres psql -v ON_ERROR_STOP=1 -q \
    -c "ALTER SYSTEM SET max_connections = 200" \
    -c "ALTER SYSTEM SET shared_buffers = '2GB'" \
    -c "ALTER SYSTEM SET effective_cache_size = '12GB'" \
    -c "ALTER SYSTEM SET work_mem = '16MB'" \
    -c "ALTER SYSTEM SET maintenance_work_mem = '512MB'"
  systemctl restart postgresql@16-main
  sleep 3
  ok "now max_connections=$(sudo -u postgres psql -Atc 'show max_connections'), shared_buffers=$(sudo -u postgres psql -Atc 'show shared_buffers')"
  echo "   (undo: sudo -u postgres psql -c 'ALTER SYSTEM RESET ALL' && systemctl restart postgresql@16-main)"
}

step_jvm() {
  say "6. Heap limit, pool size 10 and clean stop for: $(echo "$TENANTS" | sed 's/:[^ ]*//g')"
  ask "Write the drop-ins and restart the tenants one at a time (~1 min each)?" || return 0
  local spec t port heap profile dropdir
  for spec in $TENANTS; do
    IFS=: read -r t port heap <<<"$spec"
    systemctl cat "billbull-$t" >/dev/null 2>&1 || { warn "billbull-$t not found, skipped"; continue; }
    profile=$(systemctl cat "billbull-$t" | grep -o -- '--spring.profiles.active=[^ ]*' | head -1)
    [ -n "$profile" ] || { warn "no profile in billbull-$t ExecStart, skipped"; continue; }
    printf 'SPRING_DATASOURCE_HIKARI_MAXIMUMPOOLSIZE=10\n' > "/etc/billbull/$t-119.env"; chmod 600 "/etc/billbull/$t-119.env"
    dropdir=/etc/systemd/system/billbull-$t.service.d; mkdir -p "$dropdir"
    cat > "$dropdir/zz-consolidation.conf" <<EOF
# VPS consolidation 2026-11: heap cap, pool size, clean stop. Delete this file to undo.
[Service]
EnvironmentFile=/etc/billbull/$t-119.env
ExecStart=
ExecStart=/usr/bin/java -Xms256m -Xmx$heap -jar $JAR $profile
SuccessExitStatus=143
TimeoutStopSec=60
EOF
    ok "billbull-$t: -Xmx$heap $profile"
  done
  systemctl daemon-reload
  for spec in $TENANTS; do
    IFS=: read -r t port heap <<<"$spec"
    [ "$t" = agi ] && continue                      # agi is started by its own step
    systemctl is-active --quiet "billbull-$t" || { warn "billbull-$t was not running, left stopped"; continue; }
    systemctl restart "billbull-$t"
    wait_port "billbull-$t" "$port" || die "billbull-$t did not come back — undo: rm /etc/systemd/system/billbull-$t.service.d/zz-consolidation.conf; systemctl daemon-reload; systemctl restart billbull-$t"
  done
  ok "all running tenants restarted with limits"
}

step_agi() {
  say "7. agi (stopped by hand on 2026-11-24, database fine at Flyway 137)"
  ask "Start billbull-agi on port 8085?" || return 0
  systemctl reset-failed billbull-agi 2>/dev/null || true
  systemctl enable --now billbull-agi
  wait_port billbull-agi 8085 || die "agi did not start — see the log above"
  local code; code=$(curl -sk --resolve agi.billbull.app:443:127.0.0.1 https://agi.billbull.app/api/auth/login -o /dev/null -w '%{http_code}')
  ok "agi.billbull.app backend answers ($code); DNS already points here"
}

step_firewall() {
  say "8. Firewall (ufw is $(ufw status | head -1 | awk '{print $2}'))"
  echo "   Backends listen on *:8080-8094 today, reachable from the internet without nginx."
  ask "Allow only SSH, 80 and 443 from outside and enable ufw?" || return 0
  ufw allow OpenSSH >/dev/null; ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null
  ufw --force enable >/dev/null
  ufw status verbose | head -20
  ok "firewall on (undo: ufw disable)"
}

step_nightly() {
  say "9. Nightly backup to 189 (22:30 UTC = 02:30 UAE)"
  ask "Install /usr/local/sbin/billbull-nightly-backup + cron and run it once now?" || return 0
  install -m 700 "$HERE/billbull-nightly-backup.sh" /usr/local/sbin/billbull-nightly-backup
  ssh -o BatchMode=yes root@189.72.155.179 "mkdir -p /root/backups/billbull-119 && chmod 700 /root/backups/billbull-119"
  echo '30 22 * * * root /usr/local/sbin/billbull-nightly-backup >> /var/log/billbull-backup.log 2>&1' > /etc/cron.d/billbull-nightly-backup
  /usr/local/sbin/billbull-nightly-backup | tee -a /var/log/billbull-backup.log
}

step_status() {
  say "Status"
  free -h | head -2; swapon --show
  echo "   postgres: max_connections=$(sudo -u postgres psql -Atc 'show max_connections') connections now=$(sudo -u postgres psql -Atc 'select count(*) from pg_stat_activity')"
  local u
  for u in $(systemctl list-unit-files --no-legend 'billbull-*.service' | awk '{print $1}'); do
    local pid; pid=$(systemctl show -p MainPID --value "$u")
    printf '   %-32s %-9s rss=%s\n' "$u" "$(systemctl is-active "$u")" "$( [ "$pid" != 0 ] && echo "$(( $(awk '/VmRSS/{print $2}' /proc/$pid/status) / 1024 ))MB" || echo -)"
  done
  ufw status | head -1
}

case "${1:-}" in
  all) step_backup; step_sshkeys; step_offsite; step_swap; step_postgres; step_jvm; step_agi; step_firewall; step_nightly; step_status ;;
  backup) step_backup ;; sshkeys) step_sshkeys ;; offsite) step_offsite ;; swap) step_swap ;;
  postgres) step_postgres ;; jvm) step_jvm ;; agi) step_agi ;; firewall) step_firewall ;;
  nightly) step_nightly ;; status) step_status ;;
  *) sed -n '2,18p' "$0"; exit 2 ;;
esac
