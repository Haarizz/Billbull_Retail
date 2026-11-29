package com.billbull.backend.inventory.putaway;

import java.time.LocalDate;

import com.billbull.backend.common.BaseEntity;
import com.billbull.backend.inventory.warehouse.Bin;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;

/**
 * One stock identity moved from one bin to another. Its id is the {@code source_id} of the pair
 * of BIN_MOVE stock movements it posts. Flyway V159.
 */
@Entity
@Table(name = "bin_move_lines")
public class BinMoveLine extends BaseEntity {

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "bin_move_id", nullable = false)
    private BinMove move;

    @Column(name = "product_id", nullable = false)
    private Long productId;

    @Column(name = "product_code", length = 100)
    private String productCode;

    @Column(name = "product_name", length = 255)
    private String productName;

    @Column(name = "batch_number", length = 120)
    private String batchNumber;

    @Column(name = "serial_number", length = 120)
    private String serialNumber;

    @Column(name = "expiry_date")
    private LocalDate expiryDate;

    @Column(name = "quantity", nullable = false)
    private Integer quantity;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "from_bin_id", nullable = false)
    private Bin fromBin;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "to_bin_id", nullable = false)
    private Bin toBin;

    /** True when this line also made {@link #toBin} the product's home bin. */
    @Column(name = "home_bin_updated", nullable = false)
    private boolean homeBinUpdated;

    public BinMove getMove() { return move; }
    public void setMove(BinMove move) { this.move = move; }
    public Long getProductId() { return productId; }
    public void setProductId(Long productId) { this.productId = productId; }
    public String getProductCode() { return productCode; }
    public void setProductCode(String productCode) { this.productCode = productCode; }
    public String getProductName() { return productName; }
    public void setProductName(String productName) { this.productName = productName; }
    public String getBatchNumber() { return batchNumber; }
    public void setBatchNumber(String batchNumber) { this.batchNumber = batchNumber; }
    public String getSerialNumber() { return serialNumber; }
    public void setSerialNumber(String serialNumber) { this.serialNumber = serialNumber; }
    public LocalDate getExpiryDate() { return expiryDate; }
    public void setExpiryDate(LocalDate expiryDate) { this.expiryDate = expiryDate; }
    public Integer getQuantity() { return quantity; }
    public void setQuantity(Integer quantity) { this.quantity = quantity; }
    public Bin getFromBin() { return fromBin; }
    public void setFromBin(Bin fromBin) { this.fromBin = fromBin; }
    public Bin getToBin() { return toBin; }
    public void setToBin(Bin toBin) { this.toBin = toBin; }
    public boolean isHomeBinUpdated() { return homeBinUpdated; }
    public void setHomeBinUpdated(boolean homeBinUpdated) { this.homeBinUpdated = homeBinUpdated; }
}
