package com.billbull.backend.purchase.returns;

import com.billbull.backend.settings.branch.Branch;
import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonManagedReference;
import jakarta.persistence.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

/**
 * Goods Return Voucher (GRV): goods sent back to a vendor against a posted GRN or a posted
 * stock-receiving purchase invoice.
 *
 * <p>Posting takes the goods out of stock (append-only {@code StockMovement} rows, source type
 * {@code PURCHASE_RETURN}) and posts one journal whose debit side depends on
 * {@link #settlementMode}: Accounts Payable when the goods were already invoiced (a debit note),
 * GRN Clearing when the GRN had not been invoiced yet.
 *
 * <p>{@link #debitNoteNumber} is the legacy unique column from the earlier debit-note skeleton;
 * it mirrors {@link #grvNumber} so the two can never disagree.
 */
@Entity
@Table(name = "purchase_returns", indexes = {
    @Index(name = "idx_purchase_return_branch", columnList = "branch_id"),
    @Index(name = "idx_purchase_return_date",   columnList = "return_date"),
    @Index(name = "idx_purchase_return_number", columnList = "debit_note_number")
})
@JsonIgnoreProperties({"hibernateLazyInitializer", "handler"})
public class PurchaseReturn {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    // ARCHFIX §1.6: LAZY (was EAGER). Read/serialize paths JOIN FETCH branch+items in-session.
    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "branch_id")
    private Branch branch;

    @Column(name = "grv_number", length = 60)
    private String grvNumber;

    @Column(unique = true)
    private String debitNoteNumber;

    private LocalDate returnDate;

    @Enumerated(EnumType.STRING)
    @Column(name = "source_type", length = 30)
    private GrvSourceType sourceType;

    @Column(name = "source_id")
    private Long sourceId;

    @Column(name = "source_number", length = 100)
    private String sourceNumber;

    @Column(name = "source_date")
    private LocalDate sourceDate;

    @Column(name = "vendor_id")
    private Long vendorId;
    private String vendorName;
    private String vendorCode;

    @Column(name = "warehouse_id")
    private Long warehouseId;

    @Column(name = "warehouse_name", length = 150)
    private String warehouseName;

    /** Purchase invoice the returned goods were billed on, when there was one at posting. */
    @Column(name = "linked_invoice_id")
    private Long linkedInvoiceId;
    private String linkedInvoiceNumber;

    @Enumerated(EnumType.STRING)
    @Column(name = "settlement_mode", length = 30)
    private GrvSettlementMode settlementMode;

    private BigDecimal subTotal;
    private BigDecimal taxTotal;
    private BigDecimal grandTotal;

    /** Carrying cost of the goods taken out of inventory (credited to Inventory). */
    @Column(name = "inventory_cost", precision = 19, scale = 4)
    private BigDecimal inventoryCost;

    /** Header reason, a {@link GrvReasonCode} name; lines may carry their own. */
    @Column(name = "reason_code", length = 40)
    private String reasonCode;

    /** Free-text reason (legacy column) — kept for the narrative the user types. */
    private String reason;

    @Column(length = 1000)
    private String notes;

    /** Vendor's RMA / return authorisation / credit note reference. */
    @Column(name = "vendor_reference", length = 100)
    private String vendorReference;

    @Column(name = "vehicle_no", length = 50)
    private String vehicleNo;

    @Column(name = "driver_name", length = 150)
    private String driverName;

    @Column(name = "journal_reference", length = 100)
    private String journalReference;

    @Enumerated(EnumType.STRING)
    private PurchaseReturnStatus status;

    /** Why it was cancelled or reversed. */
    @Column(name = "status_reason", length = 500)
    private String statusReason;

    @Column(name = "created_at")
    private LocalDateTime createdAt;
    @Column(name = "created_by", length = 150)
    private String createdBy;
    @Column(name = "updated_at")
    private LocalDateTime updatedAt;
    @Column(name = "posted_at")
    private LocalDateTime postedAt;
    @Column(name = "posted_by", length = 150)
    private String postedBy;
    @Column(name = "cancelled_at")
    private LocalDateTime cancelledAt;
    @Column(name = "cancelled_by", length = 150)
    private String cancelledBy;
    @Column(name = "reversed_at")
    private LocalDateTime reversedAt;
    @Column(name = "reversed_by", length = 150)
    private String reversedBy;

    // ARCHFIX §1.6: LAZY (was EAGER) + @BatchSize for efficient list loads. JOIN FETCH on read paths.
    @OneToMany(mappedBy = "purchaseReturn", cascade = CascadeType.ALL, orphanRemoval = true, fetch = FetchType.LAZY)
    @JsonManagedReference
    @OrderBy("lineNo ASC, id ASC")
    @org.hibernate.annotations.BatchSize(size = 50)
    private List<PurchaseReturnItem> items = new ArrayList<>();

    public void addItem(PurchaseReturnItem item) {
        item.setPurchaseReturn(this);
        items.add(item);
    }

    // Getters & Setters

    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }

    public Branch getBranch() { return branch; }
    public void setBranch(Branch branch) { this.branch = branch; }

    public String getGrvNumber() { return grvNumber; }
    public void setGrvNumber(String grvNumber) { this.grvNumber = grvNumber; }

    public String getDebitNoteNumber() { return debitNoteNumber; }
    public void setDebitNoteNumber(String debitNoteNumber) { this.debitNoteNumber = debitNoteNumber; }

    public LocalDate getReturnDate() { return returnDate; }
    public void setReturnDate(LocalDate returnDate) { this.returnDate = returnDate; }

    public GrvSourceType getSourceType() { return sourceType; }
    public void setSourceType(GrvSourceType sourceType) { this.sourceType = sourceType; }

    public Long getSourceId() { return sourceId; }
    public void setSourceId(Long sourceId) { this.sourceId = sourceId; }

    public String getSourceNumber() { return sourceNumber; }
    public void setSourceNumber(String sourceNumber) { this.sourceNumber = sourceNumber; }

    public LocalDate getSourceDate() { return sourceDate; }
    public void setSourceDate(LocalDate sourceDate) { this.sourceDate = sourceDate; }

    public Long getVendorId() { return vendorId; }
    public void setVendorId(Long vendorId) { this.vendorId = vendorId; }

    public String getVendorName() { return vendorName; }
    public void setVendorName(String vendorName) { this.vendorName = vendorName; }

    public String getVendorCode() { return vendorCode; }
    public void setVendorCode(String vendorCode) { this.vendorCode = vendorCode; }

    public Long getWarehouseId() { return warehouseId; }
    public void setWarehouseId(Long warehouseId) { this.warehouseId = warehouseId; }

    public String getWarehouseName() { return warehouseName; }
    public void setWarehouseName(String warehouseName) { this.warehouseName = warehouseName; }

    public Long getLinkedInvoiceId() { return linkedInvoiceId; }
    public void setLinkedInvoiceId(Long linkedInvoiceId) { this.linkedInvoiceId = linkedInvoiceId; }

    public String getLinkedInvoiceNumber() { return linkedInvoiceNumber; }
    public void setLinkedInvoiceNumber(String linkedInvoiceNumber) { this.linkedInvoiceNumber = linkedInvoiceNumber; }

    public GrvSettlementMode getSettlementMode() { return settlementMode; }
    public void setSettlementMode(GrvSettlementMode settlementMode) { this.settlementMode = settlementMode; }

    public BigDecimal getSubTotal() { return subTotal; }
    public void setSubTotal(BigDecimal subTotal) { this.subTotal = subTotal; }

    public BigDecimal getTaxTotal() { return taxTotal; }
    public void setTaxTotal(BigDecimal taxTotal) { this.taxTotal = taxTotal; }

    public BigDecimal getGrandTotal() { return grandTotal; }
    public void setGrandTotal(BigDecimal grandTotal) { this.grandTotal = grandTotal; }

    public BigDecimal getInventoryCost() { return inventoryCost; }
    public void setInventoryCost(BigDecimal inventoryCost) { this.inventoryCost = inventoryCost; }

    public String getReasonCode() { return reasonCode; }
    public void setReasonCode(String reasonCode) { this.reasonCode = reasonCode; }

    public String getReason() { return reason; }
    public void setReason(String reason) { this.reason = reason; }

    public String getNotes() { return notes; }
    public void setNotes(String notes) { this.notes = notes; }

    public String getVendorReference() { return vendorReference; }
    public void setVendorReference(String vendorReference) { this.vendorReference = vendorReference; }

    public String getVehicleNo() { return vehicleNo; }
    public void setVehicleNo(String vehicleNo) { this.vehicleNo = vehicleNo; }

    public String getDriverName() { return driverName; }
    public void setDriverName(String driverName) { this.driverName = driverName; }

    public String getJournalReference() { return journalReference; }
    public void setJournalReference(String journalReference) { this.journalReference = journalReference; }

    public PurchaseReturnStatus getStatus() { return status; }
    public void setStatus(PurchaseReturnStatus status) { this.status = status; }

    public String getStatusReason() { return statusReason; }
    public void setStatusReason(String statusReason) { this.statusReason = statusReason; }

    public LocalDateTime getCreatedAt() { return createdAt; }
    public void setCreatedAt(LocalDateTime createdAt) { this.createdAt = createdAt; }

    public String getCreatedBy() { return createdBy; }
    public void setCreatedBy(String createdBy) { this.createdBy = createdBy; }

    public LocalDateTime getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(LocalDateTime updatedAt) { this.updatedAt = updatedAt; }

    public LocalDateTime getPostedAt() { return postedAt; }
    public void setPostedAt(LocalDateTime postedAt) { this.postedAt = postedAt; }

    public String getPostedBy() { return postedBy; }
    public void setPostedBy(String postedBy) { this.postedBy = postedBy; }

    public LocalDateTime getCancelledAt() { return cancelledAt; }
    public void setCancelledAt(LocalDateTime cancelledAt) { this.cancelledAt = cancelledAt; }

    public String getCancelledBy() { return cancelledBy; }
    public void setCancelledBy(String cancelledBy) { this.cancelledBy = cancelledBy; }

    public LocalDateTime getReversedAt() { return reversedAt; }
    public void setReversedAt(LocalDateTime reversedAt) { this.reversedAt = reversedAt; }

    public String getReversedBy() { return reversedBy; }
    public void setReversedBy(String reversedBy) { this.reversedBy = reversedBy; }

    public List<PurchaseReturnItem> getItems() { return items; }
    public void setItems(List<PurchaseReturnItem> items) { this.items = items; }
}
