package com.billbull.backend.config;

import org.springframework.boot.CommandLineRunner;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.List;
import java.util.Map;

@Configuration
public class DatabaseFixConfig {
    private static final int HIBERNATE_BATCH_SEQUENCE_ALLOCATION = 50;

    @Bean
    public CommandLineRunner updateCheckConstraints(JdbcTemplate jdbcTemplate) {
        return args -> {
            try {
                System.out.println("Checking and updating database check constraints for enums...");

                ensureProductSchemaColumns(jdbcTemplate);
                ensureBatchMasterSchemaColumns(jdbcTemplate);
                ensureStockMovementSchemaColumns(jdbcTemplate);
                ensureSequenceAlignment(jdbcTemplate, "journal_lines", "seq_journal_lines",
                        HIBERNATE_BATCH_SEQUENCE_ALLOCATION);
                ensureSequenceAlignment(jdbcTemplate, "sales_invoice_items", "seq_sales_invoice_items",
                        HIBERNATE_BATCH_SEQUENCE_ALLOCATION);

                // 1. Fix delivery_notes_status_check
                updateStatusConstraint(jdbcTemplate, "delivery_notes", "delivery_notes_status_check",
                        List.of("DRAFT", "DISPATCHED", "DELIVERED", "CANCELLED"));

                // 2. Fix sales_orders_status_check — must mirror SalesOrderStatus enum exactly.
                //    PARTIALLY_DELIVERED was missing, breaking SO status sync after a DN.
                //    CANCELLED added for SO cancellation flow.
                //    Built from the enum: the hand-written list had drifted (it lacked FULLY_PAID,
                //    so an order whose advance covered the total failed to save).
                updateStatusConstraint(jdbcTemplate, "sales_orders", "sales_orders_status_check",
                        java.util.Arrays.stream(com.billbull.backend.sales.salesorder.SalesOrderStatus.values())
                                .map(Enum::name)
                                .toList());

                // 3. Fix stock_movements source_type check to include STOCK_TAKE (BB-019)
                //    and STOCK_TAKE_BATCH (per-batch ledger entries posted on approval)
                //    Built from the enum, so a new source type (SALES_RETURN, BIN_MOVE, ...) can
                //    never be rejected by a stale Hibernate-generated CHECK constraint.
                updateColumnConstraint(jdbcTemplate, "stock_movements", "stock_movements_source_type_check",
                        "source_type",
                        java.util.Arrays.stream(com.billbull.backend.purchase.stockmovement.StockSourceType.values())
                                .map(Enum::name)
                                .toList());

                ensureStockTakeBatchIdentityConstraint(jdbcTemplate);
                ensureStockTakeBatchSeededColumn(jdbcTemplate);

                // 4. Ensure journal_entries status constraint covers all states used in code.
                //    JournalEntryService uses: Draft, Submitted, Approved, Rejected, Voided, Posted, PENDING_APPROVAL
                updateStatusConstraint(jdbcTemplate, "journal_entries", "journal_entries_status_check",
                        List.of("Draft", "Submitted", "Approved", "Rejected", "Voided", "Posted", "PENDING_APPROVAL"));

                // 5. Goods Return Voucher: status and the purchase document-number type are enum
                //    columns whose Hibernate-generated CHECKs predate POSTED/REVERSED and GRV.
                updateStatusConstraint(jdbcTemplate, "purchase_returns", "purchase_returns_status_check",
                        java.util.Arrays.stream(com.billbull.backend.purchase.returns.PurchaseReturnStatus.values())
                                .map(Enum::name).toList());
                updateColumnConstraint(jdbcTemplate, "purchase_document_number_settings",
                        "purchase_document_number_settings_document_type_check", "document_type",
                        java.util.Arrays.stream(com.billbull.backend.purchase.settings.PurchaseDocumentType.values())
                                .map(Enum::name).toList());

                System.out.println("Database constraints updated successfully.");
            } catch (Exception e) {
                System.err.println("Failed to update database constraints: " + e.getMessage());
                // Non-fatal error, let app continue
            }
        };
    }

