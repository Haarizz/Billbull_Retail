package com.billbull.backend.inventory.product;

import java.util.List;
import java.util.Optional;

import org.springframework.data.jpa.repository.JpaRepository;

public interface ProductInventoryPolicyRepository extends JpaRepository<ProductInventoryPolicy, Long> {
    Optional<ProductInventoryPolicy> findByProductId(Long productId);

    List<ProductInventoryPolicy> findByProductIdIn(List<Long> productIds);

    /**
     * Active, non-draft products that have a reorder level or minimum stock configured —
     * the candidates for auto-generated LPO suggestions.
     */
    @org.springframework.data.jpa.repository.Query("SELECT pi FROM ProductInventoryPolicy pi JOIN FETCH pi.product p " +
            "LEFT JOIN FETCH pi.defaultVendor LEFT JOIN FETCH pi.warehouse " +
            "WHERE p.isActive = true AND pi.isActive = true " +
            "AND (p.status IS NULL OR p.status <> com.billbull.backend.inventory.product.ProductStatus.DRAFT) " +
            "AND (COALESCE(pi.reorderLevel, 0) > 0 OR COALESCE(pi.minStock, 0) > 0)")
    List<ProductInventoryPolicy> findReorderCandidates();
}
