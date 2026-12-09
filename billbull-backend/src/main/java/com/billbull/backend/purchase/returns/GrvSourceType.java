package com.billbull.backend.purchase.returns;

/** The document whose received goods a GRV sends back. */
public enum GrvSourceType {
    /** A posted Goods Receipt Note; source_id = grns.id, source lines = grn_items. */
    GRN,
    /**
     * A posted purchase invoice that itself received the stock (DIRECT or AGAINST_LPO — never
     * AGAINST_GRN, whose stock came in on the GRN); source lines = purchase_invoice_items.
     */
    PURCHASE_INVOICE
}