    private void ensureSequenceAlignment(JdbcTemplate jdbcTemplate, String tableName, String sequenceName,
            int allocationSize) {
        try {
            Boolean tableExists = jdbcTemplate.queryForObject(
                    """
                            SELECT EXISTS (
                                SELECT 1
                                FROM information_schema.tables
                                WHERE table_schema = 'public' AND table_name = ?
                            )
                            """,
                    Boolean.class, tableName);

            if (!Boolean.TRUE.equals(tableExists)) {
                return;
            }

            Long maxId = jdbcTemplate.queryForObject(
                    "SELECT COALESCE(MAX(id), 0) FROM " + tableName, Long.class);
            long currentMaxId = Math.max(maxId != null ? maxId : 0L, 0L);
            long safeBlockEnd = ((currentMaxId / allocationSize) + 1L) * allocationSize;

            jdbcTemplate.execute("CREATE SEQUENCE IF NOT EXISTS public." + sequenceName
                    + " START WITH " + (safeBlockEnd + 1L)
                    + " INCREMENT BY " + allocationSize);

            Map<String, Object> sequenceState = jdbcTemplate.queryForMap(
                    "SELECT last_value, is_called FROM public." + sequenceName);

            long lastValue = ((Number) sequenceState.get("last_value")).longValue();
            boolean isCalled = Boolean.TRUE.equals(sequenceState.get("is_called"));
            long nextSequenceValue = isCalled ? lastValue + allocationSize : lastValue;

            if (nextSequenceValue < safeBlockEnd) {
                jdbcTemplate.execute("SELECT setval('public." + sequenceName + "', " + safeBlockEnd + ", false)");
                System.out.println("Aligned sequence " + sequenceName + " to block ending at " + safeBlockEnd
                        + " for " + tableName + " (max id " + currentMaxId + ")");
            }
        } catch (Exception e) {
            System.err.println("Error aligning sequence " + sequenceName + " for " + tableName + ": "
                    + e.getMessage());
        }
    }

    private void ensureProductSchemaColumns(JdbcTemplate jdbcTemplate) {
        try {
            jdbcTemplate.execute(
                    "ALTER TABLE products ADD COLUMN IF NOT EXISTS expiry_enabled BOOLEAN DEFAULT FALSE");
            jdbcTemplate.execute("UPDATE products SET expiry_enabled = FALSE WHERE expiry_enabled IS NULL");
            jdbcTemplate.execute("ALTER TABLE products ALTER COLUMN expiry_enabled SET DEFAULT FALSE");
            jdbcTemplate.execute("ALTER TABLE products ALTER COLUMN expiry_enabled SET NOT NULL");

            jdbcTemplate.execute(
                    "ALTER TABLE products ADD COLUMN IF NOT EXISTS fefo_enabled BOOLEAN DEFAULT TRUE");
            jdbcTemplate.execute("UPDATE products SET fefo_enabled = TRUE WHERE fefo_enabled IS NULL");
            jdbcTemplate.execute("ALTER TABLE products ALTER COLUMN fefo_enabled SET DEFAULT TRUE");
            jdbcTemplate.execute("ALTER TABLE products ALTER COLUMN fefo_enabled SET NOT NULL");

            jdbcTemplate.execute(
                    "ALTER TABLE products ADD COLUMN IF NOT EXISTS min_expiry_days_for_sale INTEGER DEFAULT 0");
            jdbcTemplate.execute("UPDATE products SET min_expiry_days_for_sale = 0 WHERE min_expiry_days_for_sale IS NULL");
            jdbcTemplate.execute("ALTER TABLE products ALTER COLUMN min_expiry_days_for_sale SET DEFAULT 0");
            jdbcTemplate.execute("ALTER TABLE products ALTER COLUMN min_expiry_days_for_sale SET NOT NULL");
        } catch (Exception e) {
            System.err.println("Error ensuring product schema columns: " + e.getMessage());
        }
    }

    private void ensureBatchMasterSchemaColumns(JdbcTemplate jdbcTemplate) {
        try {
            jdbcTemplate.execute(
                    "ALTER TABLE batch_master ADD COLUMN IF NOT EXISTS status VARCHAR(20) DEFAULT 'AVAILABLE'");
            jdbcTemplate.execute("UPDATE batch_master SET status = 'AVAILABLE' WHERE status IS NULL");
            jdbcTemplate.execute("ALTER TABLE batch_master ALTER COLUMN status SET DEFAULT 'AVAILABLE'");
            jdbcTemplate.execute("ALTER TABLE batch_master ALTER COLUMN status SET NOT NULL");

            jdbcTemplate.execute("ALTER TABLE batch_master ADD COLUMN IF NOT EXISTS manufacturing_date DATE");

            jdbcTemplate.execute("ALTER TABLE batch_master ADD COLUMN IF NOT EXISTS entry_date DATE");
            jdbcTemplate.execute("UPDATE batch_master SET entry_date = generated_date WHERE entry_date IS NULL");

            jdbcTemplate.execute("ALTER TABLE batch_master ADD COLUMN IF NOT EXISTS qty_unit_no INTEGER");
            jdbcTemplate.execute("UPDATE batch_master SET qty_unit_no = unit_index WHERE qty_unit_no IS NULL");
        } catch (Exception e) {
            System.err.println("Error ensuring batch_master phase-3 columns: " + e.getMessage());
        }
    }

