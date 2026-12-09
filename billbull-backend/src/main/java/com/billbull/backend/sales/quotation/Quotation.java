package com.billbull.backend.sales.quotation;

import com.billbull.backend.settings.branch.Branch;
import com.fasterxml.jackson.annotation.JsonManagedReference;
import jakarta.persistence.*;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;

@Entity
@Table(name = "sales_quotations", indexes = {
    @Index(name = "idx_quotation_branch", columnList = "branch_id")
})
@jakarta.persistence.EntityListeners(com.billbull.backend.common.ownership.OwnershipAuditListener.class)
@org.hibernate.annotations.Filter(name = "ownerFilter", condition = "created_by_user_id = :ownerId")
public class Quotation  implements com.billbull.backend.common.ownership.OwnedEntity {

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

    @Column(unique = true, nullable = false)
    private String qtnNo;

    private String customer;
    private String customerCode;
    private String customerMobile;
    private String customerEmail;
    private LocalDate date;
    private LocalDate validTill;
    private String currency;
    @Column(name = "branch_id")
    private Long branchId;
    private String branchName;
    private String branchCode;
    private String branchLocation;

    /** Navigable view of {@link #branchId}. Read-only — writes go through {@link #setBranchId(Long)}. */
    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "branch_id", insertable = false, updatable = false)
    @com.fasterxml.jackson.annotation.JsonIgnore
    private Branch branchEntity;

    @Column(name = "source_inquiry_id")
    private Long sourceInquiryId;

    @Column(name = "source_inquiry_number")
    private String sourceInquiryNumber;

    private String paymentTerms;
    private String deliveryType;
    private LocalDate expectedDispatch;

    @Column(length = 1000)
    private String shippingAddress;

    @Column(length = 1000)
    private String notesToCustomer;

    @Column(length = 1000)
    private String internalNotes;

    /**
     * Terms & Conditions printed on this quotation (V132). Pre-filled from the default print template
     * of its category and editable per document. Null (quotations saved before V132) prints the
     * template's own terms; an empty string prints none.
     */
    @Column(name = "terms_conditions", columnDefinition = "TEXT")
    private String termsConditions;

    @Enumerated(EnumType.STRING)
    private QuotationStatus status = QuotationStatus.DRAFT;

    /**
     * Whether line prices on this quotation are entered VAT-exclusive (tax is
     * added on top) or VAT-inclusive (tax is extracted out of the price).
     * Default EXCLUSIVE preserves legacy behaviour for existing rows.
     */
    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 12, columnDefinition = "varchar(12) default 'EXCLUSIVE'")
    private com.billbull.backend.sales.common.VatMode vatMode
            = com.billbull.backend.sales.common.VatMode.EXCLUSIVE;

    private BigDecimal subTotal;
    private BigDecimal taxAmount;
    private BigDecimal totalAmount;
    private BigDecimal billDiscount;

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

    // ---------------- RELATIONSHIPS ----------------

    @JsonManagedReference
    @OneToMany(mappedBy = "quotation", cascade = CascadeType.ALL, orphanRemoval = true)
    private List<QuotationItem> items = new ArrayList<>();

    @JsonManagedReference
    @OneToMany(mappedBy = "quotation", cascade = CascadeType.ALL, orphanRemoval = true)
    private List<QuotationAttachment> attachments = new ArrayList<>();

    /** Newest revision first — the list view renders them as a tree under the
     *  current (latest) version, so the order must be deterministic across
     *  reloads rather than whatever the DB returns. */
    @JsonManagedReference
    @OneToMany(mappedBy = "quotation", cascade = CascadeType.ALL)
    @OrderBy("revisionNumber DESC")
    private List<QuotationRevision> revisions = new ArrayList<>();

    public Quotation() {}

    // ---------------- GETTERS & SETTERS ----------------

    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }

    public String getQtnNo() { return qtnNo; }
    public void setQtnNo(String qtnNo) { this.qtnNo = qtnNo; }

    public String getCustomer() { return customer; }
    public void setCustomer(String customer) { this.customer = customer; }

    public String getCustomerCode() { return customerCode; }
    public void setCustomerCode(String customerCode) { this.customerCode = customerCode; }

    public String getCustomerMobile() { return customerMobile; }
    public void setCustomerMobile(String customerMobile) { this.customerMobile = customerMobile; }

    public String getCustomerEmail() { return customerEmail; }
    public void setCustomerEmail(String customerEmail) { this.customerEmail = customerEmail; }

    public LocalDate getDate() { return date; }
    public void setDate(LocalDate date) { this.date = date; }

    public LocalDate getValidTill() { return validTill; }
    public void setValidTill(LocalDate validTill) { this.validTill = validTill; }

    public String getCurrency() { return currency; }
    public void setCurrency(String currency) { this.currency = currency; }

    public Long getBranchId() { return branchId; }
    public void setBranchId(Long branchId) { this.branchId = branchId; }

    public String getBranchName() { return branchName; }
    public void setBranchName(String branchName) { this.branchName = branchName; }

    public String getBranchCode() { return branchCode; }
    public void setBranchCode(String branchCode) { this.branchCode = branchCode; }

    public Branch getBranchEntity() { return branchEntity; }

    public String getBranchLocation() { return branchLocation; }
    public void setBranchLocation(String branchLocation) { this.branchLocation = branchLocation; }

    public Long getSourceInquiryId() { return sourceInquiryId; }
    public void setSourceInquiryId(Long sourceInquiryId) { this.sourceInquiryId = sourceInquiryId; }

    public String getSourceInquiryNumber() { return sourceInquiryNumber; }
    public void setSourceInquiryNumber(String sourceInquiryNumber) { this.sourceInquiryNumber = sourceInquiryNumber; }

    public String getPaymentTerms() { return paymentTerms; }
    public void setPaymentTerms(String paymentTerms) { this.paymentTerms = paymentTerms; }

    public String getDeliveryType() { return deliveryType; }
    public void setDeliveryType(String deliveryType) { this.deliveryType = deliveryType; }

    public LocalDate getExpectedDispatch() { return expectedDispatch; }
    public void setExpectedDispatch(LocalDate expectedDispatch) { this.expectedDispatch = expectedDispatch; }

    public String getShippingAddress() { return shippingAddress; }
    public void setShippingAddress(String shippingAddress) { this.shippingAddress = shippingAddress; }

    public String getNotesToCustomer() { return notesToCustomer; }
    public void setNotesToCustomer(String notesToCustomer) { this.notesToCustomer = notesToCustomer; }

    public String getInternalNotes() { return internalNotes; }
    public void setInternalNotes(String internalNotes) { this.internalNotes = internalNotes; }

    public String getTermsConditions() { return termsConditions; }
    public void setTermsConditions(String termsConditions) { this.termsConditions = termsConditions; }

    public QuotationStatus getStatus() { return status; }
    public void setStatus(QuotationStatus status) { this.status = status; }

    public com.billbull.backend.sales.common.VatMode getVatMode() { return vatMode; }
    public void setVatMode(com.billbull.backend.sales.common.VatMode vatMode) { this.vatMode = vatMode; }

    public BigDecimal getSubTotal() { return subTotal; }
    public void setSubTotal(BigDecimal subTotal) { this.subTotal = subTotal; }

    public BigDecimal getTaxAmount() { return taxAmount; }
    public void setTaxAmount(BigDecimal taxAmount) { this.taxAmount = taxAmount; }

    public BigDecimal getTotalAmount() { return totalAmount; }
    public void setTotalAmount(BigDecimal totalAmount) { this.totalAmount = totalAmount; }

    public BigDecimal getBillDiscount() { return billDiscount; }
    public void setBillDiscount(BigDecimal billDiscount) { this.billDiscount = billDiscount; }

    public BigDecimal getBillDiscountAmount() { return billDiscountAmount; }
    public void setBillDiscountAmount(BigDecimal billDiscountAmount) { this.billDiscountAmount = billDiscountAmount; }

    public String getBillDiscountType() { return billDiscountType; }
    public void setBillDiscountType(String billDiscountType) { this.billDiscountType = billDiscountType; }

    public BigDecimal getBillDiscountFixed() {
        return billDiscountFixed;
    }

    public void setBillDiscountFixed(BigDecimal billDiscountFixed) {
        this.billDiscountFixed = billDiscountFixed;
    }

    public List<QuotationItem> getItems() { return items; }
    public void setItems(List<QuotationItem> items) { this.items = items; }

    public List<QuotationAttachment> getAttachments() { return attachments; }
    public void setAttachments(List<QuotationAttachment> attachments) { this.attachments = attachments; }

    public List<QuotationRevision> getRevisions() { return revisions; }
    public void setRevisions(List<QuotationRevision> revisions) { this.revisions = revisions; }

    // ---- Approval workflow stamps (V170). Server-owned: QuotationService carries them
    // forward on save, so a client payload can neither forge nor wipe them. ----
    @Column(name = "submitted_by")
    private String submittedBy;
    @Column(name = "submitted_at")
    private java.time.LocalDateTime submittedAt;
    @Column(name = "approved_by")
    private String approvedBy;
    @Column(name = "approved_at")
    private java.time.LocalDateTime approvedAt;
    @Column(name = "approval_remarks", length = 1000)
    private String approvalRemarks;
    @Column(name = "rejected_by")
    private String rejectedBy;
    @Column(name = "rejected_at")
    private java.time.LocalDateTime rejectedAt;
    @Column(name = "rejection_reason", length = 1000)
    private String rejectionReason;

    public String getSubmittedBy() { return submittedBy; }
    public void setSubmittedBy(String submittedBy) { this.submittedBy = submittedBy; }
    public java.time.LocalDateTime getSubmittedAt() { return submittedAt; }
    public void setSubmittedAt(java.time.LocalDateTime submittedAt) { this.submittedAt = submittedAt; }
    public String getApprovedBy() { return approvedBy; }
    public void setApprovedBy(String approvedBy) { this.approvedBy = approvedBy; }
    public java.time.LocalDateTime getApprovedAt() { return approvedAt; }
    public void setApprovedAt(java.time.LocalDateTime approvedAt) { this.approvedAt = approvedAt; }
    public String getApprovalRemarks() { return approvalRemarks; }
    public void setApprovalRemarks(String approvalRemarks) { this.approvalRemarks = approvalRemarks; }
    public String getRejectedBy() { return rejectedBy; }
    public void setRejectedBy(String rejectedBy) { this.rejectedBy = rejectedBy; }
    public java.time.LocalDateTime getRejectedAt() { return rejectedAt; }
    public void setRejectedAt(java.time.LocalDateTime rejectedAt) { this.rejectedAt = rejectedAt; }
    public String getRejectionReason() { return rejectionReason; }
    public void setRejectionReason(String rejectionReason) { this.rejectionReason = rejectionReason; }

    /** Copies the workflow stamps from {@code source} (the stored row) onto this one. */
    public void copyWorkflowStampsFrom(Quotation source) {
        this.submittedBy = source == null ? null : source.submittedBy;
        this.submittedAt = source == null ? null : source.submittedAt;
        this.approvedBy = source == null ? null : source.approvedBy;
        this.approvedAt = source == null ? null : source.approvedAt;
        this.approvalRemarks = source == null ? null : source.approvalRemarks;
        this.rejectedBy = source == null ? null : source.rejectedBy;
        this.rejectedAt = source == null ? null : source.rejectedAt;
        this.rejectionReason = source == null ? null : source.rejectionReason;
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
