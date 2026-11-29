-- What each server's reporter (docs/superadmin/billbull-fleet-reporter.py) last said about a client.
-- One row per client code, overwritten by every report.
CREATE TABLE IF NOT EXISTS fleet_reports (
    code        varchar(40)  PRIMARY KEY,
    server      varchar(120) NOT NULL,
    tenant_id   bigint       NOT NULL REFERENCES tenants (id),
    report      text         NOT NULL,
    reported_at timestamptz  NOT NULL
);
