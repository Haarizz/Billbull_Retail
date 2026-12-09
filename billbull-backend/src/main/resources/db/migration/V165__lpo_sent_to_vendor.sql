-- LPO "Sent to Vendor" stamp, written by the LPO Transaction Preview.
--
--  * sent_to_vendor_at / sent_to_vendor_by: when and by whom an APPROVED LPO was released to the
--    vendor (status APPROVED -> SENT_TO_VENDOR).
--  * sent_to_vendor_via: EMAIL (emailed from BillBull with the LPO PDF) or MANUAL (marked sent after
--    handing it over another way: WhatsApp, print, portal).
--  * sent_to_vendor_email: the recipient when sent by email (last one when re-sent).
--
-- Existing rows stay NULL (sent before this was recorded). Additive and idempotent.
-- Hibernate entity: purchase.lpo.Lpo.
DO $$
BEGIN
    IF to_regclass('public.lpos') IS NOT NULL THEN
        ALTER TABLE public.lpos ADD COLUMN IF NOT EXISTS sent_to_vendor_at timestamp;
        ALTER TABLE public.lpos ADD COLUMN IF NOT EXISTS sent_to_vendor_by varchar(255);
        ALTER TABLE public.lpos ADD COLUMN IF NOT EXISTS sent_to_vendor_via varchar(20);
        ALTER TABLE public.lpos ADD COLUMN IF NOT EXISTS sent_to_vendor_email varchar(320);
    END IF;
END $$;
