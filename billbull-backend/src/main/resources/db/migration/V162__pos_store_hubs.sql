-- V162 — Store Hub (offline POS): the hubs a branch has enrolled.
--
-- A hub keeps a second copy of a shop's pending offline sales and deposits them here. It holds no
-- authority: the row stores only the PUBLIC half of the hub's signing key, a deposit can store a
-- record but never post it, and every record is still verified against the till's own key.
-- Rows are never deleted; a revoked hub stays so its deposits remain traceable
-- (pos_offline_sales.received_by = 'hub:<id>').
--
-- Additive and idempotent.

CREATE TABLE IF NOT EXISTS pos_store_hubs (
    id                  UUID PRIMARY KEY,
    tenant_db           VARCHAR(128) NOT NULL DEFAULT current_database(),
    branch_id           BIGINT       NOT NULL,
    name                VARCHAR(100) NOT NULL,
    public_key_spki     TEXT         NOT NULL,
    public_key_sha256   VARCHAR(64)  NOT NULL,
    status              VARCHAR(16)  NOT NULL,
    enrolled_by         VARCHAR(150),
    enrolled_at         TIMESTAMPTZ  NOT NULL DEFAULT now(),
    revoked_by          VARCHAR(150),
    revoked_at          TIMESTAMPTZ,
    revoke_reason       VARCHAR(500),
    last_deposit_at     TIMESTAMPTZ,
    CONSTRAINT ck_pos_store_hubs_status CHECK (status IN ('ACTIVE', 'REVOKED'))
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_pos_store_hubs_pub ON pos_store_hubs (public_key_sha256);
CREATE INDEX IF NOT EXISTS ix_pos_store_hubs_branch ON pos_store_hubs (branch_id);
