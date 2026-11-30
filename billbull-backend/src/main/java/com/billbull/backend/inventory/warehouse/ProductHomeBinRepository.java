package com.billbull.backend.inventory.warehouse;

import java.util.List;
import java.util.Optional;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface ProductHomeBinRepository extends JpaRepository<ProductHomeBin, Long> {

    Optional<ProductHomeBin> findByProductIdAndWarehouse_Id(Long productId, Long warehouseId);

    @Query("SELECT h FROM ProductHomeBin h JOIN FETCH h.warehouse JOIN FETCH h.bin b "
            + "JOIN FETCH b.locator l JOIN FETCH l.zone WHERE h.productId = :productId ORDER BY h.warehouse.name")
    List<ProductHomeBin> findAllForProduct(@Param("productId") Long productId);

    /** Home bins of several products in one warehouse: [productId, binId]. */
    @Query("SELECT h.productId, h.bin.id FROM ProductHomeBin h "
            + "WHERE h.productId IN :productIds AND h.warehouse.id = :warehouseId")
    List<Object[]> findBinIdsForProductsInWarehouse(@Param("productIds") java.util.Collection<Long> productIds,
                                                    @Param("warehouseId") Long warehouseId);

    boolean existsByBin_Id(Long binId);

    List<ProductHomeBin> findAllByBin_Id(Long binId);
}
