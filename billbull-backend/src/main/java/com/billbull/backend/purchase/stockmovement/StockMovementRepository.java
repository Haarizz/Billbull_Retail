package com.billbull.backend.purchase.stockmovement;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.repository.query.Param;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;

public interface StockMovementRepository
                extends JpaRepository<StockMovement, Long>, JpaSpecificationExecutor<StockMovement> {

        boolean existsBySourceTypeAndSourceIdAndProductId(
                        StockSourceType sourceType,
                        Long sourceId,
                        Long productId);

        @Query(value = """
                            SELECT COUNT(sm.id) > 0
                            FROM stock_movements sm
                            WHERE sm.source_type = :sourceType
                              AND sm.source_id = :sourceId
                              AND sm.product_id = :productId
                              AND sm.warehouse_id = :warehouseId
                              AND ((CAST(:binId AS bigint) IS NULL AND sm.bin_id IS NULL) OR sm.bin_id = CAST(:binId AS bigint))
                              AND ((CAST(:batchNumber AS varchar) IS NULL AND sm.batch_number IS NULL) OR sm.batch_number = CAST(:batchNumber AS varchar))
                              AND ((CAST(:expiryDate AS date) IS NULL AND sm.expiry_date IS NULL) OR sm.expiry_date = CAST(:expiryDate AS date))
                              AND sm.quantity < 0
                        """, nativeQuery = true)
        boolean existsOutboundIdentity(
                        @Param("sourceType") String sourceType,
                        @Param("sourceId") Long sourceId,
                        @Param("productId") Long productId,
                        @Param("warehouseId") Long warehouseId,
                        @Param("binId") Long binId,
                        @Param("batchNumber") String batchNumber,
                        @Param("expiryDate") LocalDate expiryDate);

        @Query(value = """
                            SELECT COUNT(sm.id) > 0
                            FROM stock_movements sm
                            WHERE sm.source_type = :sourceType
                              AND sm.source_id = :sourceId
                              AND sm.product_id = :productId
                              AND sm.warehouse_id = :warehouseId
                              AND ((CAST(:binId AS bigint) IS NULL AND sm.bin_id IS NULL) OR sm.bin_id = CAST(:binId AS bigint))
                              AND ((CAST(:batchNumber AS varchar) IS NULL AND sm.batch_number IS NULL) OR sm.batch_number = CAST(:batchNumber AS varchar))
                              AND ((CAST(:expiryDate AS date) IS NULL AND sm.expiry_date IS NULL) OR sm.expiry_date = CAST(:expiryDate AS date))
                              AND sm.quantity > 0
                        """, nativeQuery = true)
        boolean existsInboundIdentity(
                        @Param("sourceType") String sourceType,
                        @Param("sourceId") Long sourceId,
                        @Param("productId") Long productId,
                        @Param("warehouseId") Long warehouseId,
                        @Param("binId") Long binId,
                        @Param("batchNumber") String batchNumber,
                        @Param("expiryDate") LocalDate expiryDate);

        @Query(value = """
                            SELECT COUNT(sm.id) > 0
                            FROM stock_movements sm
                            WHERE sm.source_type = :sourceType
                              AND sm.source_id = :sourceId
                              AND sm.product_id = :productId
                              AND sm.warehouse_id = :warehouseId
                              AND sm.serial_number = :serialNumber
                              AND sm.quantity > 0
                        """, nativeQuery = true)
        boolean existsInboundSerialIdentity(
                        @Param("sourceType") String sourceType,
                        @Param("sourceId") Long sourceId,
                        @Param("productId") Long productId,
                        @Param("warehouseId") Long warehouseId,
                        @Param("serialNumber") String serialNumber);

        List<StockMovement> findBySourceTypeAndSourceIdAndProductIdAndQuantityLessThan(
                        StockSourceType sourceType,
                        Long sourceId,
                        Long productId,
                        Integer quantity);

        // ✅ Warehouse stock summary (used by WarehouseStockService)
        @Query("""
                            SELECT sm.productId, COALESCE(SUM(sm.quantity), 0)
                            FROM StockMovement sm
                            WHERE sm.warehouseId = :warehouseId
                            GROUP BY sm.productId
                        """)
        List<Object[]> findStockByWarehouse(
                        @Param("warehouseId") Long warehouseId);

        // ✅ Single product available stock (used by Delivery Note dispatch)
        @Query("""
                            SELECT COALESCE(SUM(sm.quantity), 0)
                            FROM StockMovement sm
                            WHERE sm.warehouseId = :warehouseId
                              AND sm.productId = :productId
                        """)
        BigDecimal getAvailableStock(
                        @Param("warehouseId") Long warehouseId,
                        @Param("productId") Long productId);

        // ✅ Single product available stock FOR UPDATE (used by Delivery Note final
        // delivery)
        @Lock(LockModeType.PESSIMISTIC_WRITE)
        @Query("""
                            SELECT COALESCE(SUM(sm.quantity), 0)
                            FROM StockMovement sm
                            WHERE sm.warehouseId = :warehouseId
                              AND sm.productId = :productId
                        """)
        BigDecimal getAvailableStockForUpdate(
                        @Param("warehouseId") Long warehouseId,
                        @Param("productId") Long productId);

        // ✅ Product stock across ALL warehouses with warehouse details
        @Query("""
                            SELECT sm.productId, COALESCE(SUM(sm.quantity), 0), w.id, w.name, w.type
                            FROM StockMovement sm, Warehouse w
                            WHERE sm.warehouseId = w.id
                              AND sm.productId = :productId
                            GROUP BY sm.productId, w.id, w.name, w.type
                        """)
        List<Object[]> findStockByProductForAllWarehouses(@Param("productId") Long productId);

        // ✅ Total product stock across ALL warehouses
        @Query("""
                            SELECT COALESCE(SUM(sm.quantity), 0)
                            FROM StockMovement sm
                            WHERE sm.productId = :productId
                        """)
        BigDecimal getTotalAvailableStock(@Param("productId") Long productId);

        // ✅ Total product stock across ALL warehouses for multiple products
        @Query("""
                            SELECT sm.productId, COALESCE(SUM(sm.quantity), 0)
                            FROM StockMovement sm
                            WHERE sm.productId IN :productIds
                            GROUP BY sm.productId
                        """)
        List<Object[]> getTotalAvailableStockForProducts(@Param("productIds") List<Long> productIds);

        @Query("""
                            SELECT sm.productId, COALESCE(SUM(sm.quantity), 0)
                            FROM StockMovement sm
                            WHERE sm.warehouseId = :warehouseId
                              AND sm.productId IN :productIds
                            GROUP BY sm.productId
                        """)
        List<Object[]> getAvailableStockForProductsInWarehouse(
                        @Param("warehouseId") Long warehouseId,
                        @Param("productIds") List<Long> productIds);

        // ✅ Total product stock across all warehouses, grouped by warehouse and product
        @Query("""
                            SELECT sm.productId, sm.warehouseId, COALESCE(SUM(sm.quantity), 0)
                            FROM StockMovement sm
                            GROUP BY sm.productId, sm.warehouseId
                        """)
        List<Object[]> findAllStockGroupedByProductAndWarehouse();

        @Query("""
                            SELECT sm.productId, sm.warehouseId, COALESCE(SUM(sm.quantity), 0)
                            FROM StockMovement sm
                            WHERE sm.productId IN :productIds
                            GROUP BY sm.productId, sm.warehouseId
                        """)
        List<Object[]> findStockByProductsForAllWarehouses(@Param("productIds") List<Long> productIds);

        @Query("""
                            SELECT sm.productId, sm.batchNumber, sm.expiryDate, COALESCE(SUM(sm.quantity), 0)
                            FROM StockMovement sm
                            WHERE sm.warehouseId = :warehouseId
                            GROUP BY sm.productId, sm.batchNumber, sm.expiryDate
                        """)
        List<Object[]> findStockByWarehouseAndBatch(@Param("warehouseId") Long warehouseId);

        @Query("""
                            SELECT sm.productId, sm.batchNumber, sm.expiryDate, COALESCE(SUM(sm.quantity), 0)
                            FROM StockMovement sm
                            WHERE sm.warehouseId = :warehouseId
                              AND (CAST(:dateTo AS date) IS NULL OR sm.movementDate <= CAST(:dateTo AS date))
                            GROUP BY sm.productId, sm.batchNumber, sm.expiryDate
                        """)
        List<Object[]> findStockByWarehouseAndBatchUpToDate(@Param("warehouseId") Long warehouseId, @Param("dateTo") LocalDate dateTo);

        @Query("""
                            SELECT sm.productId, sm.warehouseId, sm.batchNumber, sm.expiryDate, COALESCE(SUM(sm.quantity), 0)
                            FROM StockMovement sm
                            GROUP BY sm.productId, sm.warehouseId, sm.batchNumber, sm.expiryDate
                        """)
        List<Object[]> findAllStockGroupedByProductWarehouseAndBatch();

        @Query("""
                            SELECT sm.productId, sm.warehouseId, sm.batchNumber, sm.expiryDate, COALESCE(SUM(sm.quantity), 0)
                            FROM StockMovement sm
                            WHERE (CAST(:dateTo AS date) IS NULL OR sm.movementDate <= CAST(:dateTo AS date))
                            GROUP BY sm.productId, sm.warehouseId, sm.batchNumber, sm.expiryDate
                        """)
        List<Object[]> findAllStockGroupedByProductWarehouseAndBatchUpToDate(@Param("dateTo") LocalDate dateTo);

        // ✅ Get Last Sold and Last Received dates for Out of Stock Report
        @Query(value = """
                            SELECT
                                product_id,
                                MAX(CASE WHEN source_type = 'SALES_INVOICE' THEN created_at END) as lastSold,
                                MAX(CASE WHEN source_type IN ('PURCHASE_INVOICE', 'GRN') THEN created_at END) as lastReceived
                            FROM stock_movements
                            WHERE product_id IN :productIds
                            GROUP BY product_id
                        """, nativeQuery = true)
        List<Object[]> findLastMovementDates(@Param("productIds") List<Long> productIds);

        // ✅ Bin stock - get all stock movements for a specific bin
        List<StockMovement> findByBinId(Long binId);

        /**
         * Every movement a given document wrote, for one source type. Used by the Sales Return
         * reversal to find the inbound legs it has to mirror back out, and to check whether it has
         * already done so — the ledger is append-only, so idempotency is a read, not an upsert.
         */
        List<StockMovement> findBySourceTypeAndReferenceNo(StockSourceType sourceType, String referenceNo);

        // ✅ Bin stock summary - get stock by bin grouped by product
        @Query("""
                            SELECT sm.productId, COALESCE(SUM(sm.quantity), 0)
                            FROM StockMovement sm
                            WHERE sm.binId = :binId
                            GROUP BY sm.productId
                        """)
        List<Object[]> findStockByBin(@Param("binId") Long binId);

        // Current on-hand by exact stock identity inside one bin.
        // Identity = product + warehouse + bin + batch + expiry.
        @Query("""
                            SELECT COALESCE(SUM(sm.quantity), 0)
                            FROM StockMovement sm
                            WHERE sm.productId = :productId
                              AND ((:binId IS NULL AND sm.binId IS NULL) OR sm.binId = :binId)
                              AND sm.batchNumber = :batchNumber
                        """)
        BigDecimal getOnHandForBatchNumber(
                        @Param("productId") Long productId,
                        @Param("binId") Long binId,
                        @Param("batchNumber") String batchNumber);

        @Query("""
                            SELECT sm.batchNumber, sm.expiryDate, COALESCE(SUM(sm.quantity), 0)
                            FROM StockMovement sm
                            WHERE sm.warehouseId = :warehouseId
                              AND sm.productId = :productId
                              AND ((:binId IS NULL AND sm.binId IS NULL) OR sm.binId = :binId)
                            GROUP BY sm.batchNumber, sm.expiryDate
                            HAVING COALESCE(SUM(sm.quantity), 0) <> 0
                        """)
        List<Object[]> findStockIdentitiesByProductAndBin(
                        @Param("warehouseId") Long warehouseId,
                        @Param("productId") Long productId,
                        @Param("binId") Long binId);

        @Query("""
                            SELECT sm.productId, sm.batchNumber, sm.serialNumber, sm.expiryDate, COALESCE(SUM(sm.quantity), 0)
                            FROM StockMovement sm
                            WHERE sm.binId = :binId
                            GROUP BY sm.productId, sm.batchNumber, sm.serialNumber, sm.expiryDate
                            HAVING COALESCE(SUM(sm.quantity), 0) > 0
                            ORDER BY sm.productId, sm.expiryDate, sm.batchNumber, sm.serialNumber
                        """)
        List<Object[]> findStockIdentitiesByBin(@Param("binId") Long binId);

        /** Earliest inbound date per stock identity in a bin: [productId, batch, serial, expiry, minDate]. */
        @Query("""
                            SELECT sm.productId, sm.batchNumber, sm.serialNumber, sm.expiryDate, MIN(sm.movementDate)
                            FROM StockMovement sm
                            WHERE sm.binId = :binId AND sm.quantity > 0
                            GROUP BY sm.productId, sm.batchNumber, sm.serialNumber, sm.expiryDate
                        """)
        List<Object[]> findFirstInboundDatesByBin(@Param("binId") Long binId);

        // ✅ Find bins that currently hold stock for a specific product in a warehouse
        // Used by stock-take approval to auto-resolve bin when item has no explicit bin assignment
        @Query("""
                            SELECT sm.binId, COALESCE(SUM(sm.quantity), 0)
                            FROM StockMovement sm
                            WHERE sm.warehouseId = :warehouseId
                              AND sm.productId = :productId
                              AND sm.binId IS NOT NULL
                            GROUP BY sm.binId
                            HAVING SUM(sm.quantity) > 0
                            ORDER BY SUM(sm.quantity) DESC
                        """)
        List<Object[]> findActiveBinsByWarehouseAndProduct(
                        @Param("warehouseId") Long warehouseId,
                        @Param("productId") Long productId);

        // Bins holding stock for several products, optionally limited to one warehouse and/or
        // branch: [productId, binId, qty], largest holding first. Used to show a product's
        // rack zone/locator on item pickers when the product form has none set.
        @Query("""
                            SELECT sm.productId, sm.binId, COALESCE(SUM(sm.quantity), 0)
                            FROM StockMovement sm
                            WHERE sm.productId IN :productIds
                              AND sm.binId IS NOT NULL
                              AND (:warehouseId IS NULL OR sm.warehouseId = :warehouseId)
                              AND (:branchId IS NULL OR sm.branchId = :branchId)
                            GROUP BY sm.productId, sm.binId
                            HAVING SUM(sm.quantity) > 0
                            ORDER BY SUM(sm.quantity) DESC
                        """)
        List<Object[]> findStockedBinsForProducts(
                        @Param("productIds") java.util.Collection<Long> productIds,
                        @Param("warehouseId") Long warehouseId,
                        @Param("branchId") Long branchId);

        // ✅ Per-bin stock snapshot: used by stock-take session creation to create one item per (product, bin)
        // Returns rows for both located (binId != null) and unlocated (binId = null) stock
        @Query("""
                            SELECT sm.productId, sm.binId, COALESCE(SUM(sm.quantity), 0)
                            FROM StockMovement sm
                            WHERE sm.warehouseId = :warehouseId
                            GROUP BY sm.productId, sm.binId
                            HAVING SUM(sm.quantity) > 0
                        """)
        List<Object[]> findStockByWarehouseAndBins(@Param("warehouseId") Long warehouseId);

        // ✅ Optimized variant: restricts the warehouse/bin aggregation to a specific set of products.
        // Used by BinStockService.getStockByBin() to avoid scanning the entire warehouse — only the
        // products that actually exist in the requested bin are included. Same projection as
        // findStockByWarehouseAndBins: [productId, binId, SUM(quantity)].
        @Query("""
                            SELECT sm.productId, sm.binId, COALESCE(SUM(sm.quantity), 0)
                            FROM StockMovement sm
                            WHERE sm.warehouseId = :warehouseId
                              AND sm.productId IN :productIds
                            GROUP BY sm.productId, sm.binId
                            HAVING SUM(sm.quantity) > 0
                        """)
        List<Object[]> findStockByWarehouseAndBinsForProducts(
                        @Param("warehouseId") Long warehouseId,
                        @Param("productIds") List<Long> productIds);

        @Query("""
                            SELECT sm.productId,
                                   sm.binId,
                                   sm.zoneId,
                                   sm.locatorId,
                                   sm.batchNumber,
                                   sm.expiryDate,
                                   COALESCE(SUM(sm.quantity), 0),
                                   MAX(sm.unitCost)
                            FROM StockMovement sm
                            WHERE sm.warehouseId = :warehouseId
                              AND sm.productId IN :productIds
                            GROUP BY sm.productId, sm.binId, sm.zoneId, sm.locatorId, sm.batchNumber, sm.expiryDate
                            HAVING COALESCE(SUM(sm.quantity), 0) > 0
                            ORDER BY sm.productId, sm.binId, sm.batchNumber
                        """)
        List<Object[]> findStockTakeSnapshotIdentities(
                        @Param("warehouseId") Long warehouseId,
                        @Param("productIds") List<Long> productIds);

        // ✅ Stock for a specific product in a specific bin (for per-bin system qty refresh)
        @Query("""
                            SELECT COALESCE(SUM(sm.quantity), 0)
                            FROM StockMovement sm
                            WHERE sm.warehouseId = :warehouseId
                              AND sm.productId = :productId
                              AND sm.binId = :binId
                        """)
        BigDecimal getStockByBin(
                        @Param("warehouseId") Long warehouseId,
                        @Param("productId") Long productId,
                        @Param("binId") Long binId);

        // ✅ Weighted average cost — uses unitCost from inbound movements (GRN / Purchase)
        // Returns null if no costed movements exist (caller should fallback to product pricing cost)
        @Query("""
                            SELECT CASE WHEN COALESCE(SUM(sm.quantity), 0) = 0 THEN null
                                        ELSE SUM(sm.unitCost * sm.quantity) / SUM(sm.quantity)
                                   END
                            FROM StockMovement sm
                            WHERE sm.productId = :productId
                              AND sm.warehouseId = :warehouseId
                              AND sm.quantity > 0
                              AND sm.unitCost IS NOT NULL
                              AND sm.unitCost > 0
                        """)
        BigDecimal getWeightedAverageCost(
                        @Param("productId") Long productId,
                        @Param("warehouseId") Long warehouseId);

        // ✅ Weighted-average cost for a specific batch in a specific warehouse
        @Query("""
                            SELECT CASE WHEN COALESCE(SUM(sm.quantity), 0) = 0 THEN null
                                        ELSE SUM(sm.unitCost * sm.quantity) / SUM(sm.quantity)
                                   END
                            FROM StockMovement sm
                            WHERE sm.productId = :productId
                              AND sm.warehouseId = :warehouseId
                              AND sm.batchNumber = :batchNumber
                              AND sm.quantity > 0
                              AND sm.unitCost IS NOT NULL
                              AND sm.unitCost > 0
                        """)
        BigDecimal getWeightedAverageCostByBatch(
                        @Param("productId") Long productId,
                        @Param("warehouseId") Long warehouseId,
                        @Param("batchNumber") String batchNumber);

        // ✅ On-hand qty for a specific product + batch in a warehouse (all bins)
        @Query("""
                            SELECT COALESCE(SUM(sm.quantity), 0)
                            FROM StockMovement sm
                            WHERE sm.productId = :productId
                              AND sm.warehouseId = :warehouseId
                              AND sm.batchNumber = :batchNumber
                        """)
        java.math.BigDecimal getOnHandByBatch(
                        @Param("productId") Long productId,
                        @Param("warehouseId") Long warehouseId,
                        @Param("batchNumber") String batchNumber);

        // ✅ Batch weighted-average cost per product for a specific warehouse
        // Returns rows: [productId, avgCost]
        @Query("""
                            SELECT sm.productId,
                                   CASE WHEN COALESCE(SUM(sm.quantity), 0) = 0 THEN null
                                        ELSE SUM(sm.unitCost * sm.quantity) / SUM(sm.quantity)
                                   END
                            FROM StockMovement sm
                            WHERE sm.warehouseId = :warehouseId
                              AND sm.quantity > 0
                              AND sm.unitCost IS NOT NULL
                              AND sm.unitCost > 0
                            GROUP BY sm.productId
                        """)
        List<Object[]> getBatchWeightedAvgCostByWarehouse(@Param("warehouseId") Long warehouseId);

        @Query("""
                            SELECT sm.productId,
                                   CASE WHEN COALESCE(SUM(sm.quantity), 0) = 0 THEN null
                                        ELSE SUM(sm.unitCost * sm.quantity) / SUM(sm.quantity)
                                   END
                            FROM StockMovement sm
                            WHERE sm.warehouseId = :warehouseId
                              AND sm.quantity > 0
                              AND sm.unitCost IS NOT NULL
                              AND sm.unitCost > 0
                              AND (CAST(:dateTo AS date) IS NULL OR sm.movementDate <= CAST(:dateTo AS date))
                            GROUP BY sm.productId
                        """)
        List<Object[]> getBatchWeightedAvgCostByWarehouseUpToDate(@Param("warehouseId") Long warehouseId, @Param("dateTo") LocalDate dateTo);

        @Query(value = """
                            SELECT t.product_id, t.unit_cost
                            FROM (
                                SELECT product_id, unit_cost,
                                       ROW_NUMBER() OVER (
                                           PARTITION BY product_id
                                           ORDER BY movement_date DESC, id DESC
                                       ) AS rn
                                FROM stock_movements
                                WHERE warehouse_id = :warehouseId
                                  AND quantity > 0
                                  AND unit_cost IS NOT NULL
                                  AND unit_cost > 0
                            ) t
                            WHERE t.rn = 1
                        """, nativeQuery = true)
        List<Object[]> getBatchLifoCostByWarehouse(@Param("warehouseId") Long warehouseId);

        @Query(value = """
                            SELECT t.product_id, t.unit_cost
                            FROM (
                                SELECT product_id, unit_cost,
                                       ROW_NUMBER() OVER (
                                           PARTITION BY product_id
                                           ORDER BY movement_date DESC, id DESC
                                       ) AS rn
                                FROM stock_movements
                                WHERE warehouse_id = :warehouseId
                                  AND quantity > 0
                                  AND unit_cost IS NOT NULL
                                  AND unit_cost > 0
                                  AND (CAST(:dateTo AS date) IS NULL OR movement_date <= CAST(:dateTo AS date))
                            ) t
                            WHERE t.rn = 1
                        """, nativeQuery = true)
        List<Object[]> getBatchLifoCostByWarehouseUpToDate(@Param("warehouseId") Long warehouseId, @Param("dateTo") LocalDate dateTo);

        @Query(value = """
                            SELECT t.product_id, t.unit_cost
                            FROM (
                                SELECT product_id, unit_cost,
                                       ROW_NUMBER() OVER (
                                           PARTITION BY product_id
                                           ORDER BY movement_date ASC, id ASC
                                       ) AS rn
                                FROM stock_movements
                                WHERE warehouse_id = :warehouseId
                                  AND quantity > 0
                                  AND unit_cost IS NOT NULL
                                  AND unit_cost > 0
                            ) t
                            WHERE t.rn = 1
                        """, nativeQuery = true)
        List<Object[]> getBatchFifoCostByWarehouse(@Param("warehouseId") Long warehouseId);

        @Query(value = """
                            SELECT t.product_id, t.unit_cost
                            FROM (
                                SELECT product_id, unit_cost,
                                       ROW_NUMBER() OVER (
                                           PARTITION BY product_id
                                           ORDER BY movement_date ASC, id ASC
                                       ) AS rn
                                FROM stock_movements
                                WHERE warehouse_id = :warehouseId
                                  AND quantity > 0
                                  AND unit_cost IS NOT NULL
                                  AND unit_cost > 0
                                  AND (CAST(:dateTo AS date) IS NULL OR movement_date <= CAST(:dateTo AS date))
                            ) t
                            WHERE t.rn = 1
                        """, nativeQuery = true)
        List<Object[]> getBatchFifoCostByWarehouseUpToDate(@Param("warehouseId") Long warehouseId, @Param("dateTo") LocalDate dateTo);

        // ✅ Unlocated stock (no bin assigned) for a product in a warehouse
        @Query("""
                            SELECT COALESCE(SUM(sm.quantity), 0)
                            FROM StockMovement sm
                            WHERE sm.warehouseId = :warehouseId
                              AND sm.productId = :productId
                              AND sm.binId IS NULL
                        """)
        BigDecimal getUnlocatedStock(
                        @Param("warehouseId") Long warehouseId,
                        @Param("productId") Long productId);

        // ✅ Granular product stock with hierarchical filters
        @Query("""
                            SELECT COALESCE(SUM(sm.quantity), 0)
                            FROM StockMovement sm
                            WHERE (:productId IS NULL OR sm.productId = :productId)
                              AND sm.warehouseId = :warehouseId
                              AND (:binId IS NULL OR sm.binId = :binId)
                              AND (:locatorId IS NULL OR sm.locatorId = :locatorId)
                              AND (:zoneId IS NULL OR sm.zoneId = :zoneId)
                        """)
        BigDecimal getAvailableStockWithFilters(
                        @Param("warehouseId") Long warehouseId,
                        @Param("productId") Long productId,
                        @Param("zoneId") Long zoneId,
                        @Param("locatorId") Long locatorId,
                        @Param("binId") Long binId);

        /** Global inventory valuation: SUM(qty × unitCost) across all inbound movements with cost. Used by reconciliation. */
        @Query("SELECT COALESCE(SUM(sm.quantity * sm.unitCost), 0) FROM StockMovement sm WHERE sm.quantity > 0 AND sm.unitCost IS NOT NULL AND sm.unitCost > 0")
        BigDecimal sumGlobalInventoryValue();

        /**
         * Single query replacing countOutOfStockActiveProducts, countLowStockActiveProducts,
         * findLowStockProductsForDashboard, and sumGlobalInventoryValue.
         * Returns one row per active product: [id, code, name, on_hand, last_sold, stock_value].
         * Callers compute all four metrics from this result set in memory.
         */
        @Query(value = """
                SELECT p.id,
                       p.code,
                       p.name,
                       COALESCE(SUM(sm.quantity), 0) AS on_hand,
                       MAX(CASE WHEN sm.quantity < 0 THEN sm.movement_date END) AS last_sold,
                       COALESCE(SUM(CASE WHEN sm.quantity > 0 AND sm.unit_cost IS NOT NULL AND sm.unit_cost > 0
                                        THEN sm.quantity * sm.unit_cost ELSE 0 END), 0) AS stock_value
                FROM products p
                LEFT JOIN stock_movements sm ON sm.product_id = p.id
                LEFT JOIN warehouses w ON sm.warehouse_id = w.id
                WHERE p.is_active = true
                AND (:branchId IS NULL OR w.branch_id = :branchId OR sm.warehouse_id IS NULL)
                GROUP BY p.id, p.code, p.name
                """, nativeQuery = true)
        List<Object[]> findActiveProductStockSummary(@Param("branchId") Long branchId);

        default List<Object[]> findActiveProductStockSummary() {
            return findActiveProductStockSummary(null);
        }

        /** All distinct (productId, warehouseId) pairs that have at least one movement. */
        @Query("""
                    SELECT DISTINCT sm.productId, sm.warehouseId
                    FROM StockMovement sm
                    WHERE sm.productId IS NOT NULL AND sm.warehouseId IS NOT NULL
                """)
        List<Object[]> findAllDistinctProductWarehousePairs();

        // Outbound movements for a specific batch — used by POS batch check to find which
        // invoices actually consumed this exact batch unit (SALES_INVOICE or DELIVERY_NOTE deductions).
        @Query("SELECT sm FROM StockMovement sm " +
               "WHERE LOWER(sm.batchNumber) = LOWER(:batchNumber) " +
               "AND sm.sourceType IN :sourceTypes " +
               "AND sm.quantity < 0 " +
               "ORDER BY sm.movementDate DESC")
        List<StockMovement> findOutboundByBatchNumber(
                @Param("batchNumber") String batchNumber,
                @Param("sourceTypes") List<StockSourceType> sourceTypes);

        // §1.4 Net-available stock: on-hand minus RESERVED batch allocations.
        // For non-batch products the subtraction is 0 (no allocations exist).
        // Used by POS and multi-counter deployment to prevent oversell from layaways and
        // in-flight checkouts that have reserved but not yet consumed stock.
        @Query(value = """
                    SELECT COALESCE(
                        (SELECT SUM(sm.quantity)
                         FROM stock_movements sm
                         WHERE sm.warehouse_id = :warehouseId
                           AND sm.product_id   = :productId), 0)
                    - COALESCE(
                        (SELECT SUM(ba.quantity)
                         FROM batch_allocations ba
                         WHERE ba.product_id = :productId
                           AND ba.status = 'RESERVED'), 0)
                """, nativeQuery = true)
        BigDecimal getNetAvailableStock(
                @Param("warehouseId") Long warehouseId,
                @Param("productId")   Long productId);

        @Query(value = """
                    SELECT sm.product_id,
                           COALESCE(SUM(sm.quantity), 0)
                           - COALESCE((SELECT SUM(ba.quantity)
                                        FROM batch_allocations ba
                                        WHERE ba.product_id = sm.product_id
                                          AND ba.status = 'RESERVED'), 0)
                    FROM stock_movements sm
                    WHERE sm.warehouse_id = :warehouseId
                      AND sm.product_id IN :productIds
                    GROUP BY sm.product_id
                """, nativeQuery = true)
        List<Object[]> getNetAvailableStockForProductsInWarehouse(
                @Param("warehouseId") Long warehouseId,
                @Param("productIds")  List<Long> productIds);

        // =========================================================================================
        // Branch-Level Inventory Phase 3 — DORMANT branch-scoped aggregate variants.
        //
        // These mirror the hot on-hand / net-available / valuation queries above, adding the
        // branch predicate `(sm.branchId IN :branchIds OR sm.branchId IS NULL)`. Legacy/global
        // rows (branch_id IS NULL) stay visible in every branch — the proven "null = shared" rule.
        //
        // NOTHING CALLS THESE YET. Phase 4+ wires them in behind InventoryBranchScopeResolver
        // (gated by inventory.branch-scope.enabled, default off). The existing unscoped methods
        // above are UNTOUCHED and remain the admin / All-Branches path. `branchIds` is never empty
        // (BranchAccessService.ListScope uses a -1 sentinel), so the IN clause is always valid.
        // =========================================================================================

        /** Branch-scoped variant of {@link #getTotalAvailableStockForProducts}. */
        @Query("""
                            SELECT sm.productId, COALESCE(SUM(sm.quantity), 0)
                            FROM StockMovement sm
                            WHERE sm.productId IN :productIds
                              AND (sm.branchId IN :branchIds OR sm.branchId IS NULL)
                            GROUP BY sm.productId
                        """)
        List<Object[]> getTotalAvailableStockForProductsAndBranchIdIn(
                        @Param("productIds") List<Long> productIds,
                        @Param("branchIds") java.util.Collection<Long> branchIds);

        /** Branch-scoped variant of {@link #getTotalAvailableStock} (single product). */
        @Query("""
                            SELECT COALESCE(SUM(sm.quantity), 0)
                            FROM StockMovement sm
                            WHERE sm.productId = :productId
                              AND (sm.branchId IN :branchIds OR sm.branchId IS NULL)
                        """)
        BigDecimal getTotalAvailableStockAndBranchIdIn(
                        @Param("productId") Long productId,
                        @Param("branchIds") java.util.Collection<Long> branchIds);

        /** Branch-scoped variant of {@link #findAllStockGroupedByProductAndWarehouse}. */
        @Query("""
                            SELECT sm.productId, sm.warehouseId, COALESCE(SUM(sm.quantity), 0)
                            FROM StockMovement sm
                            WHERE (sm.branchId IN :branchIds OR sm.branchId IS NULL)
                            GROUP BY sm.productId, sm.warehouseId
                        """)
        List<Object[]> findAllStockGroupedByProductAndWarehouseAndBranchIdIn(
                        @Param("branchIds") java.util.Collection<Long> branchIds);

        @Query("""
                            SELECT sm.productId, sm.warehouseId, COALESCE(SUM(sm.quantity), 0)
                            FROM StockMovement sm
                            WHERE sm.movementDate < :dateFrom
                            GROUP BY sm.productId, sm.warehouseId
                        """)
        List<Object[]> findOpeningBalanceGroupedByProductAndWarehouse(@Param("dateFrom") LocalDate dateFrom);

        @Query("""
                            SELECT sm.productId, sm.warehouseId, COALESCE(SUM(sm.quantity), 0)
                            FROM StockMovement sm
                            WHERE (sm.branchId IN :branchIds OR sm.branchId IS NULL)
                              AND sm.movementDate < :dateFrom
                            GROUP BY sm.productId, sm.warehouseId
                        """)
        List<Object[]> findOpeningBalanceGroupedByProductAndWarehouseAndBranchIdIn(
                        @Param("branchIds") java.util.Collection<Long> branchIds,
                        @Param("dateFrom") LocalDate dateFrom);


        /** Branch-scoped variant of {@link #findStockByProductsForAllWarehouses}. */
        @Query("""
                            SELECT sm.productId, sm.warehouseId, COALESCE(SUM(sm.quantity), 0)
                            FROM StockMovement sm
                            WHERE sm.productId IN :productIds
                              AND (sm.branchId IN :branchIds OR sm.branchId IS NULL)
                            GROUP BY sm.productId, sm.warehouseId
                        """)
        List<Object[]> findStockByProductsForAllWarehousesAndBranchIdIn(
                        @Param("productIds") List<Long> productIds,
                        @Param("branchIds") java.util.Collection<Long> branchIds);

        /** Branch-scoped variant of {@link #sumGlobalInventoryValue} (valuation over branch scope). */
        @Query("""
                            SELECT COALESCE(SUM(sm.quantity * sm.unitCost), 0)
                            FROM StockMovement sm
                            WHERE sm.quantity > 0 AND sm.unitCost IS NOT NULL AND sm.unitCost > 0
                              AND (sm.branchId IN :branchIds OR sm.branchId IS NULL)
                        """)
        BigDecimal sumInventoryValueByBranchIdIn(
                        @Param("branchIds") java.util.Collection<Long> branchIds);

        /**
         * Branch-scoped variant of {@link #getNetAvailableStockForProductsInWarehouse}. Native
         * (mirrors the RESERVED-allocation subtraction). The branch predicate is applied to the
         * on-hand sum; RESERVED allocations are product-level (not branch-stamped) and unchanged.
         */
        @Query(value = """
                    SELECT sm.product_id,
                           COALESCE(SUM(sm.quantity), 0)
                           - COALESCE((SELECT SUM(ba.quantity)
                                        FROM batch_allocations ba
                                        WHERE ba.product_id = sm.product_id
                                          AND ba.status = 'RESERVED'), 0)
                    FROM stock_movements sm
                    WHERE sm.warehouse_id = :warehouseId
                      AND sm.product_id IN :productIds
                      AND (sm.branch_id IN :branchIds OR sm.branch_id IS NULL)
                    GROUP BY sm.product_id
                """, nativeQuery = true)
        List<Object[]> getNetAvailableStockForProductsInWarehouseAndBranchIdIn(
                @Param("warehouseId") Long warehouseId,
                @Param("productIds")  List<Long> productIds,
                @Param("branchIds")   java.util.Collection<Long> branchIds);

        /**
         * Branch-scoped variant of {@link #findAllStockGroupedByProductWarehouseAndBatch} (Phase 10,
         * inventory reports). Identical projection + GROUP BY; adds the branch predicate so the
         * all-warehouses report path can be narrowed to the active branch (+ global). Used only when
         * the toggle is on + a branch is active + branchScope=active; the unscoped method above stays
         * the consolidated / All-Branches / toggle-off path. branchIds never empty (sentinel).
         */
        @Query("""
                            SELECT sm.productId, sm.warehouseId, sm.batchNumber, sm.expiryDate, COALESCE(SUM(sm.quantity), 0)
                            FROM StockMovement sm
                            WHERE sm.branchId IN :branchIds
                            GROUP BY sm.productId, sm.warehouseId, sm.batchNumber, sm.expiryDate
                        """)
        List<Object[]> findAllStockGroupedByProductWarehouseAndBatchAndBranchIdIn(
                        @Param("branchIds") java.util.Collection<Long> branchIds);

        @Query("""
                            SELECT sm.productId, sm.warehouseId, sm.batchNumber, sm.expiryDate, COALESCE(SUM(sm.quantity), 0)
                            FROM StockMovement sm
                            WHERE sm.branchId IN :branchIds
                              AND (CAST(:dateTo AS date) IS NULL OR sm.movementDate <= CAST(:dateTo AS date))
                            GROUP BY sm.productId, sm.warehouseId, sm.batchNumber, sm.expiryDate
                        """)
        List<Object[]> findAllStockGroupedByProductWarehouseAndBatchAndBranchIdInUpToDate(
                        @Param("branchIds") java.util.Collection<Long> branchIds,
                        @Param("dateTo") java.time.LocalDate dateTo);

        @Query("""
                            SELECT sm.productId, sm.warehouseId, sm.batchNumber, sm.expiryDate, COALESCE(SUM(sm.quantity), 0)
                            FROM StockMovement sm
                            WHERE sm.warehouseId = :warehouseId
                              AND sm.batchNumber = :batchNumber
                            GROUP BY sm.productId, sm.warehouseId, sm.batchNumber, sm.expiryDate
                        """)
        List<Object[]> findStockByWarehouseAndBatch(
                        @Param("warehouseId") Long warehouseId,
                        @Param("batchNumber") String batchNumber);

        @Query("""
                            SELECT COALESCE(SUM(sm.quantity * sm.unitCost), 0)
                            FROM StockMovement sm
                            WHERE sm.quantity > 0 AND sm.unitCost > 0
                        """)
        BigDecimal sumTotalInventoryCost();

        @Query("""
                            SELECT COALESCE(SUM(sm.quantity * sm.unitCost), 0)
                            FROM StockMovement sm
                            WHERE sm.quantity > 0 AND sm.unitCost > 0
                              AND sm.warehouseId = :warehouseId
                        """)
        BigDecimal sumInventoryCostByWarehouse(@Param("warehouseId") Long warehouseId);

        @Query("""
                            SELECT COALESCE(SUM(sm.quantity * sm.unitCost), 0)
                            FROM StockMovement sm
                            WHERE sm.quantity > 0 AND sm.unitCost > 0
                              AND sm.productId = :productId
                        """)
        BigDecimal sumInventoryCostByProduct(@Param("productId") Long productId);

        /**
         * Branch-scoped full movement fetch (Phase 10 follow-up — secondary report data paths).
         * Own-branch + legacy/global null-branch rows, caller-supplied ordering.
         */
        @Query("SELECT sm FROM StockMovement sm WHERE sm.branchId IN :branchIds OR sm.branchId IS NULL")
        List<StockMovement> findAllInBranchScope(
                        @Param("branchIds") java.util.Collection<Long> branchIds,
                        org.springframework.data.domain.Sort sort);

    /**
     * Product ids, most active first — the ranking behind the global search modal's
     * empty-query preview.
     *
     * <p>Counts movements inside the activity window and breaks ties on the most recent
     * of them, so a product moved twice today outranks one moved twice last quarter.
     * Every quantity change in the system posts here (sales, receipts, stock takes,
     * transfers), which is what makes this "most used" rather than "most edited".
     *
     * <p>Runs over the existing {@code idx_sm_product_id} / {@code created_at} indexes
     * and returns ids only. The caller re-reads the products through its own
     * branch-scoped query, so this decides order and nothing about visibility.
     */
    @Query("SELECT sm.productId FROM StockMovement sm "
            + "WHERE sm.productId IS NOT NULL AND sm.createdAt >= :since "
            + "GROUP BY sm.productId "
            + "ORDER BY COUNT(sm.id) DESC, MAX(sm.createdAt) DESC")
    List<Long> findMostActiveProductIds(@Param("since") java.time.LocalDateTime since,
            org.springframework.data.domain.Pageable pageable);

}
