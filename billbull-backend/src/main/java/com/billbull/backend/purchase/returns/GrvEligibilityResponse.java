package com.billbull.backend.purchase.returns;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;

/**
 * Everything the GRV editor needs after a source is chosen: the source header, how the return
 * will settle, and per line the received / already-returned / returnable quantities plus the
 * serials and batches that can still go back.
 */
public class GrvEligibilityResponse {

    public boolean eligible = true;
    public String ineligibleReason;

    public String sourceType;
    public Long sourceId;
    public String sourceNumber;
    public LocalDate sourceDate;
    public Long vendorId;
    public String vendorName;
    public String vendorInvoiceNo;
    public Long branchId;
    public String branchName;
    public Long warehouseId;
    public String warehouseName;

    /** DEBIT_NOTE or GRN_CLEARING, as it would settle if posted now. */
    public String settlementMode;
    public Long linkedInvoiceId;
    public String linkedInvoiceNumber;

    /** Non-blocking things the user should know before posting. */
    public List<String> warnings = new ArrayList<>();

    public List<Line> lines = new ArrayList<>();

    public static class Line {
        public Long sourceLineId;
        public Long productId;
        public String itemCode;
        public String itemName;
        public String uom;
        /** Base units per one {@link #uom}. */
        public BigDecimal conversion;
        public BigDecimal receivedQty;
        /** On posted GRVs. */
        public BigDecimal returnedQty;
        /** On other draft GRVs (reserved until they post or are cancelled). */
        public BigDecimal pendingQty;
        public BigDecimal returnableQty;
        /** Base units of this product on hand in the source warehouse right now. */
        public BigDecimal onHandBase;
        public BigDecimal unitCost;
        public BigDecimal taxRate;
        public boolean serialTracked;
        public boolean lotTracked;
        public List<SerialOption> availableSerials = new ArrayList<>();
        public List<BatchOption> availableBatches = new ArrayList<>();
    }

    public static class SerialOption {
        public String serialNumber;
        public Long binId;
        public String binCode;
    }

    public static class BatchOption {
        public String batchNumber;
        public LocalDate expiryDate;
        public Long binId;
        public String binCode;
        public BigDecimal quantity;
    }
}
