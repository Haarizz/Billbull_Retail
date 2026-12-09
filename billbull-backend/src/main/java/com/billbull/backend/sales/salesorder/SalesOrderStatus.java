package com.billbull.backend.sales.salesorder;

public enum SalesOrderStatus {
    DRAFT,
    CONFIRMED,
    PARTIALLY_PAID,
    FULLY_PAID,
    PARTIALLY_DELIVERED,
    INVOICED,
    DELIVERED,
    DISPATCHED,
    /** Abandoned before any delivery or invoice; holds no stock. Set only by SalesOrderService.cancel. */
    CANCELLED
}
