-- Goods Return Voucher (GRV): goods sent back to a vendor against a posted GRN or a posted
-- stock-receiving purchase invoice. Builds on the purchase_returns / purchase_return_items
-- tables the earlier debit-note skeleton created (no UI ever wrote to them).
--
--  * purchase_returns: source document, vendor/warehouse ids, settlement mode (DEBIT_NOTE when
--    the goods were already invoiced, GRN_CLEARING when the GRN was not), lifecycle stamps.
--    debit_note_number stays as the legacy unique column and now always mirrors grv_number,
--    so the NOT NULL is relaxed for safety rather than relied on.
--  * purchase_return_items: product/source-line link, unit, base quantity, carrying cost.
--  * purchase_return_allocations: the exact stock identities (bin / batch / serial) each
--    line took out, so a reversal puts back exactly what was removed.
--
-- Status and document-type CHECK constraints that Hibernate generated from the old enums are
-- rebuilt with the new values (DatabaseFixConfig keeps them in sync from the enums on boot).
-- Additive and idempotent. Hibernate entities: purchase.returns.PurchaseReturn*.
DO $$
BEGIN
    IF to_regclass('public.purchase_returns') IS NOT NULL THEN
        ALTER TABLE public.purchase_returns ADD COLUMN IF NOT EXISTS grv_number varchar(60);
        ALTER TABLE public.purchase_returns ADD COLUMN IF NOT EXISTS source_type varchar(30);
        ALTER TABLE public.purchase_returns ADD COLUMN IF NOT EXISTS source_id bigint;
        ALTER TABLE public.purchase_returns ADD COLUMN IF NOT EXISTS source_number varchar(100);
        ALTER TABLE public.purchase_returns ADD COLUMN IF NOT EXISTS source_date date;
        ALTER TABLE public.purchase_returns ADD COLUMN IF NOT EXISTS vendor_id bigint;
        ALTER TABLE public.purchase_returns ADD COLUMN IF NOT EXISTS warehouse_id bigint;
        ALTER TABLE public.purchase_returns ADD COLUMN IF NOT EXISTS warehouse_name varchar(150);
        ALTER TABLE public.purchase_returns ADD COLUMN IF NOT EXISTS linked_invoice_id bigint;
        ALTER TABLE public.purchase_returns ADD COLUMN IF NOT EXISTS settlement_mode varchar(30);
        ALTER TABLE public.purchase_returns ADD COLUMN IF NOT EXISTS inventory_cost numeric(19,4);
        ALTER TABLE public.purchase_returns ADD COLUMN IF NOT EXISTS reason_code varchar(40);
        ALTER TABLE public.purchase_returns ADD COLUMN IF NOT EXISTS vendor_reference varchar(100);
        ALTER TABLE public.purchase_returns ADD COLUMN IF NOT EXISTS vehicle_no varchar(50);
        ALTER TABLE public.purchase_returns ADD COLUMN IF NOT EXISTS driver_name varchar(150);
        ALTER TABLE public.purchase_returns ADD COLUMN IF NOT EXISTS journal_reference varchar(100);
        ALTER TABLE public.purchase_returns ADD COLUMN IF NOT EXISTS created_at timestamp;
        ALTER TABLE public.purchase_returns ADD COLUMN IF NOT EXISTS created_by varchar(150);
        ALTER TABLE public.purchase_returns ADD COLUMN IF NOT EXISTS updated_at timestamp;
        ALTER TABLE public.purchase_returns ADD COLUMN IF NOT EXISTS posted_at timestamp;
        ALTER TABLE public.purchase_returns ADD COLUMN IF NOT EXISTS posted_by varchar(150);
        ALTER TABLE public.purchase_returns ADD COLUMN IF NOT EXISTS cancelled_at timestamp;
        ALTER TABLE public.purchase_returns ADD COLUMN IF NOT EXISTS cancelled_by varchar(150);
        ALTER TABLE public.purchase_returns ADD COLUMN IF NOT EXISTS reversed_at timestamp;
        ALTER TABLE public.purchase_returns ADD COLUMN IF NOT EXISTS reversed_by varchar(150);
        ALTER TABLE public.purchase_returns ADD COLUMN IF NOT EXISTS status_reason varchar(500);

        ALTER TABLE public.purchase_returns ALTER COLUMN debit_note_number DROP NOT NULL;

        CREATE UNIQUE INDEX IF NOT EXISTS uq_purchase_return_grv_number
            ON public.purchase_returns (grv_number) WHERE grv_number IS NOT NULL;
        CREATE INDEX IF NOT EXISTS idx_purchase_return_source
            ON public.purchase_returns (source_type, source_id);
        CREATE INDEX IF NOT EXISTS idx_purchase_return_vendor
            ON public.purchase_returns (vendor_name);

        ALTER TABLE public.purchase_returns DROP CONSTRAINT IF EXISTS purchase_returns_status_check;
        ALTER TABLE public.purchase_returns ADD CONSTRAINT purchase_returns_status_check
            CHECK (status IS NULL OR status IN ('DRAFT', 'POSTED', 'CANCELLED', 'REVERSED', 'APPROVED'));
    END IF;

    IF to_regclass('public.purchase_return_items') IS NOT NULL THEN
        ALTER TABLE public.purchase_return_items ADD COLUMN IF NOT EXISTS product_id bigint;
        ALTER TABLE public.purchase_return_items ADD COLUMN IF NOT EXISTS source_line_id bigint;
        ALTER TABLE public.purchase_return_items ADD COLUMN IF NOT EXISTS uom varchar(50);
        ALTER TABLE public.purchase_return_items ADD COLUMN IF NOT EXISTS base_quantity integer;
        ALTER TABLE public.purchase_return_items ADD COLUMN IF NOT EXISTS cost_per_base_unit numeric(19,6);
        ALTER TABLE public.purchase_return_items ADD COLUMN IF NOT EXISTS inventory_cost numeric(19,4);
        ALTER TABLE public.purchase_return_items ADD COLUMN IF NOT EXISTS reason_code varchar(40);
        ALTER TABLE public.purchase_return_items ADD COLUMN IF NOT EXISTS remarks varchar(500);
        ALTER TABLE public.purchase_return_items ADD COLUMN IF NOT EXISTS line_no integer;

        CREATE INDEX IF NOT EXISTS idx_purchase_return_item_return
            ON public.purchase_return_items (purchase_return_id);
        CREATE INDEX IF NOT EXISTS idx_purchase_return_item_source_line
            ON public.purchase_return_items (source_line_id);
    END IF;

    IF to_regclass('public.purchase_return_items') IS NOT NULL
            AND to_regclass('public.purchase_return_allocations') IS NULL THEN
        CREATE TABLE public.purchase_return_allocations (
            id bigserial PRIMARY KEY,
            purchase_return_item_id bigint NOT NULL
                REFERENCES public.purchase_return_items (id) ON DELETE CASCADE,
            warehouse_id bigint,
            zone_id bigint,
            locator_id bigint,
            bin_id bigint,
            batch_number varchar(150),
            expiry_date date,
            serial_number varchar(150),
            quantity integer NOT NULL
        );
        CREATE INDEX idx_purchase_return_alloc_item
            ON public.purchase_return_allocations (purchase_return_item_id);
        CREATE INDEX idx_purchase_return_alloc_serial
            ON public.purchase_return_allocations (serial_number) WHERE serial_number IS NOT NULL;
    END IF;

    IF to_regclass('public.purchase_document_number_settings') IS NOT NULL THEN
        ALTER TABLE public.purchase_document_number_settings
            DROP CONSTRAINT IF EXISTS purchase_document_number_settings_document_type_check;
        ALTER TABLE public.purchase_document_number_settings
            ADD CONSTRAINT purchase_document_number_settings_document_type_check
            CHECK (document_type IN ('LPO', 'GRN', 'PURCHASE_INVOICE', 'PAYMENT_VOUCHER', 'GRV'));
    END IF;
END $$;
