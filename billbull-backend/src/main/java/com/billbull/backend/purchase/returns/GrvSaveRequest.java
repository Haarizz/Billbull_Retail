package com.billbull.backend.purchase.returns;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;

/** Create / update a draft Goods Return Voucher. */
public class GrvSaveRequest {

    public GrvSourceType sourceType;
    public Long sourceId;

    /** Only read when GRV auto-numbering is OFF. */
    public String grvNumber;
    public LocalDate returnDate;

    public String reasonCode;
    public String reason;
    public String notes;
    public String vendorReference;
    public String vehicleNo;
    public String driverName;

    public List<Line> lines = new ArrayList<>();

    public static class Line {
        /** grn_items.id or purchase_invoice_items.id. */
        public Long sourceLineId;
        /** In the source line's unit. Lines with no quantity are dropped. */
        public BigDecimal quantity;
        /** Vendor credit price per unit (ex-VAT); null = the source's net unit cost. */
        public BigDecimal unitCost;
        public String reasonCode;
        public String remarks;
        /** Serial-tracked products: exactly the serials going back (base quantity of them). */
        public List<String> serialNumbers = new ArrayList<>();
        /** Lot-tracked products, optional: batches to take first; the rest is picked FEFO. */
        public List<String> batchNumbers = new ArrayList<>();
    }
}
