package com.billbull.backend.inventory.warehouse;

/**
 * How a warehouse decides the bin that received stock lands in.
 *
 * <p>Set tenant-wide in Inventory Settings ({@code inventory_settings.default_location_control})
 * and overridable per warehouse ({@code warehouses.location_control}, null = inherit).
 */
public enum LocationControlMode {

    /** No bins: stock is held at warehouse level (bin_id null, "unlocated"). */
    WAREHOUSE_ONLY,

    /**
     * Each line goes to the bin picked on that line, else the product's home bin in this
     * warehouse, else the document's default bin, else the warehouse's system RECEIVING bin.
     * The purchase document only has to name the warehouse.
     */
    BIN_MANAGED,

    /**
     * The behaviour before location control existed: the document header must name a bin and
     * every line goes there unless the line picks its own bin. Product home bins are not used.
     */
    BIN_DIRECT;

    /** Tenant default when nothing is configured; keeps existing tenants on today's behaviour. */
    public static final LocationControlMode SYSTEM_DEFAULT = BIN_DIRECT;

    /** Parses a stored or requested value; null/blank/"INHERIT" give null. Unknown values throw. */
    public static LocationControlMode parseOrNull(String value) {
        if (value == null || value.isBlank() || "INHERIT".equalsIgnoreCase(value.trim())) {
            return null;
        }
        try {
            return LocationControlMode.valueOf(value.trim().toUpperCase());
        } catch (IllegalArgumentException ex) {
            throw new IllegalArgumentException("Unknown location control mode: " + value);
        }
    }
}
