-- Putaway / bin-to-bin moves (Phase 2 of warehouse location control).
--
--  * bin_moves: one document per putaway or bin move inside a single warehouse.
--  * bin_move_lines: one stock identity (product + batch/serial + expiry) moved from one bin to
--    another. Each line posts a -qty stock_movements row in from_bin and a +qty row in to_bin,
--    both source_type = 'BIN_MOVE' with source_id = the line id (so two serials of one product
--    never collide on ux_sm_outbound_source_identity). The +qty row carries no unit_cost, so
--    weighted-average cost and inventory valuation are unchanged by a move.
--
-- Additive and idempotent. Hibernate entities: inventory.putaway.BinMove / BinMoveLine.
CREATE TABLE IF NOT EXISTS public.bin_moves (
    id            bigserial PRIMARY KEY,
    move_no       varchar(30),
    warehouse_id  bigint       NOT NULL REFERENCES public.warehouses(id),
    branch_id     bigint,
    move_type     varchar(20)  NOT NULL,
    remarks       varchar(500),
    moved_by      varchar(150),
    moved_at      timestamp    NOT NULL,
    created_at    timestamp,
    created_by    varchar(255),
    created_by_user_id bigint,
    updated_at    timestamp,
    updated_by    varchar(255),
    is_active     boolean      NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_bin_moves_move_no ON public.bin_moves(move_no);
CREATE INDEX IF NOT EXISTS idx_bin_moves_warehouse ON public.bin_moves(warehouse_id, moved_at);

CREATE TABLE IF NOT EXISTS public.bin_move_lines (
    id                bigserial PRIMARY KEY,
    bin_move_id       bigint       NOT NULL REFERENCES public.bin_moves(id),
    product_id        bigint       NOT NULL,
    product_code      varchar(100),
    product_name      varchar(255),
    batch_number      varchar(120),
    serial_number     varchar(120),
    expiry_date       date,
    quantity          integer      NOT NULL,
    from_bin_id       bigint       NOT NULL REFERENCES public.warehouse_bins(id),
    to_bin_id         bigint       NOT NULL REFERENCES public.warehouse_bins(id),
    home_bin_updated  boolean      NOT NULL DEFAULT false,
    created_at        timestamp,
    created_by        varchar(255),
    created_by_user_id bigint,
    updated_at        timestamp,
    updated_by        varchar(255),
    is_active         boolean      NOT NULL DEFAULT true
);
CREATE INDEX IF NOT EXISTS idx_bin_move_lines_move ON public.bin_move_lines(bin_move_id);
CREATE INDEX IF NOT EXISTS idx_bin_move_lines_product ON public.bin_move_lines(product_id);
