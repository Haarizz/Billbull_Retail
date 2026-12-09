package com.billbull.backend.purchase.returns;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

/** Full Goods Return Voucher, as the GRV screen and its print show it. */
public class GrvDetailResponse {

    public Long id;
    public String grvNumber;
    public LocalDate returnDate;
    public String status;
    public String statusReason;

    public String sourceType;
    public Long sourceId;
    public String sourceNumber;
    public LocalDate sourceDate;

    public Long vendorId;
    public String vendorName;
    public String vendorCode;

    public Long branchId;
    public String branchName;
    public Long warehouseId;
    public String warehouseName;

    public String settlementMode;
    public Long linkedInvoiceId;
    public String linkedInvoiceNumber;
    public String journalReference;

    public String reasonCode;
    public String reasonLabel;
    public String reason;
    public String notes;
    public String vendorReference;
    public String vehicleNo;
    public String driverName;

    public BigDecimal subTotal;
    public BigDecimal taxTotal;
    public BigDecimal grandTotal;
    public BigDecimal inventoryCost;
    public BigDecimal totalQuantity;

    public LocalDateTime createdAt;
    public String createdBy;
    public LocalDateTime postedAt;
    public String postedBy;
    public LocalDateTime cancelledAt;
    public String cancelledBy;
    public LocalDateTime reversedAt;
    public String reversedBy;

    public List<Line> lines = new ArrayList<>();

    public static class Line {
        public Long id;
        public Integer lineNo;
        public Long sourceLineId;
        public Long productId;
        public String itemCode;
        public String itemName;
        public String uom;
        public BigDecimal quantity;
        public Integer baseQuantity;
        public BigDecimal unitCost;
        public BigDecimal taxRate;
        public BigDecimal taxAmount;
        public BigDecimal lineTotal;
        public BigDecimal inventoryCost;
        public String reasonCode;
        public String reasonLabel;
        public String remarks;
        /** Requested serials on a draft; the serials actually taken once posted. */
        public List<String> serialNumbers = new ArrayList<>();
        public List<String> batchNumbers = new ArrayList<>();
        public List<Allocation> allocations = new ArrayList<>();
    }

    public static class Allocation {
        public Long binId;
        public String binCode;
        public String batchNumber;
        public LocalDate expiryDate;
        public String serialNumber;
        public Integer quantity;
    }
}
