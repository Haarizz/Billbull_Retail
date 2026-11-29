# BillBull VPS consolidation: audit and night plan

Surveyed read-only on 2026-11-25.

**Progress (2026-11-29, 03:30–03:55 UTC):**
- Done: scripts copied to `/root/consolidation`; .119's key authorized on .42, .38 and 189
  (old `authorized_keys` saved as `authorized_keys.bak-consolidation`); safety backup (87 MB) copied to 189 and
  verified; 4 GB swap on; all 7 `check`s passed.
- **hilite and max moved** to .119 (8094, 8095), running, row counts identical, Flyway 137. Disabled on .42.
  Their DNS records still need to change to 62.72.59.119.
- Fixed during the run: (1) the forward step saved its nginx backup inside `.42:/etc/nginx/sites-enabled/`, which
  broke `nginx -t` there (moved out at once, live file unchanged); backups now go to `/root/backups/move/`.
  (2) Answers to the prompts are read from the terminal, or set with `CONFIRM=<name> FORWARD=y` for an unattended
  run. (3) nest keeps its own jar (`523befee`), which is copied to `/root/billbull/jars/`.
- hilite and max DNS switched by the user; `verify` passed for both (DNS, HTTPS, certificate renewal, 0 errors).
- **04:06–04:16 UTC: alamwag, bikevillage, nest, albadar moved** (all row counts identical, Flyway 137, 0 errors),
  each forwarded from its old server's nginx, so they work before their DNS changes. nest runs `523befee`.
- `verify` now passes `--no-random-sleep-on-renew` (certbot otherwise waits up to 8 min without a terminal).
- **Still to do:** DNS for alamwag, bikevillage, nest, albadar → 62.72.59.119, then `verify` each; **alfahad** (in use
  at 08:05 UAE, moved after closing); Night 1 steps (postgres, jvm, agi, firewall, nightly) tonight. Postgres is at
  72/100 connections until the `postgres` step raises it to 200.
- DNS for alamwag, bikevillage, nest, albadar switched; `verify` passed for all four.
- **alfahad: first move failed** (04:31 UTC, about 5 minutes offline, rolled back). Cause: .38 has an uncommitted
  `spring.flyway.enabled=false` in `application-alfahad.properties` (its database has no Flyway history), so .119's
  jar ran Flyway and failed on V37. The script now sets `SPRING_FLYWAY_ENABLED=false` for alfahad. After a rehearsal
  on a database copy, it **moved successfully** about 04:43 UTC. **All 15 clients are now served from .119**
  (agi still stopped). Keep alfahad's Flyway off until its database is baselined.
- **Still to do:** DNS for alfahad → 62.72.59.119, then `verify`; Night 1 steps (postgres, jvm, agi, firewall,
  nightly); then the "day after" checks.

**Goal:** every BillBull client runs on **62.72.59.119** (8 CPU / 32 GB / 400 GB).

**Decided:**
- **heystar** stays on 77.37.54.38 and **GymBios QA** stays on 77.37.49.42. Neither is touched.
- **GymBios production, admin.billbull.app and test.billbull.app** (the sandbox tenant, `billbull-sandbox.service`)
  stay on 189.72.155.179, which also becomes the off-server backup target. The sandbox is **not** moved to .119
  and none of the scripts touch it.
- **agi, hilite and max** are fixed and run on .119 like every other client.

Scripts are in [`scripts/`](scripts/):

| Script | Runs on | What it does |
|---|---|---|
| `phase0-prepare-119.sh` | .119 | Night 1: backup, SSH keys, swap, Postgres tuning, memory caps, agi, firewall, nightly backup |
| `move-tenant.sh <tenant> check / move / verify / rollback` | .119 | Moves one client, with checks and rollback |
| `nginx-forward.awk` | used by move-tenant | Optional: the old server forwards a moved client to .119 while DNS propagates |
| `billbull-nightly-backup.sh` | .119 (installed by phase 0) | Every night: all databases + config + uploads pushed to 189 |

## 1. Where things are today

| Server | BillBull clients | Not BillBull (left alone) |
|---|---|---|
| **62.72.59.119** (target) | royaltools 8080, leroyalflowers 8081, leroyalgifts 8082, demo 8083, agi 8085 (stopped), helenz 8086, qa 8087, geebu 8088 | — |
| 77.37.49.42 | nest 8081, albadar 8084, hilite (stopped), max (disabled, unused) | GymBios QA (`qa.gymbios.com`, port 9080, `gymbios*` DBs, Docker) |
| 77.37.54.38 | alfahad 8081, bikevillage 8082, alamwag 8083 | heystar `hf-tcp-gateway-service` (8080, 10010, 10011) |
| 189.72.155.179 (stays) | admin platform, test.billbull.app sandbox: both stay here | GymBios production |

