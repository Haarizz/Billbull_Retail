-- Delivery note workflow stamps, shown by the Delivery Note preview's Document Workflow card
-- (the delivery-note analog of V170 on quotations and V171 on sales returns).
--
--  * dispatched_by / dispatched_at: who released the goods (DRAFT -> DISPATCHED).
--  * delivered_by / delivered_at / delivery_remarks: who recorded proof of delivery and any note
--    (DISPATCHED -> DELIVERED). Distinct from received_by, the customer-side person who signed.
--  * cancelled_by / cancelled_at / cancellation_reason: who cancelled and why.
--
-- Existing rows stay NULL (the preview then shows the step without a name). Additive and idempotent.
-- Hibernate entity: sales.delivery.DeliveryNote.
DO $$
BEGIN
    IF to_regclass('public.delivery_notes') IS NOT NULL THEN
        ALTER TABLE public.delivery_notes ADD COLUMN IF NOT EXISTS dispatched_by varchar(150);
        ALTER TABLE public.delivery_notes ADD COLUMN IF NOT EXISTS dispatched_at timestamp;
        ALTER TABLE public.delivery_notes ADD COLUMN IF NOT EXISTS delivered_by varchar(150);
        ALTER TABLE public.delivery_notes ADD COLUMN IF NOT EXISTS delivered_at timestamp;
        ALTER TABLE public.delivery_notes ADD COLUMN IF NOT EXISTS delivery_remarks varchar(1000);
        ALTER TABLE public.delivery_notes ADD COLUMN IF NOT EXISTS cancelled_by varchar(150);
        ALTER TABLE public.delivery_notes ADD COLUMN IF NOT EXISTS cancelled_at timestamp;
        ALTER TABLE public.delivery_notes ADD COLUMN IF NOT EXISTS cancellation_reason varchar(1000);
    END IF;
END $$;
