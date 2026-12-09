-- Purchase Invoice approval decision, shown by the Purchase Invoice Transaction Preview's
-- Approval Workflow card. (submitted_by/at and approved_by/at already exist.)
--
--  * approval_remarks: the approver's optional note when approving (and posting) the invoice.
--  * rejected_by / rejected_at / rejection_reason: the last rejection, which sends a
--    PENDING_APPROVAL invoice back to DRAFT. Cleared when it is resubmitted.
--
-- Existing rows stay NULL. Additive and idempotent.
-- Hibernate entity: purchase.invoice.PurchaseInvoice.
DO $$
BEGIN
    IF to_regclass('public.purchase_invoices') IS NOT NULL THEN
        ALTER TABLE public.purchase_invoices ADD COLUMN IF NOT EXISTS approval_remarks varchar(1000);
        ALTER TABLE public.purchase_invoices ADD COLUMN IF NOT EXISTS rejected_by varchar(255);
        ALTER TABLE public.purchase_invoices ADD COLUMN IF NOT EXISTS rejected_at timestamp;
        ALTER TABLE public.purchase_invoices ADD COLUMN IF NOT EXISTS rejection_reason varchar(1000);
    END IF;
END $$;
