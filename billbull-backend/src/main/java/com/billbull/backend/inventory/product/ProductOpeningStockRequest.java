package com.billbull.backend.inventory.product;

import java.math.BigDecimal;

/**
 * Optional opening quantity sent with a product create (the Products page Quick Create).
 * Posted by {@link ProductOpeningStockService} as one OPENING_STOCK stock movement in the
 * same transaction as the product, so the product and its stock are saved together or not at all.
 * Zone and locator are not accepted from the client: they are read from the bin.
 */
public class ProductOpeningStockRequest {

    private Long warehouseId;
    private Long binId;
    private BigDecimal quantity;

    /** True when there is something to post; a blank or zero quantity means "no opening stock". */
    public boolean hasQuantity() {
        return quantity != null && quantity.signum() != 0;
    }

    public Long getWarehouseId() { return warehouseId; }
    public void setWarehouseId(Long warehouseId) { this.warehouseId = warehouseId; }

    public Long getBinId() { return binId; }
    public void setBinId(Long binId) { this.binId = binId; }

    public BigDecimal getQuantity() { return quantity; }
    public void setQuantity(BigDecimal quantity) { this.quantity = quantity; }
}
