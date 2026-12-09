package com.billbull.backend.purchase.returns;

/**
 * How a posted GRV settles with the vendor, fixed at posting from whether the goods had been
 * invoiced yet.
 */
public enum GrvSettlementMode {
    /**
     * Goods already invoiced: the GRV is a debit note. Dr Accounts Payable, Cr Inventory,
     * Cr VAT Input. Reduces the vendor's payable balance and appears on the vendor statement.
     */
    DEBIT_NOTE,
    /**
     * GRN not invoiced yet: the receipt accrual is reduced instead. Dr GRN Clearing, Cr Inventory,
     * Cr VAT Input. The invoice later raised against the GRN leaves the returned goods out.
     */
    GRN_CLEARING
}
