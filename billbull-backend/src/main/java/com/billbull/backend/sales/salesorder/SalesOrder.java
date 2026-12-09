package com.billbull.backend.sales.salesorder;

import com.billbull.backend.settings.branch.Branch;
import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonManagedReference;
import jakarta.persistence.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

@Entity
@Table(name = "sales_orders", indexes = {
    @Index(name = "idx_sales_order_branch", columnList = "branch_id"),
    // Speeds the date-bounded sales-report loader.
    @Index(name = "idx_sales_order_date", columnList = "order_date")
})
@JsonIgnoreProperties({ "hibernateLazyInitializer", "handler" })
@jakarta.persistence.EntityListeners(com.billbull.backend.common.ownership.OwnershipAuditListener.class)
@org.hibernate.annotations.Filter(name = "ownerFilter", condition = "created_by_user_id = :ownerId")
public class SalesOrder  implements com.billbull.backend.common.ownership.OwnedEntity {

    /**
     * The price level the document priced at (V129). Sent by the client only to choose a level
     * explicitly; on save the server resolves and overwrites all three
     * (sales.pricing.PricingResolutionService#applyToLines).
     */
    @jakarta.persistence.Column(name = "price_level_id")
    private Long priceLevelId;
    @jakarta.persistence.Column(name = "price_level_name", length = 100)
    private String priceLevelName;
    /** TRANSACTION, CUSTOMER or DEFAULT — see sales.pricing.PriceLevelSource. */
    @jakarta.persistence.Column(name = "price_level_source", length = 20)
    private String priceLevelSource;

    public Long getPriceLevelId() { return priceLevelId; }
    public void setPriceLevelId(Long priceLevelId) { this.priceLevelId = priceLevelId; }
    public String getPriceLevelName() { return priceLevelName; }
    public void setPriceLevelName(String priceLevelName) { this.priceLevelName = priceLevelName; }
    public String getPriceLevelSource() { return priceLevelSource; }
    public void setPriceLevelSource(String priceLevelSource) { this.priceLevelSource = priceLevelSource; }


    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    /** Stable owner id for ownership filtering; stamped on persist by OwnershipAuditListener. Nullable forever. */
    @jakarta.persistence.Column(name = "created_by_user_id", updatable = false)
    private Long createdByUserId;

    @ManyToOne(fetch = FetchType.EAGER)
    @JoinColumn(name = "branch_id")
    private Branch branch;

    @Column(unique = true)
    private String soNumber;

    private LocalDate orderDate;

    private String customerCode;
    private String customerName;

    private String linkedQuotation;
    /**
     * Revision number of the source quotation at the moment of conversion.
     * Lets us reconstruct exactly what the customer agreed to, even after the
     * quotation is subsequently revised. Null when not converted from a quotation.
     */
    private Integer linkedQuotationRevision;
    private String linkedProforma;

    @Column(precision = 15, scale = 2)
    private BigDecimal subTotal;
    @Column(precision = 15, scale = 2)
    private BigDecimal taxTotal;
    @Column(precision = 15, scale = 2)
    private BigDecimal orderTotal;

    @Column(precision = 15, scale = 2)
    private BigDecimal advanceAmount;
    @Column(precision = 15, scale = 2)
    private BigDecimal balanceDue;
    /** Bill-level discount PERCENTAGE rate (not money). */
    private Double billDiscount;

    @Column(name = "bill_discount_amount", precision = 15, scale = 2)
    private BigDecimal billDiscountAmount;

    @Column(name = "bill_discount_type", length = 20)
    private String billDiscountType;

    /**
     * Request-only: the fixed footer amount the user typed when {@code billDiscountType} is
     * "amount". Not persisted — the server allocates it and stores the result (capped at the
     * eligible base) in {@code billDiscountAmount}.
     */
    @Transient
    private BigDecimal billDiscountFixed;

    private String paymentMethod;
    private String paymentReference;
    private String deliveryType;
    private LocalDate expectedDeliveryDate;

    /** Flat, untaxed charge for delivering the order — the same meaning as
     *  {@code SalesInvoice#deliveryCharge}, which it becomes when the order is invoiced (back office)
     *  or sent out from the POS. Included in {@link #orderTotal}. */
    @Column(name = "delivery_charge", precision = 15, scale = 2)
    private BigDecimal deliveryCharge;

    /**
     * Salesperson the order is attributed to — same meaning and shape as the
     * {@code SalesInvoice#salespersonEmployeeId/Code/Name} trio, which it becomes when the order is
     * invoiced (back office) or taken up at the POS. The client names a candidate by id (or code);
     * {@code SalesOrderService} re-reads the identity from the employee row. Null = unassigned.
     */
    @Column(name = "salesperson_employee_id")
    private Long salespersonEmployeeId;

    @Column(name = "salesperson_employee_code", length = 100)
    private String salespersonEmployeeCode;

    @Column(name = "salesperson_name", length = 200)
    private String salespersonName;

    @Column(length = 500)
    private String shippingAddress;

    @Column(length = 500)
    private String deliveryInstructions;

