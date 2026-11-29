#!/usr/bin/env python3
"""BillBull fleet reporter: tells admin.billbull.app which client backends this server runs.

Runs on each client server every minute (billbull-fleet-reporter.timer). Read-only: it reads the
systemd units, the backend configuration, the nginx server names and a few counts from each client
database (in a READ ONLY session). It restarts and changes nothing, and never sends a password, key
or business record. Standard library only.

  billbull-fleet-reporter.py --dry-run     print the report instead of sending it

Environment (/etc/billbull/fleet-reporter.env):
  FLEET_URL     https://admin.billbull.app/api/fleet/report
  FLEET_TOKEN   the same value as PLATFORM_FLEET_TOKEN on the control plane
  FLEET_SERVER  how this server is named in the panel (default: hostname)
  FLEET_TIMEZONE  the zone the backends store wall-clock times in (default: Asia/Dubai, which
                  BillbullBackendApplication forces on the JVM whatever the server's own zone is)
"""
import datetime as dt
import glob
import json
import os
import re
import shlex
import socket
import subprocess
import sys
import urllib.request
import zipfile
from zoneinfo import ZoneInfo

ONLINE_SECONDS = 180
ZONE_NAME = os.environ.get("FLEET_TIMEZONE") or "Asia/Dubai"
SAFE_DB = re.compile(r"^[A-Za-z0-9_]+$")


def run(args, env=None):
    return subprocess.run(args, capture_output=True, text=True, timeout=30, cwd="/",
                          env={**os.environ, **(env or {})})


def read_pairs(text):
    pairs = {}
    for line in text.splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            key, value = line.split("=", 1)
            pairs[key.strip()] = value.strip().strip('"').strip("'")
    return pairs


def unit_config(path):
    """ExecStart words, working directory and merged environment of one unit (drop-ins included)."""
    unit = os.path.basename(path)
    args, cwd, env = [], "/", {}
    for line in run(["systemctl", "cat", unit]).stdout.splitlines():
        key, _, value = line.strip().partition("=")
        if key == "ExecStart" and value:
            args = shlex.split(value)
        elif key == "WorkingDirectory":
            cwd = value
        elif key == "EnvironmentFile":
            try:
                with open(value.lstrip("-"), encoding="utf-8", errors="replace") as f:
                    env.update(read_pairs(f.read()))
            except OSError:
                pass
        elif key == "Environment":
            for item in shlex.split(value):
                env.update(read_pairs(item))
    return args, cwd, env


def profile_properties(jar, cwd, profile):
    """The profile's properties as packaged in the running jar, else from the source tree."""
    name = "application-%s.properties" % profile
    try:
        with zipfile.ZipFile(jar) as z:
            return read_pairs(z.read("BOOT-INF/classes/" + name).decode("utf-8", "replace"))
    except (OSError, KeyError, zipfile.BadZipFile):
        pass
    try:
        with open(os.path.join(cwd, "src/main/resources", name), encoding="utf-8", errors="replace") as f:
            return read_pairs(f.read())
    except OSError:
        return {}


def nginx_hosts():
    """backend port -> host names of the server blocks that proxy to it."""
    hosts, depth, block = {}, 0, None
    for raw in run(["nginx", "-T"]).stdout.splitlines():
        line = raw.split("#", 1)[0].strip()
        if block is None and re.match(r"server\s*\{", line):
            block = {"depth": depth, "names": [], "ports": set()}
        if block is not None:
            m = re.match(r"server_name\s+(.+);", line)
            if m:
                block["names"] += [n for n in m.group(1).split() if re.match(r"^[a-z0-9.-]+\.[a-z]{2,}$", n)]
            block["ports"].update(int(p) for p in re.findall(r"proxy_pass\s+http://(?:127\.0\.0\.1|localhost):(\d+)", line))
        depth += line.count("{") - line.count("}")
        if block is not None and depth <= block["depth"]:
            for port in block["ports"]:
                known = hosts.setdefault(port, [])
                known += [n for n in block["names"] if n not in known]
            block = None
    return hosts


def query(database, sql):
    """One JSON value from a read-only session."""
    result = run(["runuser", "-u", "postgres", "--", "psql", "-X", "-v", "ON_ERROR_STOP=1", "-d", database, "-Atc", sql],
                 env={"PGOPTIONS": "-c default_transaction_read_only=on -c statement_timeout=5000 -c TimeZone=" + ZONE_NAME})
    if result.returncode != 0:
        raise RuntimeError((result.stderr.strip().splitlines() or ["psql failed"])[0][:200])
    out = result.stdout.strip()
    return json.loads(out) if out else None


