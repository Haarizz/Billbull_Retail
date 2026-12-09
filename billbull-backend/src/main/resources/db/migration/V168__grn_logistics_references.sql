-- GRN receiving/logistics references, entered in the GRN editor's header and previously
-- discarded on save (the inputs had no backing columns):
--
--  * vendor_delivery_note / vendor_invoice_no / shipment_no / packing_list_no: the vendor's paperwork.
--  * delivery_mode / vehicle_no / driver_name / gate_entry_no / dock_no: how the goods arrived.
--  * receiving_notes: free-text unloading / special instructions.
--
-- Informational only; nothing posts from them. Existing rows stay NULL. Additive and idempotent.
-- Hibernate entity: purchase.grn.GrnEntity (see GrnLogistics).
DO $$
BEGIN
    IF to_regclass('public.grns') IS NOT NULL THEN
        ALTER TABLE public.grns ADD COLUMN IF NOT EXISTS vendor_delivery_note varchar(100);
        ALTER TABLE public.grns ADD COLUMN IF NOT EXISTS vendor_invoice_no varchar(100);
        ALTER TABLE public.grns ADD COLUMN IF NOT EXISTS shipment_no varchar(100);
        ALTER TABLE public.grns ADD COLUMN IF NOT EXISTS packing_list_no varchar(100);
        ALTER TABLE public.grns ADD COLUMN IF NOT EXISTS delivery_mode varchar(100);
        ALTER TABLE public.grns ADD COLUMN IF NOT EXISTS vehicle_no varchar(50);
        ALTER TABLE public.grns ADD COLUMN IF NOT EXISTS driver_name varchar(150);
        ALTER TABLE public.grns ADD COLUMN IF NOT EXISTS gate_entry_no varchar(100);
        ALTER TABLE public.grns ADD COLUMN IF NOT EXISTS dock_no varchar(50);
        ALTER TABLE public.grns ADD COLUMN IF NOT EXISTS receiving_notes varchar(1000);
    END IF;
END $$;
