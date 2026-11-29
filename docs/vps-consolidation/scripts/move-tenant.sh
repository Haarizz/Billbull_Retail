#!/usr/bin/env bash
# move-tenant.sh — move one BillBull tenant onto this server (62.72.59.119).
#
# Run ON 62.72.59.119 as root, after phase0-prepare-119.sh (needs its SSH key to the old servers).
#
#   ./move-tenant.sh <tenant> check      read-only pre-flight, no downtime (run in the afternoon)
#   ./move-tenant.sh <tenant> move       the cutover: stops the tenant on the old server, copies, starts here
#   ./move-tenant.sh <tenant> verify     after the DNS switch: DNS, HTTPS and certificate-renewal checks
#   ./move-tenant.sh <tenant> rollback   puts the tenant back on its old server
#
# max is moved like the others, with two differences: it has no env file on the old server, so a
# new /etc/billbull/max.env with a fresh EMAIL_ENC_KEY is generated here; and its database is at
# Flyway V38, so its first start here runs ~100 migrations (allowed 15 minutes). Its old copy on
# 77.37.49.42 is only read, never changed, and rollback does not start it there again.
#
# Never touches heystar (77.37.54.38) or GymBios QA (77.37.49.42): on the old servers it only
# stops/disables billbull-<tenant>.service, dumps that tenant's database and reads files.
# The optional "forward" step edits only the tenant's own nginx server block there and does a
# graceful nginx reload (no restart; open connections are kept).
set -euo pipefail

NEW_IP=62.72.59.119
EXPECTED_HOST=srv1783343
APP=/root/billbull/billbull-backend
JAR=target/billbull-backend-0.0.1-SNAPSHOT.jar
WORK=/root/backups/move
SITE=/etc/nginx/sites-available/billbull-consolidated
STAMP=$(date -u +%Y%m%dT%H%M%SZ)

# tenant | old host | old app dir | database | db owner | new port | heap | env files (old names) | profile | old port
row() {
  case "$1" in
    alamwag)     echo "77.37.54.38|/billbull/billbull-backend|billbull_alamwag|billbull|8093|1g|alamwag.env|alamwag|8083" ;;
    bikevillage) echo "77.37.54.38|/billbull/billbull-backend|billbull_bikevillage|billbull|8092|1g|bikevillage.env bikevillage-enckey.env|bikevillage|8082" ;;
    alfahad)     echo "77.37.54.38|/billbull/billbull-backend|billbull_alfahad|billbull|8091|1g|alfahad.env alfahad-enckey.env|alfahad|8081" ;;
    albadar)     echo "77.37.49.42|/root/Billbull/Billbull_Retail/billbull-backend|billbull_alb|postgres|8090|1g|client4.env|client4|8084" ;;
    nest)        echo "77.37.49.42|/root/Billbull/Billbull_Retail/billbull-backend|billbull_nest|postgres|8089|1g|billbull-nest.env client1.env|client1|8081" ;;
    hilite)      echo "77.37.49.42|/root/Billbull/Billbull_Retail/billbull-backend|billbull_hilite|postgres|8094|1g|hilite.env|hilite|8083" ;;
    # max: unused, no env file on the old server (a new EMAIL_ENC_KEY is generated), DB at Flyway V38
    max)         echo "77.37.49.42|/root/Billbull/Billbull_Retail/billbull-backend|billbull_max|postgres|8095|1g||client2|8082" ;;
    *) return 1 ;;
  esac
}

COUNT_SQL="select table_name || ' ' || (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I', table_name), false, true, '')))[1]::text from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1;"

say()  { printf '\n\033[1;34m== %s\033[0m\n' "$*"; }
ok()   { printf '   \033[32mOK\033[0m %s\n' "$*"; }
warn() { printf '   \033[33mWARN\033[0m %s\n' "$*"; }
die()  { printf '\n\033[1;31mSTOP: %s\033[0m\n' "$*" >&2; exit 1; }
# Answers come from the terminal (/dev/tty), never stdin: the ssh calls to the old server read stdin
# and would swallow piped answers. For an unattended run: CONFIRM='<the text asked for>' FORWARD=y|n.
confirm() {
  local a
  if [ -n "${CONFIRM:-}" ]; then a=$CONFIRM; echo "   confirmed via CONFIRM='$a'"
  else read -r -p "   Type '$1' to continue: " a < /dev/tty || a=""; fi
  [ "$a" = "$1" ] || die "not confirmed, nothing more was done"
}
ask_forward() {
  local a
  if [ -n "${FORWARD:-}" ]; then a=$FORWARD; echo "   forward via FORWARD=$a"
  else read -r -p "   Forward now? [y/N] " a < /dev/tty || a=""; fi
  [ "$a" = y ]
}
old()  { ssh -o BatchMode=yes -o ConnectTimeout=15 "root@$OLD" "$@"; }
psql_new() { sudo -u postgres psql -v ON_ERROR_STOP=1 -At "$@"; }