Every BillBull server runs the same code (commit `67004d76`, jar built 2026-11-13), PostgreSQL 16.15 and
Flyway 137. So moving a client is a copy, **not an upgrade**. Its databases are small (17–47 MB), so each client
is down for about 10 minutes.

## 2. What the survey found, and how the plan handles it

| # | Finding | Handled by |
|---|---|---|
| 1 | **No BillBull backups on any server** | Night 1: full safety backup copied to 189, then a nightly backup to 189 (22:30 UTC) |
| 2 | **agi and hilite were not broken.** Each was stopped by a person (agi 2026-11-24 06:19 UTC, hilite 2026-11-17 during maintenance). Java exits with code 143 on stop, which systemd marks as "failed". Both DBs are healthy at Flyway 137 | agi is started on Night 1; hilite is moved on Night 3. Every unit gets `SuccessExitStatus=143` so a normal stop no longer shows "failed" |
| 3 | Java has no memory limit (each JVM may grow to 8 GB) and there's no swap | `-Xmx1g` (1.5 GB for royaltools, leroyalflowers, leroyalgifts) and 4 GB swap |
| 4 | Postgres `max_connections=100`, but 15 clients × pool 25 = 375 | `max_connections=200` and pool 10 per client (`SPRING_DATASOURCE_HIKARI_MAXIMUMPOOLSIZE`) |
| 5 | Backends on .119 are reachable from the internet directly (`*:8080-8088`, ufw off) | ufw: only 22, 80, 443 |
| 6 | Old servers use ports that are already taken on .119 | New ports 8089–8094 via `SERVER_PORT` in a separate `<tenant>-119.env`; copied env files stay byte-identical |
| 7 | Old DB copies on .42 have the same names as live .119 DBs (`billbull_helenz`, `billbull_geebu`, `billbull_agi`) | The script moves only the named databases and **refuses to overwrite** an existing one |
| 8 | Uploads: .42 clients share one folder, .38 clients use `uploads/<tenant>/` | Merged into the .119 uploads folder. Files are UUID-named; the script stops if any same-named file differs |
| 9 | Database logins | **Already tested:** the `billbull` role password (.38 clients) and the `postgres` password (.42 clients) both log in on .119 today. No password changes needed |
| 10 | alfahad's DB has no Flyway history table | Same jar, same env, same data: it behaves exactly as it does today. Nothing to change |

## 3. End state on 62.72.59.119

| Client | Port | Heap | Comes from | Night |
|---|---|---|---|---|
| royaltools | 8080 | 1.5 GB | already here | 1 (limits only) |
| leroyalflowers | 8081 | 1.5 GB | already here | 1 |
| leroyalgifts | 8082 | 1.5 GB | already here | 1 |
| demo | 8083 | 1 GB | already here | 1 |
| agi | 8085 | 1 GB | already here, started again | 1 |
| helenz | 8086 | 1 GB | already here | 1 |
| qa | 8087 | 1 GB | already here | 1 |
| geebu | 8088 | 1 GB | already here | 1 |
| nest | **8089** | 1 GB | 77.37.49.42 | 3 |
| albadar | **8090** | 1 GB | 77.37.49.42 | 3 |
| alfahad | **8091** | 1 GB | 77.37.54.38 | 2 |
| bikevillage | **8092** | 1 GB | 77.37.54.38 | 2 |
| alamwag | **8093** | 1 GB | 77.37.54.38 | 2 |
| hilite | **8094** | 1 GB | 77.37.49.42 | 3 |
| max | **8095** | 1 GB | 77.37.49.42 (unused; DB at Flyway V38, new `EMAIL_ENC_KEY`) | 3 |

Memory: 15 JVMs ≈ 21 GB, plus Postgres ≈ 3 GB, plus OS/Chromium ≈ 3 GB, comes to about 27 GB of 31 GB, plus 4 GB swap.

## 4. Before Night 1 (daytime, no downtime)

1. **Lower the DNS TTL to 300** in Hostinger hPanel (billbull.app uses Hostinger's `dns-parking.com`
   nameservers). Do it **at least as long before the move as the current TTL** (check the TTL column; it is often
   several hours). Records:
   `nest`, `albadar`, `hilite`, `max`, `alfahad`, `bikevillage`, `alamwag`.
2. Tell the 5 moving shops in use (hilite and max have no active shop): "maintenance tonight after closing, about 10 minutes, nothing to change on your side".
   Tills, the print agent and BillBull POS desktop all use `<client>.billbull.app`, not an IP.
3. Copy the scripts to .119 (from this PC, in Git Bash; it asks for the root password):
   ```bash
   scp -r docs/vps-consolidation/scripts root@62.72.59.119:/root/consolidation
   ssh root@62.72.59.119 'chmod +x /root/consolidation/*.sh'
   ```
