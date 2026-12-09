package com.billbull.backend.purchase.lpo;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;

public interface LpoItemRepository extends JpaRepository<LpoItem, Long> {

    @Query("SELECT li FROM LpoItem li " +
            "JOIN FETCH li.lpo l " +
            "WHERE li.product.id = :productId " +
            "AND l.status IN :statuses")
    List<LpoItem> findIncomingByProductIdAndStatusIn(@Param("productId") Long productId,
            @Param("statuses") List<LpoStatus> statuses);

    /**
     * Open (not yet fully received) LPO lines for the given products, inside a branch scope.
     * Row: [productId, lpoId, quantity, uom]. Used by {@link LpoSuggestionService} to count
     * stock already on order so a suggestion is not raised twice.
     */
    @Query("SELECT li.product.id, l.id, li.quantity, li.uom FROM LpoItem li JOIN li.lpo l " +
            "WHERE li.product.id IN :productIds AND l.status IN :statuses AND l.isActive = true " +
            "AND (:allBranches = true OR l.branchId IS NULL OR l.branchId IN :branchIds)")
    List<Object[]> findOpenOrderLines(@Param("productIds") List<Long> productIds,
            @Param("statuses") List<LpoStatus> statuses,
            @Param("allBranches") boolean allBranches,
            @Param("branchIds") java.util.Collection<Long> branchIds);

    /**
     * Vendors these products were last ordered from, newest first.
     * Row: [productId, vendorId, vendorName, vendorCode].
     */
    @Query("SELECT li.product.id, l.vendorId, l.vendorName, l.vendorCode FROM LpoItem li JOIN li.lpo l " +
            "WHERE li.product.id IN :productIds AND l.vendorId IS NOT NULL AND l.isActive = true " +
            "AND l.status <> com.billbull.backend.purchase.lpo.LpoStatus.CANCELLED " +
            "ORDER BY l.lpoDate DESC, l.id DESC")
    List<Object[]> findLastVendorsForProducts(@Param("productIds") List<Long> productIds);

}