T=${1:-}; ACTION=${2:-}
[ -n "$T" ] && [ -n "$ACTION" ] || { sed -n '2,20p' "$0"; exit 2; }
R=$(row "$T") || die "unknown tenant '$T' (alamwag bikevillage alfahad albadar nest hilite max)"
IFS='|' read -r OLD OLDAPP DB OWNER PORT HEAP ENVS PROFILE OLDPORT <<<"$R"
HOST="$T.billbull.app"
UNIT=/etc/systemd/system/billbull-$T.service
PORTENV=/etc/billbull/$T-119.env
GENENV=""                                   # set when the old server has no env file (max)
[ -z "$ENVS" ] && GENENV=/etc/billbull/$T.env
START_WAIT=60; [ "$T" = max ] && START_WAIT=180   # x 5 s

[ "$(id -u)" = 0 ] || die "run as root"
[ "$(hostname)" = "$EXPECTED_HOST" ] || die "this must run on 62.72.59.119 ($EXPECTED_HOST), not $(hostname)"
mkdir -p "$WORK"; chmod 700 "$WORK"
LOG="$WORK/$T-$ACTION-$STAMP.log"
exec > >(tee -a "$LOG") 2>&1
echo "log: $LOG"

port_listening() { ss -ltnH "sport = :$1" | grep -q .; }