4. On .119, run the steps that cause no downtime:
   ```bash
   cd /root/consolidation
   ./phase0-prepare-119.sh backup     # full safety backup (~2 min)
   ./phase0-prepare-119.sh sshkeys    # asks each other server's root password once
   ./phase0-prepare-119.sh offsite    # copies the backup to 189, verifies checksums
   ./phase0-prepare-119.sh swap
   for t in alamwag bikevillage alfahad albadar nest hilite max; do ./move-tenant.sh $t check; done
   ```
   Every `check` must end with "pre-flight passed". It's read-only on all servers.

## 5. Night 1: prepare .119 (~45 min, each .119 client blips ~1 min once)

```bash
cd /root/consolidation
./phase0-prepare-119.sh postgres   # Postgres restart, a few seconds
./phase0-prepare-119.sh jvm        # restarts the running .119 clients one at a time, waits for each
./phase0-prepare-119.sh agi        # agi back online (DNS already points here)
./phase0-prepare-119.sh firewall
./phase0-prepare-119.sh nightly    # installs + runs the first nightly backup to 189
./phase0-prepare-119.sh status
```
Check: royaltools, leroyalflowers, agi log in and print. `status` shows every unit `active`.

## 6. Night 2: the three 77.37.54.38 clients (~25 min each)

For **alamwag**, then **bikevillage**, then **alfahad**:
```bash
./move-tenant.sh alamwag move
```
The script runs the pre-flight again and asks you to type the client name. Then it:
1. stops and disables the client on the old server (heystar untouched);
2. dumps the database, copies it, restores it, and compares the row count of every table;
3. copies the env files byte-for-byte, the Let's Encrypt certificate and the uploads;
4. writes the systemd unit and starts it, waits for the port and checks the Flyway version;
5. adds the nginx block, tests with `nginx -t`, reloads, and tests the site locally;
6. offers to make the old server forward this client to .119 during DNS propagation (recommended: `y`).

Then, by hand:
- Hostinger DNS: change the A record for `alamwag` to **62.72.59.119**.
- Log in, search a product, do one POS sale and print, open an A4 PDF, check the logo.
- After ~15 minutes: `./move-tenant.sh alamwag verify`. This checks DNS, HTTPS, certificate renewal and recent errors.

## 7. Night 3: the 77.37.49.42 clients

**hilite** and **max** first (no shop uses them, so nobody is affected), then **albadar**, then **nest**, with the
same steps as Night 2.

`./move-tenant.sh max move` differs in two ways:
- It **generates `/etc/billbull/max.env` with a new `EMAIL_ENC_KEY`**, because max has no env file on the old
  server and the current code refuses to start without one. If max ever stored an SMTP password or WhatsApp
  token, re-enter it in Settings after the move.
- Its **first start runs about 100 migrations** (V38 → 137), so the script waits up to 15 minutes. If it fails,
  no shop is affected: the original `billbull_max` on 77.37.49.42 is only read, never changed. Run
  `./move-tenant.sh max rollback` (it leaves max disabled on the old server), send me the log in
  `/root/backups/move/`, and try again.

GymBios QA on .42 isn't touched.
The only things the script does there are stop/disable `billbull-<client>`, read its DB, files and certificate, and
optionally rewrite that client's own nginx block with a graceful reload.

If Night 2 goes smoothly, Night 3 can follow on the same night.

## 8. Rollback (any client)

```bash
./move-tenant.sh <client> rollback
```
It saves a dump of the .119 copy (so nothing is lost), renames that database, removes the unit and nginx block,
restores the old server's nginx file and starts the client on the old server again. Then switch the DNS record
back. **Decide within the first hour.** Sales taken on .119 after the move are in that dump and are not copied
back automatically.

## 9. The day after each night

- `./phase0-prepare-119.sh status`: memory per client, swap use, Postgres connections.
- `journalctl -u 'billbull-*' --since yesterday | grep -c OutOfMemoryError` must be 0. If not, raise that
  client's `-Xmx` in `/etc/systemd/system/billbull-<t>.service.d/zz-consolidation.conf` (or its unit for
  moved clients), then run `systemctl daemon-reload` and restart it after hours.
- `tail /var/log/billbull-backup.log` should show `end status=0`, and on 189, `ls /root/backups/billbull-119`.
- After 7 quiet days: delete `/root/backups/move/*.dump` on the old servers. The disabled BillBull units and
  forwarding nginx blocks there can stay or be removed. heystar and GymBios QA keep running there.

## 10. Later (not part of these nights)

- Change the root password, which is shared and the same on all four servers, and move to SSH keys.
- admin.billbull.app: when each client is connected, its agent URL is `http://127.0.0.1:<port>` above.
