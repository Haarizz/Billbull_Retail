-- GRN QC approval workflow stamps, shown by the GRN Transaction Preview's Approval Workflow card.
--
--  * qc_submitted_at / qc_submitted_by: when and by whom a DRAFT GRN was sent for QC.
--  * qc_decided_at / qc_decided_by / qc_remarks: the QC approver's decision (approve, or reject
--    back to draft) and their remarks. A rejection also sets qc_rejected = true; resubmitting clears it.
--  * posted_at / posted_by: when and by whom the GRN was posted to stock.
--
-- Existing rows stay NULL (processed before this was recorded). Additive and idempotent.
-- Hibernate entity: purchase.grn.GrnEntity.
DO $$
BEGIN
    IF to_regclass('public.grns') IS NOT NULL THEN
        ALTER TABLE public.grns ADD COLUMN IF NOT EXISTS qc_submitted_at timestamp;
        ALTER TABLE public.grns ADD COLUMN IF NOT EXISTS qc_submitted_by varchar(255);
        ALTER TABLE public.grns ADD COLUMN IF NOT EXISTS qc_decided_at timestamp;
        ALTER TABLE public.grns ADD COLUMN IF NOT EXISTS qc_decided_by varchar(255);
        ALTER TABLE public.grns ADD COLUMN IF NOT EXISTS qc_remarks varchar(1000);
        ALTER TABLE public.grns ADD COLUMN IF NOT EXISTS qc_rejected boolean;
        ALTER TABLE public.grns ADD COLUMN IF NOT EXISTS posted_at timestamp;
        ALTER TABLE public.grns ADD COLUMN IF NOT EXISTS posted_by varchar(255);
    END IF;
END $$;
