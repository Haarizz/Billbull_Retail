package com.billbull.backend.purchase.returns;

import com.billbull.backend.purchase.grn.GrnEntity;
import com.billbull.backend.purchase.invoice.PurchaseInvoice;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Collection;
import java.util.List;
import java.util.Optional;

@Repository
public interface PurchaseReturnRepository extends JpaRepository<PurchaseReturn, Long> {

    boolean existsByGrvNumber(String grvNumber);

    @Query("SELECT r.grvNumber FROM PurchaseReturn r WHERE r.grvNumber LIKE CONCAT(:prefix, '%')")
    List<String> findGrvNumbersByPrefix(@Param("prefix") String prefix);

    // ARCHFIX §1.6: items + branch are LAZY — JOIN FETCH them for the read paths that serialize the
    // return (list / by-id). DISTINCT collapses the items-join row duplication.
    @Query("SELECT DISTINCT r FROM PurchaseReturn r LEFT JOIN FETCH r.items LEFT JOIN FETCH r.branch "
            + "ORDER BY r.returnDate DESC, r.id DESC")
    List<PurchaseReturn> findAllWithItems();

    @Query("SELECT r FROM PurchaseReturn r LEFT JOIN FETCH r.items LEFT JOIN FETCH r.branch WHERE r.id = :id")
    Optional<PurchaseReturn> findByIdWithItems(@Param("id") Long id);

