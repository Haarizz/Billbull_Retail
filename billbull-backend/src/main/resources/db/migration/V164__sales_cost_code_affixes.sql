-- Cost code prefix / suffix / decimal mark (Sales Settings, follows V163).
--
--  * cost_code_prefix / cost_code_suffix: up to 3 constant letters written before / after every
--    cost code, so a short code (NE = 12) is not read as a 2-digit price: prefix Z, suffix A
--    writes 12 as ZNEA.
--  * cost_code_decimal_mark: one letter that is not in cost_code_key, written instead of the "."
--    (mark X: 12.50 → NEXOQ). NULL keeps the dot.
--
-- All NULL by default, so every existing code reads exactly as before. Display only.
-- Additive and idempotent. Hibernate entity: sales.settings.SalesSettings.
DO $$
BEGIN
    IF to_regclass('public.sales_settings') IS NOT NULL THEN
        ALTER TABLE public.sales_settings
            ADD COLUMN IF NOT EXISTS cost_code_prefix varchar(3);
        ALTER TABLE public.sales_settings
            ADD COLUMN IF NOT EXISTS cost_code_suffix varchar(3);
        ALTER TABLE public.sales_settings
            ADD COLUMN IF NOT EXISTS cost_code_decimal_mark varchar(1);
    END IF;
END $$;
