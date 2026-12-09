package com.billbull.backend.purchase.returns;

import java.math.BigDecimal;
import java.time.LocalDate;

/** A posted receipt (GRN or stock-receiving purchase invoice) that goods can be returned against. */
public class GrvSourceResult {
    public String sourceType;
    public Long sourceId;
    public String sourceNumber;
    public LocalDate sourceDate;
    public Long vendorId;
    public String vendorName;
    public String vendorInvoiceNo;
    public String lpoNumber;
    public Long branchId;
    public String branchName;
    public String warehouseName;
    public BigDecimal value;
    public int lineCount;
    /** Whether the goods are already billed (a GRV against it becomes a debit note). */
    public boolean invoiced;
    public String invoiceNumber;
}
