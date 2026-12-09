-- Sales order workflow stamps, shown by the Sales Order preview's Document Workflow card
-- (the sales-order analog of V170-V172).
--
--  * confirmed_by / confirmed_at: who confirmed the order (DRAFT -> CONFIRMED), which is when it
--    starts reserving stock.
--  * cancelled_by / cancelled_at / cancellation_reason: who cancelled it and why. CANCELLED is a
--    new SalesOrderStatus; the status CHECK constraint is rebuilt from the enum by
--    config.DatabaseFixConfig on boot, as it is for the other status columns.
--
-- Existing rows stay NULL (the preview then shows the step without a name). Additive and idempotent.
-- Hibernate entity: sales.salesorder.SalesOrder.
DO $$
BEGIN
    IF to_regclass('public.sales_orders') IS NOT NULL THEN
        ALTER TABLE public.sales_orders ADD COLUMN IF NOT EXISTS confirmed_by varchar(150);
        ALTER TABLE public.sales_orders ADD COLUMN IF NOT EXISTS confirmed_at timestamp;
        ALTER TABLE public.sales_orders ADD COLUMN IF NOT EXISTS cancelled_by varchar(150);
        ALTER TABLE public.sales_orders ADD COLUMN IF NOT EXISTS cancelled_at timestamp;
        ALTER TABLE public.sales_orders ADD COLUMN IF NOT EXISTS cancellation_reason varchar(1000);
    END IF;
END $$;