    /** Row lock for post / cancel / reverse, so two clicks cannot both act on one voucher. */
    @org.springframework.data.jpa.repository.Lock(jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT r FROM PurchaseReturn r WHERE r.id = :id")
    Optional<PurchaseReturn> findByIdForUpdate(@Param("id") Long id);

    // ---- Stock identities (read from the append-only stock ledger) ----

    /** Inbound movements a source document posted (what it actually put into stock). */
    @Query("SELECT sm FROM StockMovement sm WHERE sm.sourceType = :sourceType AND sm.sourceId = :sourceId "
            + "AND sm.quantity > 0 ORDER BY sm.id")
    List<com.billbull.backend.purchase.stockmovement.StockMovement> findInboundMovementsForSource(
            @Param("sourceType") com.billbull.backend.purchase.stockmovement.StockSourceType sourceType,
            @Param("sourceId") Long sourceId);

    /**
     * Current on-hand of one product in one warehouse by stock identity.
     * Rows: [binId, batchNumber, expiryDate, SUM(quantity)], positive balances only.
     */
    @Query("SELECT sm.binId, sm.batchNumber, sm.expiryDate, SUM(sm.quantity) FROM StockMovement sm "
            + "WHERE sm.productId = :productId AND sm.warehouseId = :warehouseId "
            + "GROUP BY sm.binId, sm.batchNumber, sm.expiryDate HAVING SUM(sm.quantity) > 0")
    List<Object[]> findOnHandIdentities(@Param("productId") Long productId,
                                        @Param("warehouseId") Long warehouseId);

    /**
     * Quantity (in each source line's own unit) already on GRVs against one source document, per
     * source line, for vouchers in the given statuses. Rows: [sourceLineId, SUM(quantity)].
     * {@code excludeId} leaves out the voucher being edited (pass -1 to exclude nothing).
     */
    @Query("SELECT i.sourceLineId, COALESCE(SUM(i.quantity), 0) FROM PurchaseReturnItem i "
            + "WHERE i.purchaseReturn.sourceType = :sourceType AND i.purchaseReturn.sourceId = :sourceId "
            + "AND i.purchaseReturn.status IN :statuses AND i.purchaseReturn.id <> :excludeId "
            + "GROUP BY i.sourceLineId")
    List<Object[]> sumQuantityBySourceLine(@Param("sourceType") GrvSourceType sourceType,
                                           @Param("sourceId") Long sourceId,
                                           @Param("statuses") Collection<PurchaseReturnStatus> statuses,
                                           @Param("excludeId") Long excludeId);

    /** Same as {@link #sumQuantityBySourceLine} restricted to one settlement mode. */
    @Query("SELECT i.sourceLineId, COALESCE(SUM(i.quantity), 0) FROM PurchaseReturnItem i "
            + "WHERE i.purchaseReturn.sourceType = :sourceType AND i.purchaseReturn.sourceId = :sourceId "
            + "AND i.purchaseReturn.status IN :statuses AND i.purchaseReturn.settlementMode = :mode "
            + "GROUP BY i.sourceLineId")
    List<Object[]> sumQuantityBySourceLineAndMode(@Param("sourceType") GrvSourceType sourceType,
                                                  @Param("sourceId") Long sourceId,
                                                  @Param("statuses") Collection<PurchaseReturnStatus> statuses,
                                                  @Param("mode") GrvSettlementMode mode);

    /**
     * GRN Clearing already released by posted GRVs against one GRN (value + VAT, i.e. grandTotal):
     * the purchase invoice later raised against that GRN clears only the remainder.
     */
    @Query("SELECT COALESCE(SUM(r.grandTotal), 0) FROM PurchaseReturn r "
            + "WHERE r.sourceType = com.billbull.backend.purchase.returns.GrvSourceType.GRN "
            + "AND r.sourceId = :grnId "
            + "AND r.settlementMode = com.billbull.backend.purchase.returns.GrvSettlementMode.GRN_CLEARING "
            + "AND r.status IN :statuses")
    BigDecimal sumGrnClearingReturnedForGrn(@Param("grnId") Long grnId,
                                            @Param("statuses") Collection<PurchaseReturnStatus> statuses);

    /** Posted debit-note totals per vendor name. Rows: [vendorName, SUM(grandTotal)]. */
    @Query("SELECT r.vendorName, COALESCE(SUM(r.grandTotal), 0) FROM PurchaseReturn r "
            + "WHERE r.settlementMode = com.billbull.backend.purchase.returns.GrvSettlementMode.DEBIT_NOTE "
            + "AND r.status IN :statuses GROUP BY r.vendorName")
    List<Object[]> sumDebitNotesGroupedByVendorName(@Param("statuses") Collection<PurchaseReturnStatus> statuses);

    @Query("SELECT COALESCE(SUM(r.grandTotal), 0) FROM PurchaseReturn r "
            + "WHERE r.settlementMode = com.billbull.backend.purchase.returns.GrvSettlementMode.DEBIT_NOTE "
            + "AND r.status IN :statuses AND r.vendorName = :vendorName")
    BigDecimal sumDebitNotesForVendorName(@Param("vendorName") String vendorName,
                                          @Param("statuses") Collection<PurchaseReturnStatus> statuses);

    @Query("SELECT COALESCE(SUM(r.grandTotal), 0) FROM PurchaseReturn r "
            + "WHERE r.settlementMode = com.billbull.backend.purchase.returns.GrvSettlementMode.DEBIT_NOTE "
            + "AND r.status IN :statuses AND r.vendorName = :vendorName AND r.returnDate < :startDate")
    BigDecimal sumDebitNotesForVendorBefore(@Param("vendorName") String vendorName,
                                            @Param("startDate") LocalDate startDate,
                                            @Param("statuses") Collection<PurchaseReturnStatus> statuses);

    @Query("SELECT r FROM PurchaseReturn r "
            + "WHERE r.settlementMode = com.billbull.backend.purchase.returns.GrvSettlementMode.DEBIT_NOTE "
            + "AND r.status IN :statuses AND r.vendorName = :vendorName "
            + "AND r.returnDate BETWEEN :startDate AND :endDate ORDER BY r.returnDate, r.id")
    List<PurchaseReturn> findDebitNotesForVendor(@Param("vendorName") String vendorName,
                                                 @Param("startDate") LocalDate startDate,
                                                 @Param("endDate") LocalDate endDate,
                                                 @Param("statuses") Collection<PurchaseReturnStatus> statuses);

    // ---- Source document search (GRV "find the receipt" step) ----

    @Query("SELECT g FROM GrnEntity g WHERE g.stockPosted = true "
            + "AND g.status = com.billbull.backend.purchase.grn.GrnStatus.POSTED "
            + "AND (:q = '' OR LOWER(g.grnNo) LIKE :q OR LOWER(g.vendorName) LIKE :q "
            + "     OR LOWER(COALESCE(g.lpoNumber, '')) LIKE :q OR LOWER(COALESCE(g.vendorInvoiceNo, '')) LIKE :q) "
            + "AND (:vendorId IS NULL OR g.vendorId = :vendorId) "
            + "ORDER BY g.grnDate DESC, g.id DESC")
    List<GrnEntity> searchReturnableGrns(@Param("q") String likeQuery,
                                         @Param("vendorId") Long vendorId,
                                         Pageable page);

    @Query("SELECT i FROM PurchaseInvoice i "
            + "WHERE i.status = com.billbull.backend.purchase.invoice.InvoiceStatus.POSTED "
            + "AND (i.sourceType IS NULL OR UPPER(i.sourceType) <> 'AGAINST_GRN') "
            + "AND (:q = '' OR LOWER(i.invoiceNumber) LIKE :q OR LOWER(i.vendorName) LIKE :q "
            + "     OR LOWER(COALESCE(i.vendorInvoiceNo, '')) LIKE :q) "
            + "AND (:vendorId IS NULL OR i.vendorId = :vendorId) "
            + "ORDER BY i.invoiceDate DESC, i.id DESC")
    List<PurchaseInvoice> searchReturnableInvoices(@Param("q") String likeQuery,
                                                   @Param("vendorId") Long vendorId,
                                                   Pageable page);

    /** The posted invoice raised against a GRN, if any (the newest when several exist). */
    @Query("SELECT i FROM PurchaseInvoice i WHERE i.grnId = :grnId "
            + "AND i.status = com.billbull.backend.purchase.invoice.InvoiceStatus.POSTED "
            + "ORDER BY i.invoiceDate DESC, i.id DESC")
    List<PurchaseInvoice> findPostedInvoicesForGrn(@Param("grnId") Long grnId);

    /** Invoices against a GRN that are neither posted nor reversed (draft / awaiting approval). */
    @Query("SELECT i FROM PurchaseInvoice i WHERE i.grnId = :grnId "
            + "AND i.status NOT IN (com.billbull.backend.purchase.invoice.InvoiceStatus.POSTED, "
            + "                     com.billbull.backend.purchase.invoice.InvoiceStatus.REVERSED)")
    List<PurchaseInvoice> findOpenInvoicesForGrn(@Param("grnId") Long grnId);
}