    @Column(length = 1000)
    private String customerNotes;

    @Column(length = 1000)
    private String internalNotes;

    /**
     * Terms & Conditions printed on this order (V132). Pre-filled from the default print template
     * of its category and editable per document. Null (orders saved before V132) prints the
     * template's own terms; an empty string prints none.
     */
    @Column(name = "terms_conditions", columnDefinition = "TEXT")
    private String termsConditions;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "warehouse_id")
    @com.fasterxml.jackson.annotation.JsonIgnore
    private com.billbull.backend.inventory.warehouse.Warehouse warehouse;

    @Enumerated(EnumType.STRING)
    private SalesOrderStatus status;

    // ----- Workflow stamps (V173) ----------------------------------------------------
    // Written only by SalesOrderService (confirm / cancel); save() carries the stored values
    // forward with copyWorkflowStampsFrom, so a request body can neither wipe nor forge them.

    @Column(name = "confirmed_by", length = 150)
    private String confirmedBy;
    @Column(name = "confirmed_at")
    private java.time.LocalDateTime confirmedAt;
    @Column(name = "cancelled_by", length = 150)
    private String cancelledBy;
    @Column(name = "cancelled_at")
    private java.time.LocalDateTime cancelledAt;
    @Column(name = "cancellation_reason", length = 1000)
    private String cancellationReason;

    public String getConfirmedBy() { return confirmedBy; }
    public void setConfirmedBy(String v) { this.confirmedBy = v; }
    public java.time.LocalDateTime getConfirmedAt() { return confirmedAt; }
    public void setConfirmedAt(java.time.LocalDateTime v) { this.confirmedAt = v; }
    public String getCancelledBy() { return cancelledBy; }
    public void setCancelledBy(String v) { this.cancelledBy = v; }
    public java.time.LocalDateTime getCancelledAt() { return cancelledAt; }
    public void setCancelledAt(java.time.LocalDateTime v) { this.cancelledAt = v; }
    public String getCancellationReason() { return cancellationReason; }
    public void setCancellationReason(String v) { this.cancellationReason = v; }

    /** Replaces every server-owned workflow field with {@code source}'s (null clears them all). */
    public void copyWorkflowStampsFrom(SalesOrder source) {
        boolean has = source != null;
        this.confirmedBy = has ? source.confirmedBy : null;
        this.confirmedAt = has ? source.confirmedAt : null;
        this.cancelledBy = has ? source.cancelledBy : null;
        this.cancelledAt = has ? source.cancelledAt : null;
        this.cancellationReason = has ? source.cancellationReason : null;
    }

    /**
     * Whether line prices on this order are entered VAT-exclusive (tax added
     * on top) or VAT-inclusive (tax extracted out of the line). Default
     * EXCLUSIVE preserves legacy behaviour.
     */
    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 12, columnDefinition = "varchar(12) default 'EXCLUSIVE'")
    private com.billbull.backend.sales.common.VatMode vatMode
            = com.billbull.backend.sales.common.VatMode.EXCLUSIVE;

    // ✅ KEEP LAZY (IMPORTANT)
    @OneToMany(mappedBy = "salesOrder", cascade = CascadeType.ALL, orphanRemoval = true)
    @JsonManagedReference
    private List<SalesOrderItem> items;

    /* ===== GETTERS & SETTERS ===== */

    public Long getId() {
        return id;
    }

    public void setId(Long id) {
        this.id = id;
    }

    public Branch getBranch() { return branch; }
    public void setBranch(Branch branch) { this.branch = branch; }

    public String getSoNumber() {
        return soNumber;
    }

    public void setSoNumber(String soNumber) {
        this.soNumber = soNumber;
    }

    public LocalDate getOrderDate() {
        return orderDate;
    }

    public void setOrderDate(LocalDate orderDate) {
        this.orderDate = orderDate;
    }

    public String getCustomerCode() {
        return customerCode;
    }

    public void setCustomerCode(String customerCode) {
        this.customerCode = customerCode;
    }

    public String getCustomerName() {
        return customerName;
    }

    public void setCustomerName(String customerName) {
        this.customerName = customerName;
    }

    public String getLinkedQuotation() {
        return linkedQuotation;
    }

    public void setLinkedQuotation(String linkedQuotation) {
        this.linkedQuotation = linkedQuotation;
    }

    public Integer getLinkedQuotationRevision() {
        return linkedQuotationRevision;
    }

    public void setLinkedQuotationRevision(Integer linkedQuotationRevision) {
        this.linkedQuotationRevision = linkedQuotationRevision;
    }

    public String getLinkedProforma() {
        return linkedProforma;
    }

    public void setLinkedProforma(String linkedProforma) {
        this.linkedProforma = linkedProforma;
    }

    public BigDecimal getSubTotal() {
        return subTotal;
    }

    public void setSubTotal(BigDecimal subTotal) {
        this.subTotal = subTotal;
    }

    public BigDecimal getTaxTotal() {
        return taxTotal;
    }

    public void setTaxTotal(BigDecimal taxTotal) {
        this.taxTotal = taxTotal;
    }

    public BigDecimal getOrderTotal() {
        return orderTotal;
    }

    public void setOrderTotal(BigDecimal orderTotal) {
        this.orderTotal = orderTotal;
    }

    public BigDecimal getAdvanceAmount() {
        return advanceAmount;
    }

    public void setAdvanceAmount(BigDecimal advanceAmount) {
        this.advanceAmount = advanceAmount;
    }

    public BigDecimal getBalanceDue() {
        return balanceDue;
    }

    public void setBalanceDue(BigDecimal balanceDue) {
        this.balanceDue = balanceDue;
    }

    public Double getBillDiscount() {
        return billDiscount;
    }

    public void setBillDiscount(Double billDiscount) {
        this.billDiscount = billDiscount;
    }

    public BigDecimal getBillDiscountAmount() {
        return billDiscountAmount;
    }

    public void setBillDiscountAmount(BigDecimal billDiscountAmount) {
        this.billDiscountAmount = billDiscountAmount;
    }

    public String getBillDiscountType() {
        return billDiscountType;
    }

    public void setBillDiscountType(String billDiscountType) {
        this.billDiscountType = billDiscountType;
    }

    public BigDecimal getBillDiscountFixed() {
        return billDiscountFixed;
    }

    public void setBillDiscountFixed(BigDecimal billDiscountFixed) {
        this.billDiscountFixed = billDiscountFixed;
    }

    public String getPaymentMethod() {
        return paymentMethod;
    }

    public void setPaymentMethod(String paymentMethod) {
        this.paymentMethod = paymentMethod;
    }

    public String getPaymentReference() {
        return paymentReference;
    }

    public void setPaymentReference(String paymentReference) {
        this.paymentReference = paymentReference;
    }

    public BigDecimal getDeliveryCharge() {
        return deliveryCharge;
    }

    public void setDeliveryCharge(BigDecimal deliveryCharge) {
        this.deliveryCharge = deliveryCharge;
    }

    public Long getSalespersonEmployeeId() { return salespersonEmployeeId; }
    public void setSalespersonEmployeeId(Long salespersonEmployeeId) { this.salespersonEmployeeId = salespersonEmployeeId; }

    public String getSalespersonEmployeeCode() { return salespersonEmployeeCode; }
    public void setSalespersonEmployeeCode(String salespersonEmployeeCode) { this.salespersonEmployeeCode = salespersonEmployeeCode; }

    public String getSalespersonName() { return salespersonName; }
    public void setSalespersonName(String salespersonName) { this.salespersonName = salespersonName; }

    public String getDeliveryType() {
        return deliveryType;
    }

    public void setDeliveryType(String deliveryType) {
        this.deliveryType = deliveryType;
    }

    public LocalDate getExpectedDeliveryDate() {
        return expectedDeliveryDate;
    }

    public void setExpectedDeliveryDate(LocalDate expectedDeliveryDate) {
        this.expectedDeliveryDate = expectedDeliveryDate;
    }

    public String getShippingAddress() {
        return shippingAddress;
    }

    public void setShippingAddress(String shippingAddress) {
        this.shippingAddress = shippingAddress;
    }

    public String getDeliveryInstructions() {
        return deliveryInstructions;
    }

    public void setDeliveryInstructions(String deliveryInstructions) {
        this.deliveryInstructions = deliveryInstructions;
    }

    public String getCustomerNotes() {
        return customerNotes;
    }

    public void setCustomerNotes(String customerNotes) {
        this.customerNotes = customerNotes;
    }

    public String getInternalNotes() {
        return internalNotes;
    }

    public void setInternalNotes(String internalNotes) {
        this.internalNotes = internalNotes;
    }

    public String getTermsConditions() { return termsConditions; }
    public void setTermsConditions(String termsConditions) { this.termsConditions = termsConditions; }

    @com.fasterxml.jackson.annotation.JsonIgnore
    public com.billbull.backend.inventory.warehouse.Warehouse getWarehouse() {
        return warehouse;
    }

    public void setWarehouse(com.billbull.backend.inventory.warehouse.Warehouse warehouse) {
        this.warehouse = warehouse;
    }

    @Transient
    public Long getWarehouseId() {
        return warehouse != null ? warehouse.getId() : null;
    }

    @Transient
    public String getWarehouseName() {
        return warehouse != null ? warehouse.getName() : null;
    }

    public com.billbull.backend.sales.common.VatMode getVatMode() {
        return vatMode;
    }

    public void setVatMode(com.billbull.backend.sales.common.VatMode vatMode) {
        this.vatMode = vatMode;
    }

    public SalesOrderStatus getStatus() {
        return status;
    }

    public void setStatus(SalesOrderStatus status) {
        this.status = status;
    }

    public List<SalesOrderItem> getItems() {
        return items;
    }

    public void setItems(List<SalesOrderItem> items) {
        this.items = items;
    }

    @Override
    public Long getCreatedByUserId() {
        return createdByUserId;
    }

    @Override
    public void setCreatedByUserId(Long createdByUserId) {
        this.createdByUserId = createdByUserId;
    }
}
