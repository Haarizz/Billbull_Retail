package com.billbull.backend.inventory.warehouse;

import java.util.List;

/**
 * Request/response for the read-only "where will each line be put away" previews used by the
 * GRN, purchase invoice and LPO editors ({@code POST /api/grns|purchase-invoices|lpos/location-preview}).
 */
public final class ReceivingLocationPreview {

    private ReceivingLocationPreview() {
    }

    /**
     * @param key       opaque client row key, echoed back so the screen can match rows
     * @param productId product id; when null, {@code itemCode} identifies the product
     * @param itemCode  product code (purchase invoice lines carry the code, not the id)
     * @param binId     bin picked on the line, or null for automatic
     */
    public record LineRequest(String key, Long productId, String itemCode, Long binId) {
    }

    public record Request(Long warehouseId, Long headerBinId, List<LineRequest> lines) {
    }

    /** {@code source} is a LineLocationSource name; binId is null for NONE, or RECEIVING before it exists. */
    public record Line(
            String key,
            Long productId,
            Long binId,
            String binCode,
            String binName,
            String zoneName,
            String locatorName,
            String source) {
    }

    /** {@code locationControl} is the warehouse's effective LocationControlMode. */
    public record Response(
            Long warehouseId,
            String locationControl,
            Long receivingBinId,
            List<Line> lines) {
    }
}
