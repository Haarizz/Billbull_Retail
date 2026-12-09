-- Cost code display (Sales Settings + POS Settings).
--
--  * sales_settings.cost_display_mode: how cost is shown on the selling screens of the Sales module
--    (Quotation, Sales Order, Proforma, Delivery Note, Sales Invoice): NORMAL (the amount, the
--    behaviour every tenant had) or COST_CODE (the amount written with the shop's letter cipher).
--  * sales_settings.cost_code_key: the cipher, ten distinct letters for the digits 1..9,0
--    (e.g. NEWBODHURQ means N=1 E=2 ... R=9 Q=0). One key per tenant; POS uses the same one.
--  * pos_settings.cost_display_mode: per branch, HIDDEN (default, the till showed no cost before),
--    NORMAL or COST_CODE. NULL is read as HIDDEN.
--
-- Reports and other modules are unaffected. Additive and idempotent.
-- Hibernate entities: sales.settings.SalesSettings, pos.settings.PosSettings.
DO $$
BEGIN
    IF to_regclass('public.sales_settings') IS NOT NULL THEN
        ALTER TABLE public.sales_settings
            ADD COLUMN IF NOT EXISTS cost_display_mode varchar(20) NOT NULL DEFAULT 'NORMAL';
        ALTER TABLE public.sales_settings
            ADD COLUMN IF NOT EXISTS cost_code_key varchar(10);
    END IF;
    IF to_regclass('public.pos_settings') IS NOT NULL THEN
        ALTER TABLE public.pos_settings
            ADD COLUMN IF NOT EXISTS cost_display_mode varchar(20);
    END IF;
END $$;