# The jar the tenant's old unit runs. nest runs its own build (/root/Billbull/jars/billbull-backend-523befee.jar,
# the shared code plus one stock-take fix); moving it onto this server's shared jar would silently drop that fix.
old_jar() { old "systemctl show -p ExecStart --value billbull-$T" | grep -oE '[^ =;]+\.jar' | head -1 || true; }
RUNJAR=$JAR
pick_jar() {  # sets RUNJAR; copies a tenant-specific jar here when the old unit uses one
  local oj; oj=$(old_jar)
  case "$oj" in
    ""|"$JAR"|"$OLDAPP/$JAR") RUNJAR=$JAR ;;
    /*) mkdir -p /root/billbull/jars
        [ -e "/root/billbull/jars/$(basename "$oj")" ] || scp -q "root@$OLD:$oj" /root/billbull/jars/
        RUNJAR="/root/billbull/jars/$(basename "$oj")" ;;
    *) die "old unit runs an unexpected jar '$oj' — check billbull-$T on $OLD" ;;
  esac
}

uploads_conflicts() {  # files present on both sides with DIFFERENT content
  rsync -an --checksum --existing --itemize-changes "root@$OLD:$OLDAPP/uploads/" "$APP/uploads/" 2>/dev/null | grep '^>f' || true
}

preflight() {
  say "Pre-flight for $T ($OLD → $NEW_IP:$PORT)"
  old true || die "no key-based SSH to $OLD (run phase0-prepare-119.sh sshkeys)"; ok "SSH to $OLD"
  old "sudo -u postgres psql -Atc 'select 1' -d $DB" >/dev/null || die "database $DB not found on $OLD"; ok "$DB exists on $OLD"
  psql_new -c "select 1 from pg_database where datname='$DB'" | grep -q 1 && die "$DB ALREADY EXISTS here — refusing to overwrite (rolled back before? see rollback output)"
  ok "$DB does not exist here yet"
  [ -e "$UNIT" ] && die "$UNIT already exists here"
  port_listening "$PORT" && die "port $PORT is already in use here"
  ok "port $PORT free, no unit yet"
  for f in $ENVS; do
    old "test -f /etc/billbull/$f" || die "/etc/billbull/$f missing on $OLD"
    if [ -e "/etc/billbull/$f" ]; then
      [ "$(old "sha256sum < /etc/billbull/$f")" = "$(sha256sum < "/etc/billbull/$f")" ] || die "/etc/billbull/$f exists here with different content"
      ok "/etc/billbull/$f already here, identical"
    else ok "/etc/billbull/$f will be copied"; fi
  done
  if [ -n "$GENENV" ]; then
    [ -e "$GENENV" ] && ok "$GENENV already here (kept)" || ok "$GENENV will be generated with a new EMAIL_ENC_KEY"
  fi
  old "test -f /etc/letsencrypt/live/$HOST/fullchain.pem" || die "no certificate for $HOST on $OLD"
  local end; end=$(old "openssl x509 -enddate -noout -in /etc/letsencrypt/live/$HOST/fullchain.pem" | cut -d= -f2)
  local days=$(( ( $(date -d "$end" +%s) - $(date +%s) ) / 86400 ))
  [ "$days" -lt 10 ] && warn "certificate for $HOST expires in $days days — run certbot right after the DNS switch" || ok "certificate valid $days more days"
  ls /etc/letsencrypt/accounts/acme-v02.api.letsencrypt.org/directory/ >/dev/null 2>&1 || die "no Let's Encrypt account on this server"
  echo "   old service: $(old "systemctl is-active billbull-$T" || true) / $(old "systemctl is-enabled billbull-$T" || true)"
  local oj; oj=$(old_jar)
  case "$oj" in ""|"$JAR"|"$OLDAPP/$JAR") ok "old unit runs the shared jar (same build as here)";;
    *) warn "old unit runs its own jar $oj — it will be copied to /root/billbull/jars/ and used here";; esac
  echo "   old working dir: $(old "systemctl show -p WorkingDirectory --value billbull-$T") (uploads are read from $OLDAPP/uploads)"
  echo "   flyway top on old: $(old "sudo -u postgres psql -d $DB -Atc \"select version from flyway_schema_history where success order by installed_rank desc limit 1\"" 2>/dev/null || echo none)"
  echo "   open POS sessions on old: $(old "sudo -u postgres psql -d $DB -Atc \"select count(*) from pos_sessions where status='OPEN'\"" 2>/dev/null || echo n/a) (they carry over; tills must just wait for the cutover)"
  echo "   db size: $(old "sudo -u postgres psql -Atc \"select pg_size_pretty(pg_database_size('$DB'))\"")   free here: $(df -h --output=avail / | tail -1)"
  local c; c=$(uploads_conflicts)
  [ -n "$c" ] && { echo "$c"; die "the uploads above exist on both servers with different content — resolve before moving"; }
  ok "uploads merge has no conflicts"
  nginx -t >/dev/null 2>&1 || die "nginx config here is already broken (nginx -t)"; ok "nginx -t"
  ok "pre-flight passed"
}

restore_db() {  # $1 dump file
  say "Restore $DB here (owner $OWNER)"
  sudo -u postgres createdb -O "$OWNER" "$DB"
  local toc; toc=$(sudo -u postgres pg_restore --list < "$1")
  if grep -q 'EXTENSION - btree_gist' <<<"$toc"; then
    psql_new -d "$DB" -c 'CREATE EXTENSION IF NOT EXISTS btree_gist' >/dev/null
  fi
  local rolearg=(); [ "$OWNER" != postgres ] && rolearg=(--role="$OWNER")
  local errs="$WORK/$T-$STAMP.restore-errors"
  sudo -u postgres pg_restore -d "$DB" --no-owner --no-acl "${rolearg[@]}" < "$1" 2> "$errs" || true
  # Only "must be owner of extension" (COMMENT ON EXTENSION as a non-superuser) is harmless.
  if grep -E 'ERROR' "$errs" | grep -vq 'must be owner of extension'; then
    cat "$errs"; die "pg_restore reported errors (above). Old server is stopped — run: $0 $T rollback"
  fi
  ok "restored"
}

compare_counts() {  # $1 old counts file
  sudo -u postgres psql -d "$DB" -At <<<"$COUNT_SQL" > "$WORK/$T-$STAMP.counts.new"
  if diff "$1" "$WORK/$T-$STAMP.counts.new" > "$WORK/$T-$STAMP.counts.diff"; then
    ok "row counts identical in all $(wc -l < "$1") tables"
  else
    cat "$WORK/$T-$STAMP.counts.diff"; die "row counts differ. Old server is stopped — run: $0 $T rollback"
  fi
}

write_unit() {
  say "systemd unit billbull-$T (port $PORT, heap $HEAP)"
  printf 'SERVER_PORT=%s\nSPRING_DATASOURCE_HIKARI_MAXIMUMPOOLSIZE=10\n' "$PORT" > "$PORTENV"; chmod 600 "$PORTENV"
  # alfahad's server (.38) has a local, uncommitted edit spring.flyway.enabled=false built into its jar
  # (its database has no Flyway history). This server's jar has it enabled, which fails on V37.
  [ "$T" = alfahad ] && echo 'SPRING_FLYWAY_ENABLED=false' >> "$PORTENV"
  {
    echo "[Unit]"
    echo "Description=BillBull - $T"
    echo "After=network.target postgresql.service"
    echo
    echo "[Service]"
    echo "User=root"
    echo "WorkingDirectory=$APP"
    for f in $ENVS; do echo "EnvironmentFile=/etc/billbull/$f"; done
    echo "EnvironmentFile=$PORTENV"
    echo "ExecStart=/usr/bin/java -Xms256m -Xmx$HEAP -jar $RUNJAR --spring.profiles.active=$PROFILE"
    echo "SuccessExitStatus=143"
    echo "TimeoutStopSec=60"
    echo "Restart=always"
    echo "RestartSec=10"
    echo "StandardOutput=journal"
    echo "StandardError=journal"
    echo
    echo "[Install]"
    echo "WantedBy=multi-user.target"
  } > "$UNIT"
  systemctl daemon-reload
  ok "$UNIT written"
}

start_and_wait() {
  say "Start billbull-$T"
  systemctl enable --now "billbull-$T"
  local i
  for i in $(seq 1 "$START_WAIT"); do
    port_listening "$PORT" && { ok "listening on $PORT after $((i*5))s"; return 0; }
    systemctl is-active --quiet "billbull-$T" || { journalctl -u "billbull-$T" -n 80 --no-pager; die "billbull-$T exited — see log above; run: $0 $T rollback"; }
    sleep 5
  done
  journalctl -u "billbull-$T" -n 80 --no-pager; die "not listening on $PORT after $((START_WAIT*5/60)) minutes; run: $0 $T rollback"
}

write_nginx() {
  say "nginx server block for $HOST → 127.0.0.1:$PORT"
  [ -f "$SITE" ] || : > "$SITE"
  ln -sf "$SITE" /etc/nginx/sites-enabled/billbull-consolidated
  cp "$SITE" "$WORK/billbull-consolidated.bak-$T-$STAMP"
  sed -i "/^# BEGIN $T\$/,/^# END $T\$/d" "$SITE"
  cat >> "$SITE" <<EOF
# BEGIN $T
server {
    listen 80;
    server_name $HOST;
    return 301 https://\$host\$request_uri;
}
server {
    listen 443 ssl;
    server_name $HOST;
    root /var/www/billbull;
    index index.html;
    client_max_body_size 300M;

    ssl_certificate /etc/letsencrypt/live/$HOST/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/$HOST/privkey.pem;
    include /etc/letsencrypt/options-ssl-nginx.conf;
    ssl_dhparam /etc/letsencrypt/ssl-dhparams.pem;

    include /etc/nginx/snippets/billbull-pos.conf;

    location / { try_files \$uri \$uri/ /index.html; }
    location /assets/ { expires 1y; add_header Cache-Control "public, immutable"; }
    location /uploads/ { proxy_pass http://127.0.0.1:$PORT/uploads/; }
    location /api/ {
        proxy_pass http://127.0.0.1:$PORT;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header Authorization \$http_authorization;
    }
}
# END $T
EOF
  if ! nginx -t 2>&1; then cp "$WORK/billbull-consolidated.bak-$T-$STAMP" "$SITE"; die "nginx -t failed, block removed again"; fi
  systemctl reload nginx
  local a b
  a=$(curl -sk --resolve "$HOST:443:127.0.0.1" "https://$HOST/" -o /dev/null -w '%{http_code}')
  b=$(curl -sk --resolve "$HOST:443:127.0.0.1" "https://$HOST/api/auth/login" -o /dev/null -w '%{http_code}')
  [ "$a" = 200 ] && ok "frontend 200" || warn "frontend returned $a"
  case "$b" in 4??) ok "backend answers ($b)";; *) warn "backend returned $b (502 = not reachable)";; esac
}

# Optional: make the OLD server's nginx forward this tenant here, so tills that still resolve the
# old IP during DNS propagation keep working. Edits only this tenant's 443 server block.
forward_old() {
  local file; file=$(old "grep -lE 'server_name[[:space:]]+$HOST;' /etc/nginx/sites-enabled/* 2>/dev/null | head -1" || true)
  [ -n "$file" ] || { warn "no nginx block for $HOST found on $OLD — skipping forward"; return 0; }
  file=$(old "readlink -f '$file'")
  say "Forward $HOST on $OLD ($file) → $NEW_IP"
  # The backup must NOT sit next to the live file: on .42 sites-enabled/billbull is a regular file, and
  # nginx loads every file in sites-enabled/ (a copy there = duplicate server blocks, nginx -t fails).
  local bak="$WORK/$(basename "$file").bak-move-$T-$STAMP"
  old "nginx -t" >/dev/null 2>&1 || { warn "nginx -t already fails on $OLD — not touching it, no forward"; return 0; }
  old "mkdir -p $WORK && cp '$file' '$bak'"
  echo "$OLD $file $bak" > "$WORK/$T.forward"
  old "cat > /tmp/nginx-fwd.awk" < "$(dirname "$(readlink -f "$0")")/nginx-forward.awk"
  old "awk -v host='$HOST' -v port='$OLDPORT' -v ip='$NEW_IP' -f /tmp/nginx-fwd.awk '$bak' > /tmp/nginx-fwd-$T && cp /tmp/nginx-fwd-$T '$file'" \
    || { old "cp '$bak' '$file'"; rm -f "$WORK/$T.forward"; warn "could not rewrite the block — left unchanged"; return 0; }
  if old "nginx -t" >/dev/null 2>&1; then
    old "systemctl reload nginx"; ok "old server now forwards $HOST here (graceful reload)"
  else
    old "nginx -t" 2>&1 | tail -3
    old "cp '$bak' '$file'"; rm -f "$WORK/$T.forward"; warn "nginx -t failed on $OLD — restored its file, no forward"
  fi
}

do_move() {
  preflight
  say "CUTOVER $T — the shop is offline from now until the end of this step"
  echo "   Make sure the shop has finished for the night (open tills will just reconnect later)."
  confirm "$T"

  say "Stop billbull-$T on $OLD"
  old "systemctl stop billbull-$T; systemctl disable billbull-$T 2>/dev/null; systemctl is-active billbull-$T" || true
  old "systemctl is-active --quiet billbull-$T" && die "billbull-$T still running on $OLD"
  ok "stopped and disabled on $OLD (heystar / GymBios untouched)"

  say "Dump $DB on $OLD"
  old "mkdir -p $WORK && chmod 700 $WORK && sudo -u postgres pg_dump -Fc -d $DB > $WORK/$T-$STAMP.dump && sudo -u postgres pg_restore --list < $WORK/$T-$STAMP.dump > /dev/null"
  old "sudo -u postgres psql -d $DB -At" <<<"$COUNT_SQL" > "$WORK/$T-$STAMP.counts.old"
  scp -q "root@$OLD:$WORK/$T-$STAMP.dump" "$WORK/"
  ok "dump $(du -h "$WORK/$T-$STAMP.dump" | cut -f1), $(wc -l < "$WORK/$T-$STAMP.counts.old") tables"

  say "Copy env files and certificate"
  for f in $ENVS; do [ -e "/etc/billbull/$f" ] || { scp -q "root@$OLD:/etc/billbull/$f" "/etc/billbull/$f"; chmod 600 "/etc/billbull/$f"; }; done
  if [ -n "$GENENV" ]; then
    [ -e "$GENENV" ] || { umask 077; printf 'EMAIL_ENC_KEY=%s\n' "$(openssl rand -base64 48 | tr -d '\n')" > "$GENENV"; }
    ENVS="$(basename "$GENENV")"
    ok "generated $GENENV (new EMAIL_ENC_KEY; any old encrypted SMTP/WhatsApp secret in $DB must be re-entered)"
  fi
  ok "env files: $ENVS"
  if [ ! -e "/etc/letsencrypt/live/$HOST" ]; then
    old "tar czf - -C /etc/letsencrypt archive/$HOST live/$HOST renewal/$HOST.conf" | tar xzf - -C /etc/letsencrypt
    local acc; acc=$(ls /etc/letsencrypt/accounts/acme-v02.api.letsencrypt.org/directory/ | head -1)
    sed -i "s/^account = .*/account = $acc/" "/etc/letsencrypt/renewal/$HOST.conf"
  fi
  openssl x509 -noout -subject -in "/etc/letsencrypt/live/$HOST/fullchain.pem" | grep -q "$HOST" || die "certificate copy failed"
  ok "certificate for $HOST in place"

  restore_db "$WORK/$T-$STAMP.dump"
  compare_counts "$WORK/$T-$STAMP.counts.old"

  say "Uploads"
  local c; c=$(uploads_conflicts); [ -n "$c" ] && { echo "$c"; die "upload conflicts appeared; run: $0 $T rollback"; }
  rsync -a --ignore-existing "root@$OLD:$OLDAPP/uploads/" "$APP/uploads/"
  ok "uploads merged into $APP/uploads"

  pick_jar; ok "jar: $RUNJAR"
  write_unit
  start_and_wait
  local fw; fw=$(psql_new -d "$DB" -c "select version from flyway_schema_history where success order by installed_rank desc limit 1" 2>/dev/null || echo none)
  ok "flyway top version here: $fw"
  write_nginx

  say "Optional: forward the old server's nginx for $HOST to here (covers DNS propagation)"
  if ask_forward; then forward_old; else echo "   skipped"; fi

  say "DONE on the server side. Now:"
  echo "   1. Hostinger DNS: set A record  $T  →  $NEW_IP"
  echo "   2. Log in at https://$HOST, search a product, make one POS sale + print, open an A4 PDF, check the logo."
  echo "   3. In ~15 minutes: $0 $T verify"
  echo "   Rollback (within the first hour, before real sales): $0 $T rollback"
}

