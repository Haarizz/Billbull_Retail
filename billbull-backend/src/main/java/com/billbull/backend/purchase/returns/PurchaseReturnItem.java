package com.billbull.backend.purchase.returns;

import com.fasterxml.jackson.annotation.JsonBackReference;
import jakarta.persistence.*;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;

/**
 * One GRV line: a quantity of one source-document line going back to the vendor.
 *
 * <p>{@link #quantity} is in the source line's unit ({@link #uom}); {@link #baseQuantity} is
 * the same quantity in the product's base unit, which is what stock moves in.
 * {@link #unitCost} is the price the vendor credits per {@link #uom} (defaults to the source
 * net cost); {@link #costPerBaseUnit} is what the goods are carried at in inventory, so the
 * inventory credit is exact even when the vendor credits a different price.
 */
@Entity
@Table(name = "purchase_return_items")
public class PurchaseReturnItem {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "purchase_return_id", nullable = false)
    @JsonBackReference
    private PurchaseReturn purchaseReturn;

    @Column(name = "line_no")
    private Integer lineNo;

    @Column(name = "product_id")
    private Long productId;

    /** grn_items.id or purchase_invoice_items.id, per the header's source type. */
    @Column(name = "source_line_id")
    private Long sourceLineId;

    private String itemCode;
    private String itemName;

    @Column(length = 50)
    private String uom;

    private BigDecimal quantity;

    @Column(name = "base_quantity")
    private Integer baseQuantity;

    private BigDecimal unitCost;
    private BigDecimal taxRate;
    private BigDecimal taxAmount;
    /** Ex-VAT line value (quantity × unitCost). */
    private BigDecimal lineTotal;

    @Column(name = "cost_per_base_unit", precision = 19, scale = 6)
    private BigDecimal costPerBaseUnit;

    @Column(name = "inventory_cost", precision = 19, scale = 4)
    private BigDecimal inventoryCost;

    @Column(name = "reason_code", length = 40)
    private String reasonCode;

    @Column(length = 500)
    private String remarks;

    @OneToMany(mappedBy = "item", cascade = CascadeType.ALL, orphanRemoval = true, fetch = FetchType.LAZY)
    @org.hibernate.annotations.BatchSize(size = 50)
    private List<PurchaseReturnAllocation> allocations = new ArrayList<>();

    public void addAllocation(PurchaseReturnAllocation allocation) {
        allocation.setItem(this);
        allocations.add(allocation);
    }

    // Getters & Setters

    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }

    public PurchaseReturn getPurchaseReturn() { return purchaseReturn; }
    public void setPurchaseReturn(PurchaseReturn purchaseReturn) { this.purchaseReturn = purchaseReturn; }

    public Integer getLineNo() { return lineNo; }
    public void setLineNo(Integer lineNo) { this.lineNo = lineNo; }

    public Long getProductId() { return productId; }
    public void setProductId(Long productId) { this.productId = productId; }

    public Long getSourceLineId() { return sourceLineId; }
    public void setSourceLineId(Long sourceLineId) { this.sourceLineId = sourceLineId; }

    public String getItemCode() { return itemCode; }
    public void setItemCode(String itemCode) { this.itemCode = itemCode; }

    public String getItemName() { return itemName; }
    public void setItemName(String itemName) { this.itemName = itemName; }

    public String getUom() { return uom; }
    public void setUom(String uom) { this.uom = uom; }

    public BigDecimal getQuantity() { return quantity; }
    public void setQuantity(BigDecimal quantity) { this.quantity = quantity; }

    public Integer getBaseQuantity() { return baseQuantity; }
    public void setBaseQuantity(Integer baseQuantity) { this.baseQuantity = baseQuantity; }

    public BigDecimal getUnitCost() { return unitCost; }
    public void setUnitCost(BigDecimal unitCost) { this.unitCost = unitCost; }

    public BigDecimal getTaxRate() { return taxRate; }
    public void setTaxRate(BigDecimal taxRate) { this.taxRate = taxRate; }

    public BigDecimal getTaxAmount() { return taxAmount; }
    public void setTaxAmount(BigDecimal taxAmount) { this.taxAmount = taxAmount; }

    public BigDecimal getLineTotal() { return lineTotal; }
    public void setLineTotal(BigDecimal lineTotal) { this.lineTotal = lineTotal; }

    public BigDecimal getCostPerBaseUnit() { return costPerBaseUnit; }
    public void setCostPerBaseUnit(BigDecimal costPerBaseUnit) { this.costPerBaseUnit = costPerBaseUnit; }

    public BigDecimal getInventoryCost() { return inventoryCost; }
    public void setInventoryCost(BigDecimal inventoryCost) { this.inventoryCost = inventoryCost; }

    public String getReasonCode() { return reasonCode; }
    public void setReasonCode(String reasonCode) { this.reasonCode = reasonCode; }

    public String getRemarks() { return remarks; }
    public void setRemarks(String remarks) { this.remarks = remarks; }

    public List<PurchaseReturnAllocation> getAllocations() { return allocations; }
    public void setAllocations(List<PurchaseReturnAllocation> allocations) { this.allocations = allocations; }
}
