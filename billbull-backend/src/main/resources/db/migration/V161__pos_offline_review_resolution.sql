-- V161 — Offline POS review: who approved or resolved a held/blocked offline sale.
--
-- approved_*  a supervisor ordered the record to be posted through the normal checkout pipeline.
-- resolved_*  a supervisor closed the record WITHOUT posting it (state RESOLVED), with a note.
-- The record's payload and signature are never changed, and nothing is deleted.
--
-- Additive and idempotent.

DO $$
BEGIN
    IF to_regclass('pos_offline_sales') IS NOT NULL THEN
        ALTER TABLE pos_offline_sales ADD COLUMN IF NOT EXISTS approved_by     VARCHAR(150);
        ALTER TABLE pos_offline_sales ADD COLUMN IF NOT EXISTS approved_at     TIMESTAMPTZ;
        ALTER TABLE pos_offline_sales ADD COLUMN IF NOT EXISTS approval_note   VARCHAR(500);
        ALTER TABLE pos_offline_sales ADD COLUMN IF NOT EXISTS resolved_by     VARCHAR(150);
        ALTER TABLE pos_offline_sales ADD COLUMN IF NOT EXISTS resolved_at     TIMESTAMPTZ;
        ALTER TABLE pos_offline_sales ADD COLUMN IF NOT EXISTS resolution_note VARCHAR(500);
    END IF;
END $$;
