package com.billbull.backend.inventory.warehouse;

import com.billbull.backend.common.BaseEntity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;
import jakarta.persistence.UniqueConstraint;

/**
 * A product's home bin in one warehouse: where received stock of that product goes by default
 * (see ReceivingLocationService). One row per (product, warehouse). Flyway V160.
 */
@Entity
@Table(name = "product_home_bins",
        uniqueConstraints = @UniqueConstraint(
                name = "ux_product_home_bins_product_warehouse",
                columnNames = { "product_id", "warehouse_id" }))
public class ProductHomeBin extends BaseEntity {

    @Column(name = "product_id", nullable = false)
    private Long productId;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "warehouse_id", nullable = false)
    private Warehouse warehouse;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "bin_id", nullable = false)
    private Bin bin;

    public Long getProductId() { return productId; }
    public void setProductId(Long productId) { this.productId = productId; }
    public Warehouse getWarehouse() { return warehouse; }
    public void setWarehouse(Warehouse warehouse) { this.warehouse = warehouse; }
    public Bin getBin() { return bin; }
    public void setBin(Bin bin) { this.bin = bin; }
}
