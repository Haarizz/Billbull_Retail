package com.billbull.backend.purchase.returns;

/** Why goods go back to the vendor. Stored by name on the GRV header and on each line. */
public enum GrvReasonCode {
    DAMAGED("Damaged / Broken"),
    DEFECTIVE("Defective / Not Working"),
    EXPIRED("Expired / Near Expiry"),
    WRONG_ITEM("Wrong Item Supplied"),
    EXCESS_QTY("Excess Quantity"),
    QUALITY_ISSUE("Quality Issue / QC Failed"),
    PRICE_DISPUTE("Price Dispute"),
    RECALL("Vendor Recall"),
    OTHER("Other");

    private final String label;

    GrvReasonCode(String label) {
        this.label = label;
    }

    public String getLabel() {
        return label;
    }

    /** Resolves a stored or submitted value; null for blank, IllegalArgumentException for unknown. */
    public static GrvReasonCode parse(String value) {
        if (value == null || value.isBlank()) return null;
        for (GrvReasonCode r : values()) {
            if (r.name().equalsIgnoreCase(value.trim())) return r;
        }
        throw new IllegalArgumentException("Unknown return reason: " + value);
    }
}
