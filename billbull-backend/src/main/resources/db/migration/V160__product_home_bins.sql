-- Warehouse location control, Phase 3.
--
--  * product_home_bins: one home bin per (product, warehouse). ReceivingLocationService checks it
--    before the single bin on product_inventory_policy, so a product can have a different home
--    bin in every warehouse. Seeded from product_inventory_policy.bin_id (that bin's own
--    warehouse, not the policy's separately stored warehouse_id, which may disagree).
--  * inventory_settings.receiving_age_alert_days: stock waiting longer than this in a
--    warehouse's RECEIVING bin is flagged as overdue for putaway.
--
-- Additive and idempotent. Hibernate entities: inventory.warehouse.ProductHomeBin, InventorySettings.
CREATE TABLE IF NOT EXISTS public.product_home_bins (
    id                 bigserial PRIMARY KEY,
    product_id         bigint    NOT NULL,
    warehouse_id       bigint    NOT NULL REFERENCES public.warehouses(id),
    bin_id             bigint    NOT NULL REFERENCES public.warehouse_bins(id),
    created_at         timestamp,
    created_by         varchar(255),
    created_by_user_id bigint,
    updated_at         timestamp,
    updated_by         varchar(255),
    is_active          boolean   NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_product_home_bins_product_warehouse
    ON public.product_home_bins(product_id, warehouse_id);
CREATE INDEX IF NOT EXISTS idx_product_home_bins_bin ON public.product_home_bins(bin_id);

DO $$
BEGIN
    IF to_regclass('public.product_inventory_policy') IS NOT NULL
       AND to_regclass('public.warehouse_locators') IS NOT NULL
       AND to_regclass('public.warehouse_zones') IS NOT NULL THEN
        INSERT INTO public.product_home_bins (product_id, warehouse_id, bin_id, created_at, created_by, is_active)
        SELECT pip.product_id, z.warehouse_id, pip.bin_id, now(), 'V160 backfill', true
        FROM public.product_inventory_policy pip
        JOIN public.warehouse_bins b ON b.id = pip.bin_id
        JOIN public.warehouse_locators l ON l.id = b.locator_id
        JOIN public.warehouse_zones z ON z.id = l.zone_id
        WHERE pip.bin_id IS NOT NULL AND pip.product_id IS NOT NULL
        ON CONFLICT (product_id, warehouse_id) DO NOTHING;
    END IF;

    IF to_regclass('public.inventory_settings') IS NOT NULL THEN
        ALTER TABLE public.inventory_settings
            ADD COLUMN IF NOT EXISTS receiving_age_alert_days integer NOT NULL DEFAULT 3;
    END IF;
END $$;
