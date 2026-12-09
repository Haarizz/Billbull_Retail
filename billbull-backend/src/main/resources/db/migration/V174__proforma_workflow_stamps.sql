-- Proforma invoice workflow stamps, shown by the Proforma preview's Document Workflow card
-- (the proforma analog of V170-V173).
--
--  * issued_by: who issued the proforma (DRAFT -> ISSUED, which is when it starts reserving
--    stock); issued_at already exists.
--  * cancelled_by / cancelled_at / cancellation_reason: who cancelled it and why.
--
-- Existing rows stay NULL (the preview then shows the step without a name). Additive and idempotent.
-- Hibernate entity: sales.proforma.ProformaInvoice.
DO $$
BEGIN
    IF to_regclass('public.proforma_invoices') IS NOT NULL THEN
        ALTER TABLE public.proforma_invoices ADD COLUMN IF NOT EXISTS issued_by varchar(150);
        ALTER TABLE public.proforma_invoices ADD COLUMN IF NOT EXISTS cancelled_by varchar(150);
        ALTER TABLE public.proforma_invoices ADD COLUMN IF NOT EXISTS cancelled_at timestamp;
        ALTER TABLE public.proforma_invoices ADD COLUMN IF NOT EXISTS cancellation_reason varchar(1000);
    END IF;
END $$;
