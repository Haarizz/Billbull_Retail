# Fleet reporting: clients appear in admin.billbull.app by themselves

Each client server runs `billbull-fleet-reporter.py` every minute. It posts the list of client
backends on that server to `POST /api/fleet/report`. The panel:

- **adds any client it doesn't know** (status *Onboarding*, no plan, no agent secret, so nothing is
  enforced on it and no calls are made to it). Code = the backend's Spring profile
  (`client1` = nest), name = its subdomain; both name and details can be edited in the panel.
- **shows it on the live clients page** while it has no platform agent: *Online* (a till has a heartbeat in
  the last 3 minutes), *Running*, *Down*, or *No report* (3 minutes without a report), with tills,
  open till sessions and today's invoices.

A new client set up on the server shows up within a minute. **Clients → New client** still works for
registering one before it exists. Archive a client to hide it; reports don't bring it back.

**Not available without the agent:** who is signed in, devices, people online. For those, connect
the client (DEPLOYMENT.md §6): open it → rotate the agent secret → add the env lines and nginx
block → deploy the current build. Once the agent answers, it replaces the server report.

The platform never logs in to a server and stores no server password. The reporter is read-only.

## Control plane

1. Add to `/etc/billbull/platform.env`: `PLATFORM_FLEET_TOKEN=<openssl rand -hex 32>`.
2. Deploy the platform jar (Flyway `V5__fleet_reports`) and the admin build; restart
   `billbull-platform`. `platform.fleet.auto-register=false` turns automatic adding off.

## Each client server (restarts nothing)

```bash
install -d /usr/local/lib/billbull
install -m 644 billbull-fleet-reporter.py /usr/local/lib/billbull/
install -m 644 billbull-fleet-reporter.service billbull-fleet-reporter.timer /etc/systemd/system/
umask 077; cat > /etc/billbull/fleet-reporter.env <<'EOF'
FLEET_URL=https://admin.billbull.app/api/fleet/report
FLEET_TOKEN=<same value as PLATFORM_FLEET_TOKEN>
FLEET_SERVER=62.72.59.119
EOF
set -a; . /etc/billbull/fleet-reporter.env; set +a
python3 -I /usr/local/lib/billbull/billbull-fleet-reporter.py --dry-run   # check the list
systemctl daemon-reload && systemctl enable --now billbull-fleet-reporter.timer
journalctl -u billbull-fleet-reporter -n 20
```

Remove: `systemctl disable --now billbull-fleet-reporter.timer`, then delete the four files.