do_verify() {
  say "Verify $T"
  local ip; ip=$(getent ahostsv4 "$HOST" | awk 'NR==1{print $1}')
  [ "$ip" = "$NEW_IP" ] && ok "DNS $HOST → $ip" || warn "DNS $HOST still → $ip (TTL not expired yet?)"
  systemctl is-active --quiet "billbull-$T" && ok "service active" || warn "service NOT active"
  local a; a=$(curl -s "https://$HOST/" -o /dev/null -w '%{http_code}') ; ok "public https://$HOST/ → $a"
  if [ "$ip" = "$NEW_IP" ]; then
    certbot renew --dry-run --no-random-sleep-on-renew --cert-name "$HOST" && ok "certificate renewal works from here" || warn "renewal dry-run failed — run: certbot --nginx -d $HOST"
  fi
  local e; e=$(journalctl -u "billbull-$T" --since "-30 min" --no-pager | grep -cE 'ERROR|Exception' || true); echo "   errors in last 30 min of log: $e"
}

do_rollback() {
  say "ROLLBACK $T to $OLD"
  echo "   Sales made here since the move are kept in a dump but NOT copied back automatically."
  confirm "rollback $T"
  if psql_new -c "select 1 from pg_database where datname='$DB'" | grep -q 1; then
    systemctl disable --now "billbull-$T" 2>/dev/null || true
    sudo -u postgres pg_dump -Fc -d "$DB" > "$WORK/$T-rollback-$STAMP.dump"
    psql_new -c "ALTER DATABASE $DB RENAME TO ${DB}_rolledback_$(date -u +%Y%m%d%H%M)"
    ok "here: stopped, dumped to $WORK/$T-rollback-$STAMP.dump, database renamed"
  fi
  [ -e "$UNIT" ] && mv "$UNIT" "$WORK/billbull-$T.service.rolledback-$STAMP" && systemctl daemon-reload
  sed -i "/^# BEGIN $T\$/,/^# END $T\$/d" "$SITE" 2>/dev/null || true; nginx -t >/dev/null 2>&1 && systemctl reload nginx
  if [ -f "$WORK/$T.forward" ]; then
    read -r _h f b < "$WORK/$T.forward"
    old "cp '$b' '$f' && nginx -t && systemctl reload nginx" && ok "old nginx block restored" && rm -f "$WORK/$T.forward"
  fi
  if [ "$T" = max ]; then
    ok "max was disabled on $OLD before the move — left disabled there; its old database is unchanged"
  else
    old "systemctl enable --now billbull-$T"
    sleep 60; old "systemctl is-active billbull-$T" && ok "running again on $OLD"
  fi
  echo "   Now set the Hostinger DNS A record $T back to $OLD."
}

case "$ACTION" in
  check)    preflight ;;
  move)     do_move ;;
  verify)   do_verify ;;
  rollback) do_rollback ;;
  *) die "unknown action '$ACTION' (check | move | verify | rollback)" ;;
esac
