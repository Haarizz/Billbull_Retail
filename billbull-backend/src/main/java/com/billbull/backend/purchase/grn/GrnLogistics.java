package com.billbull.backend.purchase.grn;

/**
 * Free-text receiving/logistics references captured on a GRN (V168): the vendor's own
 * paperwork numbers and how the goods arrived. Informational only — nothing posts from them.
 * Sent and returned as one nested object so the GRN request/response records stay readable.
 */
public record GrnLogistics(
        String vendorDeliveryNote,
        String vendorInvoiceNo,
        String shipmentNo,
        String packingListNo,
        String deliveryMode,
        String vehicleNo,
        String driverName,
        String gateEntryNo,
        String dockNo,
        String notes) {

    static GrnLogistics of(GrnEntity g) {
        return new GrnLogistics(
                g.getVendorDeliveryNote(),
                g.getVendorInvoiceNo(),
                g.getShipmentNo(),
                g.getPackingListNo(),
                g.getDeliveryMode(),
                g.getVehicleNo(),
                g.getDriverName(),
                g.getGateEntryNo(),
                g.getDockNo(),
                g.getReceivingNotes());
    }

    void applyTo(GrnEntity g) {
        g.setVendorDeliveryNote(clean(vendorDeliveryNote, 100));
        g.setVendorInvoiceNo(clean(vendorInvoiceNo, 100));
        g.setShipmentNo(clean(shipmentNo, 100));
        g.setPackingListNo(clean(packingListNo, 100));
        g.setDeliveryMode(clean(deliveryMode, 100));
        g.setVehicleNo(clean(vehicleNo, 50));
        g.setDriverName(clean(driverName, 150));
        g.setGateEntryNo(clean(gateEntryNo, 100));
        g.setDockNo(clean(dockNo, 50));
        g.setReceivingNotes(clean(notes, 1000));
    }

    /** Trims, stores blanks as NULL, and caps the length to the column size. */
    private static String clean(String value, int max) {
        if (value == null) return null;
        String t = value.trim();
        if (t.isEmpty()) return null;
        return t.length() > max ? t.substring(0, max) : t;
    }
}
