-- alfahad: bring Hibernate-created tables in line with the Flyway-created
-- definitions every other client has (reference: bikevillage at v160).
-- All affected tables were empty on 2026-11-30. One transaction: all or nothing.
\set ON_ERROR_STOP on
BEGIN;

-- 1. Price tables: missing checks and foreign keys
ALTER TABLE customer_product_prices
  ADD CONSTRAINT ck_customer_product_prices_dates CHECK ((effective_to IS NULL) OR (effective_to >= effective_from)),
  ADD CONSTRAINT ck_customer_product_prices_price CHECK (price > 0),
  ADD CONSTRAINT fk_customer_product_prices_branch FOREIGN KEY (branch_id) REFERENCES branches(id),
  ADD CONSTRAINT fk_customer_product_prices_customer FOREIGN KEY (customer_id) REFERENCES customers(id),
  ADD CONSTRAINT fk_customer_product_prices_product FOREIGN KEY (product_id) REFERENCES products(id);

ALTER TABLE product_level_prices
  ADD CONSTRAINT fk_product_level_prices_branch FOREIGN KEY (branch_id) REFERENCES branches(id),
  ADD CONSTRAINT fk_product_level_prices_product FOREIGN KEY (product_id) REFERENCES products(id),
  ADD CONSTRAINT product_level_prices_price_level_id_fkey FOREIGN KEY (price_level_id) REFERENCES price_levels(id);

ALTER TABLE product_quantity_tiers
  ADD CONSTRAINT ck_product_quantity_tiers_min_qty CHECK (min_quantity > 0),
  ADD CONSTRAINT ck_product_quantity_tiers_price CHECK (price > 0),
  ADD CONSTRAINT fk_product_quantity_tiers_branch FOREIGN KEY (branch_id) REFERENCES branches(id),
  ADD CONSTRAINT fk_product_quantity_tiers_product FOREIGN KEY (product_id) REFERENCES products(id),
  ADD CONSTRAINT product_quantity_tiers_price_level_id_fkey FOREIGN KEY (price_level_id) REFERENCES price_levels(id);

-- 2. RFQ child tables: replace Hibernate's plain FKs with the ON DELETE CASCADE ones
ALTER TABLE purchase_rfq_items        DROP CONSTRAINT fk8odluxryka7hhyygkujc5rbmg;
ALTER TABLE purchase_rfq_lpos         DROP CONSTRAINT fk9jgq7goq3rrga3o144vn98c8h;
ALTER TABLE purchase_rfq_offers       DROP CONSTRAINT fkresirg7t60083do58shch1rvb;
ALTER TABLE purchase_rfq_vendors      DROP CONSTRAINT fk5gl2b5pldpyq8o9v1vbsvyug;
ALTER TABLE purchase_rfq_activity     ADD CONSTRAINT purchase_rfq_activity_rfq_id_fkey FOREIGN KEY (rfq_id) REFERENCES purchase_rfqs(id) ON DELETE CASCADE;
ALTER TABLE purchase_rfq_items        ADD CONSTRAINT purchase_rfq_items_rfq_id_fkey FOREIGN KEY (rfq_id) REFERENCES purchase_rfqs(id) ON DELETE CASCADE;
ALTER TABLE purchase_rfq_lpos         ADD CONSTRAINT purchase_rfq_lpos_rfq_id_fkey FOREIGN KEY (rfq_id) REFERENCES purchase_rfqs(id) ON DELETE CASCADE;
ALTER TABLE purchase_rfq_negotiations ADD CONSTRAINT purchase_rfq_negotiations_rfq_id_fkey FOREIGN KEY (rfq_id) REFERENCES purchase_rfqs(id) ON DELETE CASCADE;
ALTER TABLE purchase_rfq_offers       ADD CONSTRAINT purchase_rfq_offers_rfq_vendor_id_fkey FOREIGN KEY (rfq_vendor_id) REFERENCES purchase_rfq_vendors(id) ON DELETE CASCADE;
ALTER TABLE purchase_rfq_portal_sessions ADD CONSTRAINT purchase_rfq_portal_sessions_rfq_vendor_id_fkey FOREIGN KEY (rfq_vendor_id) REFERENCES purchase_rfq_vendors(id) ON DELETE CASCADE;
ALTER TABLE purchase_rfq_vendors      ADD CONSTRAINT purchase_rfq_vendors_rfq_id_fkey FOREIGN KEY (rfq_id) REFERENCES purchase_rfqs(id) ON DELETE CASCADE;

-- 3. Drop Hibernate's own enum checks that no other client has
--    (they would reject status values added by later releases)
ALTER TABLE pay_cheque_allocations    DROP CONSTRAINT pay_cheque_allocations_source_type_check;
ALTER TABLE pay_cheques               DROP CONSTRAINT pay_cheques_payment_type_check;
ALTER TABLE pay_cheques               DROP CONSTRAINT pay_cheques_status_check;
ALTER TABLE purchase_rfq_negotiations DROP CONSTRAINT purchase_rfq_negotiations_status_check;
ALTER TABLE purchase_rfq_vendors      DROP CONSTRAINT purchase_rfq_vendors_response_status_check;
ALTER TABLE purchase_rfqs             DROP CONSTRAINT purchase_rfqs_status_check;

COMMIT;
