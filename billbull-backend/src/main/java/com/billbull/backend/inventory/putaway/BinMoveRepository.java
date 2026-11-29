package com.billbull.backend.inventory.putaway;

import java.util.List;

import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface BinMoveRepository extends JpaRepository<BinMove, Long> {

    @Query("SELECT m FROM BinMove m WHERE m.warehouse.id = :warehouseId ORDER BY m.movedAt DESC, m.id DESC")
    List<BinMove> findRecentByWarehouse(@Param("warehouseId") Long warehouseId, Pageable pageable);
}
