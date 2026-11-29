-- Warehouse location control for direct purchase invoices (follows V157, which did GRNs).
--
--  * purchase_invoice_items.bin_id / bin_source: the bin picked for the line (before approval)
--    or the bin the stock went to (after approval), and why (LineLocationSource). Lines of an
--    invoice raised against a GRN post no stock and keep both NULL.
--
-- Additive and idempotent. Hibernate entity: PurchaseInvoiceItem.
DO $$
BEGIN
    IF to_regclass('public.purchase_invoice_items') IS NOT NULL THEN
        ALTER TABLE public.purchase_invoice_items ADD COLUMN IF NOT EXISTS bin_id bigint;
        ALTER TABLE public.purchase_invoice_items ADD COLUMN IF NOT EXISTS bin_source varchar(20);

        IF to_regclass('public.warehouse_bins') IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_purchase_invoice_items_bin') THEN
            ALTER TABLE public.purchase_invoice_items
                ADD CONSTRAINT fk_purchase_invoice_items_bin
                FOREIGN KEY (bin_id) REFERENCES public.warehouse_bins(id);
        END IF;
        CREATE INDEX IF NOT EXISTS idx_purchase_invoice_items_bin ON public.purchase_invoice_items(bin_id);
    END IF;
END $$;
