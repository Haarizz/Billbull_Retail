-- Quotation approval workflow stamps, shown by the Quotation Transaction Preview's
-- Approval Workflow card (the sales analog of V167 on purchase invoices).
--
--  * submitted_by / submitted_at: who sent the quotation for approval (DRAFT -> PENDING_APPROVAL).
--  * approved_by / approved_at / approval_remarks: the approver and their optional note.
--  * rejected_by / rejected_at / rejection_reason: the last rejection (PENDING_APPROVAL -> REJECTED).
--
-- A new submission clears the previous decision; a revision clears all of them.
-- Existing rows stay NULL (the preview then shows the step without a name). Additive and idempotent.
-- Hibernate entity: sales.quotation.Quotation.
DO $$
BEGIN
    IF to_regclass('public.sales_quotations') IS NOT NULL THEN
        ALTER TABLE public.sales_quotations ADD COLUMN IF NOT EXISTS submitted_by varchar(255);
        ALTER TABLE public.sales_quotations ADD COLUMN IF NOT EXISTS submitted_at timestamp;
        ALTER TABLE public.sales_quotations ADD COLUMN IF NOT EXISTS approved_by varchar(255);
        ALTER TABLE public.sales_quotations ADD COLUMN IF NOT EXISTS approved_at timestamp;
        ALTER TABLE public.sales_quotations ADD COLUMN IF NOT EXISTS approval_remarks varchar(1000);
        ALTER TABLE public.sales_quotations ADD COLUMN IF NOT EXISTS rejected_by varchar(255);
        ALTER TABLE public.sales_quotations ADD COLUMN IF NOT EXISTS rejected_at timestamp;
        ALTER TABLE public.sales_quotations ADD COLUMN IF NOT EXISTS rejection_reason varchar(1000);
    END IF;
END $$;
