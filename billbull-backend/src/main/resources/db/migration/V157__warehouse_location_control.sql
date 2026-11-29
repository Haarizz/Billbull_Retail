-- Warehouse location control (Phase 1, GRN path).
--
--  * inventory_settings.default_location_control: tenant-wide LocationControlMode
--    (WAREHOUSE_ONLY | BIN_MANAGED | BIN_DIRECT). BIN_DIRECT is the pre-existing behaviour
--    (GRN header bin required), so existing tenants behave exactly as before until they opt in.
--  * warehouses.location_control: per-warehouse override, NULL = inherit the tenant default.
--  * warehouses.receiving_bin_id: the system RECEIVING bin that BIN_MANAGED receipts fall back
--    to; created on first need by ReceivingLocationService.
--  * grn_items.bin_id / bin_source: the bin picked for the line (before posting) or the bin the
--    stock went to (after posting), and why (LineLocationSource).
--
-- Additive and idempotent. Hibernate entities: InventorySettings, Warehouse, GrnItemEntity.
DO $$
BEGIN
    IF to_regclass('public.inventory_settings') IS NOT NULL THEN
        ALTER TABLE public.inventory_settings
            ADD COLUMN IF NOT EXISTS default_location_control varchar(30) NOT NULL DEFAULT 'BIN_DIRECT';
    END IF;

    IF to_regclass('public.warehouses') IS NOT NULL THEN
        ALTER TABLE public.warehouses ADD COLUMN IF NOT EXISTS location_control varchar(30);
        ALTER TABLE public.warehouses ADD COLUMN IF NOT EXISTS receiving_bin_id bigint;

        IF to_regclass('public.warehouse_bins') IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_warehouses_receiving_bin') THEN
            ALTER TABLE public.warehouses
                ADD CONSTRAINT fk_warehouses_receiving_bin
                FOREIGN KEY (receiving_bin_id) REFERENCES public.warehouse_bins(id);
        END IF;
    END IF;

    IF to_regclass('public.grn_items') IS NOT NULL THEN
        ALTER TABLE public.grn_items ADD COLUMN IF NOT EXISTS bin_id bigint;
        ALTER TABLE public.grn_items ADD COLUMN IF NOT EXISTS bin_source varchar(20);

        IF to_regclass('public.warehouse_bins') IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_grn_items_bin') THEN
            ALTER TABLE public.grn_items
                ADD CONSTRAINT fk_grn_items_bin
                FOREIGN KEY (bin_id) REFERENCES public.warehouse_bins(id);
        END IF;
        CREATE INDEX IF NOT EXISTS idx_grn_items_bin ON public.grn_items(bin_id);
    END IF;
END $$;
