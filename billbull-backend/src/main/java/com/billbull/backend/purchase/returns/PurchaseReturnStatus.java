package com.billbull.backend.purchase.returns;

/**
 * GRV lifecycle: DRAFT → POSTED (stock out + journal) → REVERSED (stock back + reversing
 * journal); DRAFT → CANCELLED. Only POSTED vouchers affect stock, the ledger and the vendor.
 */
public enum PurchaseReturnStatus {
    DRAFT,
    POSTED,
    CANCELLED,
    REVERSED,
    /** Legacy value from the debit-note skeleton (never written by the GRV flow); read as posted. */
    @Deprecated
    APPROVED;

    public boolean isPosted() {
        return this == POSTED || this == APPROVED;
    }
}