def utc(local_text):
    """The backends store wall-clock time in ZONE_NAME; report it as UTC."""
    if not local_text:
        return None
    local = dt.datetime.fromisoformat(local_text).replace(tzinfo=ZoneInfo(ZONE_NAME))
    return local.astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def database_figures(database):
    now = dt.datetime.now(ZoneInfo(ZONE_NAME))
    cutoff = (now - dt.timedelta(seconds=ONLINE_SECONDS)).strftime("%Y-%m-%d %H:%M:%S")
    midnight = now.strftime("%Y-%m-%d 00:00:00")
    figures, errors, activity = {}, {}, []

    def section(name, work):
        try:
            work()
        except Exception as e:  # one failing query must not hide the others
            errors[name] = str(e)[:200]

    def terminals():
        row = query(database, """
            SELECT json_build_object(
                     'online', count(*) FILTER (WHERE last_heartbeat_at >= '%s'),
                     'total', count(*),
                     'last', max(last_heartbeat_at)::timestamp)
            FROM pos_terminals WHERE status NOT IN ('DECOMMISSIONED', 'ARCHIVED')""" % cutoff)
        figures["pos"] = {"terminalsOnline": row["online"], "terminalsTotal": row["total"]}
        activity.append(utc(row["last"]))

    def sessions():
        rows = query(database, """
            SELECT coalesce(json_agg(x), '[]'::json) FROM (
              SELECT s.id, coalesce(s.opened_by_display_name, s.opened_by) AS cashier,
                     s.counter_name AS "counterName", s.branch_name AS "branchName",
                     s.opened_at::timestamp AS "openedAt", s.last_activity_at::timestamp AS "lastActivityAt"
              FROM pos_sessions s WHERE s.status = 'OPEN' ORDER BY s.opened_at DESC LIMIT 30) x""")
        for row in rows:
            row["openedAt"] = utc(row["openedAt"])
            row["lastActivityAt"] = utc(row["lastActivityAt"])
            activity.append(row["lastActivityAt"])
        figures["openPosSessions"] = rows

    def sales():
        row = query(database, """
            SELECT json_build_object(
                     'today', count(*) FILTER (WHERE created_at >= '%s'),
                     'last', max(created_at)::timestamp)
            FROM sales_invoices""" % midnight)
        figures["sales"] = {"invoicesToday": row["today"], "lastInvoiceAt": utc(row["last"])}
        activity.append(figures["sales"]["lastInvoiceAt"])

    section("terminals", terminals)
    section("openPosSessions", sessions)
    section("sales", sales)
    figures["lastActivityAt"] = max((a for a in activity if a), default=None)
    figures["errors"] = errors
    return figures


def listening(port):
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=2):
            return True
    except OSError:
        return False


def clients():
    hosts = nginx_hosts()
    found = []
    for path in sorted(glob.glob("/etc/systemd/system/billbull-*.service")):
        unit = os.path.basename(path)[: -len(".service")]
        args, cwd, env = unit_config(path)
        jar = next((a for a in args if a.endswith(".jar") and "billbull-backend" in a), None)
        if not jar:
            continue  # not a client backend (backup job, this reporter, the platform itself)
        state = run(["systemctl", "is-active", unit]).stdout.strip()
        enabled = run(["systemctl", "is-enabled", unit]).stdout.strip()
        if state != "active" and enabled != "enabled":
            continue  # retired unit, e.g. left behind after a move to another server
        options = dict(a[2:].split("=", 1) for a in args if a.startswith("--") and "=" in a)
        profile = options.get("spring.profiles.active") or env.get("SPRING_PROFILES_ACTIVE")
        code = env.get("BILLBULL_TENANT_CODE") or (profile or unit[len("billbull-"):]).split(",")[0]
        jar_path = os.path.join(cwd, jar)
        props = profile_properties(jar_path, cwd, profile.split(",")[0]) if profile else {}
        port_text = options.get("server.port") or env.get("SERVER_PORT") or props.get("server.port") or "8080"
        port = int(port_text) if port_text.isdigit() else 8080
        url = env.get("SPRING_DATASOURCE_URL") or props.get("spring.datasource.url") or ""
        placeholder = re.match(r"^\$\{([A-Z0-9_]+)(?::(.*))?\}$", url)
        if placeholder:
            url = env.get(placeholder.group(1), placeholder.group(2) or "")
        match = re.match(r"^jdbc:postgresql://[^/]+/([^?;]+)", url)
        database = match.group(1) if match and SAFE_DB.match(match.group(1)) else None
        entry = {"code": code.lower(), "unit": unit, "state": state, "port": port,
                 "listening": listening(port), "database": database, "hosts": hosts.get(port, [])}
        if database:
            entry.update(database_figures(database))
        found.append(entry)
    return found


def main():
    report = {"server": os.environ.get("FLEET_SERVER") or socket.gethostname(), "clients": clients()}
    if "--dry-run" in sys.argv:
        print(json.dumps(report, indent=1))
        return
    url, token = os.environ.get("FLEET_URL", ""), os.environ.get("FLEET_TOKEN", "")
    if not url.startswith("https://") or not token:
        sys.exit("FLEET_URL (https) and FLEET_TOKEN are required")
    request = urllib.request.Request(url, data=json.dumps(report).encode(), method="POST",
                                     headers={"Content-Type": "application/json", "X-Fleet-Token": token,
                                              "User-Agent": "billbull-fleet-reporter"})
    with urllib.request.urlopen(request, timeout=30) as response:
        answer = json.load(response)
    if answer.get("added") or answer.get("skipped"):
        print("added=%s skipped=%s" % (answer.get("added"), answer.get("skipped")))


if __name__ == "__main__":
    main()
