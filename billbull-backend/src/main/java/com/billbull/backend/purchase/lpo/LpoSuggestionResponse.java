package com.billbull.backend.purchase.lpo;

import java.math.BigDecimal;
import java.util.List;

/**
 * One auto-generated LPO suggestion: every below-reorder product that should be bought from
 * one vendor. {@code lines} use the same field names as {@link LpoItemResponse} so the LPO
 * editor can open a suggestion as a pre-filled draft.
 */
public record LpoSuggestionResponse(
        String id,
        Long vendorId,
        String vendor,
        String vendorCode,
        Long warehouseId,
        String warehouseName,
        int items,
        BigDecimal value,
        String urgency,
        List<String> reasons,
        List<Line> lines) {

    public record Line(
            Long productId,
            String itemCode,
            String itemName,
            String uom,
            Integer quantity,
            BigDecimal unitPrice,
            BigDecimal currentCost,
            BigDecimal lastPrice,
            BigDecimal purchaseTax,
            BigDecimal onHand,
            BigDecimal onOrder,
            Integer reorderLevel,
            Integer minStock,
            Integer maxStock,
            String urgency,
            String reason) {
    }
}
