-- Sales invoice workflow stamps, shown by the invoice preview's Document Workflow card
-- (the invoice analog of V170-V174).
--
--  * posted_by / posted_at: who confirmed (posted) the invoice, the DRAFT -> POSTED / PAID /
--    PARTIALLY_PAID / CONFIRMED transition that posts the ledger and the delivery note.
--  * cancelled_by / cancelled_at / cancellation_reason: who cancelled it and why.
--
-- Existing rows stay NULL (the preview then shows the step without a name). Additive and idempotent.
-- Hibernate entity: sales.invoice.SalesInvoice.
DO $$
BEGIN
    IF to_regclass('public.sales_invoices') IS NOT NULL THEN
        ALTER TABLE public.sales_invoices ADD COLUMN IF NOT EXISTS posted_by varchar(150);
        ALTER TABLE public.sales_invoices ADD COLUMN IF NOT EXISTS posted_at timestamp;
        ALTER TABLE public.sales_invoices ADD COLUMN IF NOT EXISTS cancelled_by varchar(150);
        ALTER TABLE public.sales_invoices ADD COLUMN IF NOT EXISTS cancelled_at timestamp;
        ALTER TABLE public.sales_invoices ADD COLUMN IF NOT EXISTS cancellation_reason varchar(1000);
    END IF;
END $$;
