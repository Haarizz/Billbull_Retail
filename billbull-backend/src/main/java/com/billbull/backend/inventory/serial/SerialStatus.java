package com.billbull.backend.inventory.serial;

public enum SerialStatus {
    AVAILABLE,
    RESERVED,
    SOLD,
    RETURNED,
    DEFECTIVE,
    /** Sent back to the vendor on a Goods Return Voucher; no longer in stock. */
    RETURNED_TO_VENDOR
}
