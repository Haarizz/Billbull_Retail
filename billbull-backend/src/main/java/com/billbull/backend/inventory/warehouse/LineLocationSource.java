package com.billbull.backend.inventory.warehouse;

/** Why a received line was placed in the bin it was placed in. */
public enum LineLocationSource {
    /** The user picked this bin on the line. */
    MANUAL,
    /** The product's home bin (Product → Inventory &amp; Tracking) in this warehouse. */
    HOME_BIN,
    /** The bin on the document header. */
    HEADER,
    /** The warehouse's system RECEIVING bin, waiting for putaway. */
    RECEIVING,
    /** The warehouse does not use bins. */
    NONE;

    public static LineLocationSource parseOrNull(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        try {
            return LineLocationSource.valueOf(value.trim().toUpperCase());
        } catch (IllegalArgumentException ex) {
            return null;
        }
    }
}