    private void ensureStockMovementSchemaColumns(JdbcTemplate jdbcTemplate) {
        try {
            jdbcTemplate.execute(
                    "ALTER TABLE stock_movements ADD COLUMN IF NOT EXISTS serial_number VARCHAR(120)");
            jdbcTemplate.execute(
                    "ALTER TABLE stock_movements ADD COLUMN IF NOT EXISTS negative_override BOOLEAN DEFAULT FALSE");
            jdbcTemplate.execute(
                    "UPDATE stock_movements SET negative_override = FALSE WHERE negative_override IS NULL");
            jdbcTemplate.execute(
                    "ALTER TABLE stock_movements ALTER COLUMN negative_override SET DEFAULT FALSE");
            jdbcTemplate.execute(
                    "ALTER TABLE stock_movements ALTER COLUMN negative_override SET NOT NULL");
        } catch (Exception e) {
            System.err.println("Error ensuring stock_movements schema columns: " + e.getMessage());
        }
    }

    private void ensureStockTakeBatchSeededColumn(JdbcTemplate jdbcTemplate) {
        try {
            jdbcTemplate.execute(
                    "ALTER TABLE stock_take_item_batches ADD COLUMN IF NOT EXISTS seeded BOOLEAN DEFAULT FALSE");
            jdbcTemplate.execute(
                    "UPDATE stock_take_item_batches SET seeded = FALSE WHERE seeded IS NULL");
            jdbcTemplate.execute(
                    "ALTER TABLE stock_take_item_batches ALTER COLUMN seeded SET DEFAULT FALSE");
            jdbcTemplate.execute(
                    "ALTER TABLE stock_take_item_batches ALTER COLUMN seeded SET NOT NULL");
        } catch (Exception e) {
            System.err.println("Error ensuring stock_take_item_batches.seeded column: " + e.getMessage());
        }
    }

    private void ensureStockTakeBatchIdentityConstraint(JdbcTemplate jdbcTemplate) {
        try {
            jdbcTemplate.execute("ALTER TABLE stock_take_item_batches DROP CONSTRAINT IF EXISTS uk_stock_take_item_batch");

            List<Map<String, Object>> constraints = jdbcTemplate.queryForList(
                    "SELECT conname FROM pg_constraint WHERE conname = ?",
                    "uk_stock_take_item_batch_identity");

            if (constraints.isEmpty()) {
                jdbcTemplate.execute("""
                        ALTER TABLE stock_take_item_batches
                        ADD CONSTRAINT uk_stock_take_item_batch_identity
                        UNIQUE (stock_take_item_id, batch_number, expiry_date)
                        """);
            }
        } catch (Exception e) {
            System.err.println("Error ensuring stock take batch identity constraint: " + e.getMessage());
        }
    }

    private void updateStatusConstraint(JdbcTemplate jdbcTemplate, String tableName, String constraintName,
            List<String> allowedValues) {
        updateColumnConstraint(jdbcTemplate, tableName, constraintName, "status", allowedValues);
    }

    private void updateColumnConstraint(JdbcTemplate jdbcTemplate, String tableName, String constraintName,
            String columnName, List<String> allowedValues) {
        try {
            // Check if constraint exists
            List<Map<String, Object>> constraints = jdbcTemplate.queryForList(
                    "SELECT conname FROM pg_constraint WHERE conname = ?", constraintName);

            if (!constraints.isEmpty()) {
                System.out.println("Dropping constraint: " + constraintName);
                jdbcTemplate.execute("ALTER TABLE " + tableName + " DROP CONSTRAINT " + constraintName);
            }

            // Build the CHECK clause
            StringBuilder checkClause = new StringBuilder(columnName + " IN (");
            for (int i = 0; i < allowedValues.size(); i++) {
                checkClause.append("'").append(allowedValues.get(i)).append("'");
                if (i < allowedValues.size() - 1) {
                    checkClause.append(", ");
                }
            }
            checkClause.append(")");

            System.out.println("Adding updated constraint to " + tableName + ": " + checkClause);
            jdbcTemplate.execute(
                    "ALTER TABLE " + tableName + " ADD CONSTRAINT " + constraintName + " CHECK (" + checkClause + ")");

        } catch (Exception e) {
            System.err.println(
                    "Error updating constraint " + constraintName + " on table " + tableName + ": " + e.getMessage());
        }
    }
}
