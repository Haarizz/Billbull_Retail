package com.billbull.backend.purchase.returns;

import java.math.BigDecimal;
import java.time.LocalDate;

/** One row of the GRV register. */
public class GrvListResponse {
    public Long id;
    public String grvNumber;
    public LocalDate returnDate;
    public String status;
    public String sourceType;
    public Long sourceId;
    public String sourceNumber;
    public String vendorName;
    public Long branchId;
    public String branchName;
    public String warehouseName;
    public String settlementMode;
    public String linkedInvoiceNumber;
    public String reasonCode;
    public String reasonLabel;
    public String vendorReference;
    public int lineCount;
    public BigDecimal totalQuantity;
    public BigDecimal subTotal;
    public BigDecimal taxTotal;
    public BigDecimal grandTotal;
    public String createdBy;
}
