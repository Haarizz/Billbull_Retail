package com.billbull.backend.inventory.putaway;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

/** Request/response shapes for {@code /api/bin-moves}. */
public final class BinMoveDtos {

    private BinMoveDtos() {
    }

    /**
     * One stock identity to move. {@code batchNumber}/{@code serialNumber}/{@code expiryDate}
     * must match the identity as listed for {@code fromBinId} (null for untracked stock).
     *
     * @param setAsHomeBin also make {@code toBinId} the product's home bin
     */
    public record MoveLineRequest(
            Long productId,
            String batchNumber,
            String serialNumber,
            LocalDate expiryDate,
            Integer quantity,
            Long fromBinId,
            Long toBinId,
            boolean setAsHomeBin) {
    }

    public record MoveRequest(Long warehouseId, String remarks, List<MoveLineRequest> lines) {
    }

    public record MoveLineResponse(
            Long id,
            Long productId,
            String productCode,
            String productName,
            String batchNumber,
            String serialNumber,
            LocalDate expiryDate,
            Integer quantity,
            Long fromBinId,
            String fromBinLabel,
            Long toBinId,
            String toBinLabel,
            boolean homeBinUpdated) {
    }

    public record MoveResponse(
            Long id,
            String moveNo,
            Long warehouseId,
            String warehouseName,
            String moveType,
            String remarks,
            String movedBy,
            LocalDateTime movedAt,
            List<MoveLineResponse> lines) {
    }

    /**
     * One stock identity sitting in a bin.
     *
     * @param availableQuantity on hand minus reserved: what may be moved now
     * @param homeBinId         product's home bin in this warehouse (suggested destination), or null
     * @param firstReceivedOn   earliest inbound date of this identity into the bin (age in Receiving)
     */
    public record BinStockRow(
            Long productId,
            String productCode,
            String productName,
            String batchNumber,
            String serialNumber,
            LocalDate expiryDate,
            int quantity,
            int reservedQuantity,
            int availableQuantity,
            boolean serialTracked,
            boolean lotTracked,
            Long homeBinId,
            String homeBinLabel,
            LocalDate firstReceivedOn) {
    }

    /** What is waiting in one warehouse's RECEIVING bin. Overdue = waiting more than alertDays. */
    public record ReceivingSummary(
            Long warehouseId,
            String warehouseName,
            int lines,
            int units,
            int overdueLines,
            int overdueUnits,
            Integer oldestDays) {
    }

    /** Receiving backlog across the warehouses the user can see. */
    public record ReceivingOverview(int alertDays, List<ReceivingSummary> warehouses) {
    }

    /** Contents of one bin. {@code receiving} is true for a warehouse's system RECEIVING bin. */
    public record BinContents(
            Long warehouseId,
            String warehouseName,
            String locationControl,
            Long binId,
            String binLabel,
            boolean receiving,
            List<BinStockRow> rows) {
    }
}
