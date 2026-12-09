package com.billbull.backend.purchase.returns;

import jakarta.persistence.*;
import java.time.LocalDate;

/**
 * The exact stock identity (warehouse / bin / batch / serial) a GRV line took out, in base
 * units. Written when the GRV posts, read back when it is reversed so the same identities are
 * restored. For serial-tracked products there is one row per serial with quantity 1.
 */
@Entity
@Table(name = "purchase_return_allocations", indexes = {
    @Index(name = "idx_purchase_return_alloc_item", columnList = "purchase_return_item_id")
})
public class PurchaseReturnAllocation {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "purchase_return_item_id", nullable = false)
    private PurchaseReturnItem item;

    @Column(name = "warehouse_id")
    private Long warehouseId;
    @Column(name = "zone_id")
    private Long zoneId;
    @Column(name = "locator_id")
    private Long locatorId;
    @Column(name = "bin_id")
    private Long binId;

    @Column(name = "batch_number", length = 150)
    private String batchNumber;

    @Column(name = "expiry_date")
    private LocalDate expiryDate;

    @Column(name = "serial_number", length = 150)
    private String serialNumber;

    @Column(nullable = false)
    private Integer quantity;

    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }

    public PurchaseReturnItem getItem() { return item; }
    public void setItem(PurchaseReturnItem item) { this.item = item; }

    public Long getWarehouseId() { return warehouseId; }
    public void setWarehouseId(Long warehouseId) { this.warehouseId = warehouseId; }

    public Long getZoneId() { return zoneId; }
    public void setZoneId(Long zoneId) { this.zoneId = zoneId; }

    public Long getLocatorId() { return locatorId; }
    public void setLocatorId(Long locatorId) { this.locatorId = locatorId; }

    public Long getBinId() { return binId; }
    public void setBinId(Long binId) { this.binId = binId; }

    public String getBatchNumber() { return batchNumber; }
    public void setBatchNumber(String batchNumber) { this.batchNumber = batchNumber; }

    public LocalDate getExpiryDate() { return expiryDate; }
    public void setExpiryDate(LocalDate expiryDate) { this.expiryDate = expiryDate; }

    public String getSerialNumber() { return serialNumber; }
    public void setSerialNumber(String serialNumber) { this.serialNumber = serialNumber; }

    public Integer getQuantity() { return quantity; }
    public void setQuantity(Integer quantity) { this.quantity = quantity; }
}
