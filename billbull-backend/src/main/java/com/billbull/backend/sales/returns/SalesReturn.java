package com.billbull.backend.sales.returns;

import com.billbull.backend.settings.branch.Branch;
import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonManagedReference;
import jakarta.persistence.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

@Entity
@Table(name = "sales_returns", indexes = {
    @Index(name = "idx_sales_return_branch", columnList = "branch_id"),
    // Speeds the date-bounded sales-report loader.
    @Index(name = "idx_sales_return_date", columnList = "return_date")
})
@JsonIgnoreProperties({ "hibernateLazyInitializer", "handler" })
@jakarta.persistence.EntityListeners(com.billbull.backend.common.ownership.OwnershipAuditListener.class)
@org.hibernate.annotations.Filter(name = "ownerFilter", condition = "created_by_user_id = :ownerId")
public class SalesReturn  implements com.billbull.backend.common.ownership.OwnedEntity {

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
    private String returnNumber;

    private LocalDate returnDate;
    private String customerCode;
    private String customerName;
    private String linkedInvoice;

    @Column(precision = 15, scale = 2)
    private BigDecimal subTotal;
    @Column(precision = 15, scale = 2)
    private BigDecimal taxAmount;
    @Column(precision = 15, scale = 2)
    private BigDecimal totalAmount;

    // Snapshot of the linked invoice's VAT mode at return-creation time, so the
    // UI can restore the correct Inclusive/Exclusive interpretation when a
    // draft return is reopened for editing without re-fetching the invoice.
    private Boolean taxInclusive;

    private String reason;
    private String returnAction; // Credit Note, Refund, Replacement

    // ----- §14 Refund settlement -------------------------------------------------
    // Previously the refund method lived inside internalNotes as prose, which made it
    // impossible to report or reconcile on. Stored structurally from here on; historic
    // rows stay null and are read through SalesReturnRefundMethod.fromLegacyLabel().

    @Enumerated(EnumType.STRING)
    @Column(name = "refund_method", length = 30)
    private SalesReturnRefundMethod refundMethod;

    /** Cash/card/voucher value actually refunded. Equals totalAmount unless partially settled. */
    @Column(name = "refund_amount", precision = 15, scale = 2)
    private BigDecimal refundAmount;

    // ----- §6/§20 Entry-point provenance and POS context -------------------------

    @Enumerated(EnumType.STRING)
    @Column(name = "entry_point", length = 20)
    private SalesReturnEntryPoint entryPoint;

    /** POS session the return was raised in. Null for back-office returns. */
    @Column(name = "pos_session_id")
    private Long posSessionId;

    /** POS terminal identifier, mirroring SalesInvoice.posTerminalId. */
    @Column(name = "pos_terminal_id", length = 100)
    private String posTerminalId;

    @Column(name = "pos_counter_name", length = 100)
    private String posCounterName;

    /** Trading/business date of the POS session, which can differ from returnDate at day boundaries. */
    @Column(name = "trading_date")
    private LocalDate tradingDate;

    // ----- Customer contact snapshot (§8 search by mobile, §30 voucher print) -----

    @Column(name = "customer_mobile", length = 50)
    private String customerMobile;

    /** Receipt number of the original POS sale, when the linked invoice was a POS transaction. */
    @Column(name = "linked_receipt_number", length = 100)
    private String linkedReceiptNumber;

    // ----- §15 Authorization ------------------------------------------------------

    @Column(name = "authorized_by_user_id")
    private Long authorizedByUserId;

    @Column(name = "authorized_by_username", length = 150)
    private String authorizedByUsername;

    @Column(name = "authorized_at")
    private java.time.LocalDateTime authorizedAt;

    /** Why approval was required (e.g. HIGH_VALUE_CASH_REFUND, RETURN_WINDOW_EXPIRED). */
    @Column(name = "authorization_reason", length = 100)
    private String authorizationReason;

    @Column(length = 1000)
    private String internalNotes;

    @Enumerated(EnumType.STRING)
    private SalesReturnStatus status;

    /**
     * When this return was reversed. Null means it never was — the only reading of "not
     * reversed" the schema needs, since a reversal is a one-way transition out of APPROVED.
     */
    @Column(name = "reversed_at")
    private java.time.LocalDateTime reversedAt;

    /** Who reversed it. Captured for the finance trail, not for authorization. */
    @Column(name = "reversed_by", length = 150)
    private String reversedBy;

    /**
     * Why it was reversed. Mandatory at the service layer: a reversal restates a period that may
     * already have been reported on, so a reviewer finding one with no explanation has no way to
     * tell a keying mistake from a genuine commercial change.
     */
    @Column(name = "reversal_reason", length = 500)
    private String reversalReason;

    // ARCHFIX §1.6: LAZY (was EAGER). Read paths that serialize items use a JOIN FETCH finder
    // (findAllWithItems / findByIdWithItems); the nested batches load via @BatchSize on the item.
    @OneToMany(mappedBy = "salesReturn", cascade = CascadeType.ALL, orphanRemoval = true, fetch = FetchType.LAZY)
    @JsonManagedReference
    @org.hibernate.annotations.BatchSize(size = 50)
    private List<SalesReturnItem> items;

    /* ===== GETTERS & SETTERS ===== */

    public Long getId() {
        return id;
    }

    public void setId(Long id) {
        this.id = id;
    }

    public Branch getBranch() { return branch; }
    public void setBranch(Branch branch) { this.branch = branch; }

    public String getReturnNumber() {
        return returnNumber;
    }

    public void setReturnNumber(String returnNumber) {
        this.returnNumber = returnNumber;
    }

    public LocalDate getReturnDate() {
        return returnDate;
    }

    public void setReturnDate(LocalDate returnDate) {
        this.returnDate = returnDate;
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

    public String getLinkedInvoice() {
        return linkedInvoice;
    }

    public void setLinkedInvoice(String linkedInvoice) {
        this.linkedInvoice = linkedInvoice;
    }

    public BigDecimal getSubTotal() {
        return subTotal;
    }

    public void setSubTotal(BigDecimal subTotal) {
        this.subTotal = subTotal;
    }

    public BigDecimal getTaxAmount() {
        return taxAmount;
    }

    public void setTaxAmount(BigDecimal taxAmount) {
        this.taxAmount = taxAmount;
    }

    public BigDecimal getTotalAmount() {
        return totalAmount;
    }

    public void setTotalAmount(BigDecimal totalAmount) {
        this.totalAmount = totalAmount;
    }

    public Boolean getTaxInclusive() {
        return taxInclusive;
    }

    public void setTaxInclusive(Boolean taxInclusive) {
        this.taxInclusive = taxInclusive;
    }

    public String getReason() {
        return reason;
    }

    public void setReason(String reason) {
        this.reason = reason;
    }

    public String getReturnAction() {
        return returnAction;
    }

    public void setReturnAction(String returnAction) {
        this.returnAction = returnAction;
    }

    public String getInternalNotes() {
        return internalNotes;
    }

    public void setInternalNotes(String internalNotes) {
        this.internalNotes = internalNotes;
    }

    public SalesReturnRefundMethod getRefundMethod() { return refundMethod; }
    public void setRefundMethod(SalesReturnRefundMethod refundMethod) { this.refundMethod = refundMethod; }

    public BigDecimal getRefundAmount() { return refundAmount; }
    public void setRefundAmount(BigDecimal refundAmount) { this.refundAmount = refundAmount; }

    public SalesReturnEntryPoint getEntryPoint() { return entryPoint; }
    public void setEntryPoint(SalesReturnEntryPoint entryPoint) { this.entryPoint = entryPoint; }

    public Long getPosSessionId() { return posSessionId; }
    public void setPosSessionId(Long posSessionId) { this.posSessionId = posSessionId; }

    public String getPosTerminalId() { return posTerminalId; }
    public void setPosTerminalId(String posTerminalId) { this.posTerminalId = posTerminalId; }

    public String getPosCounterName() { return posCounterName; }
    public void setPosCounterName(String posCounterName) { this.posCounterName = posCounterName; }

    public LocalDate getTradingDate() { return tradingDate; }
    public void setTradingDate(LocalDate tradingDate) { this.tradingDate = tradingDate; }

    public String getCustomerMobile() { return customerMobile; }
    public void setCustomerMobile(String customerMobile) { this.customerMobile = customerMobile; }

    public String getLinkedReceiptNumber() { return linkedReceiptNumber; }
    public void setLinkedReceiptNumber(String linkedReceiptNumber) { this.linkedReceiptNumber = linkedReceiptNumber; }

    public Long getAuthorizedByUserId() { return authorizedByUserId; }
    public void setAuthorizedByUserId(Long authorizedByUserId) { this.authorizedByUserId = authorizedByUserId; }

    public String getAuthorizedByUsername() { return authorizedByUsername; }
    public void setAuthorizedByUsername(String authorizedByUsername) { this.authorizedByUsername = authorizedByUsername; }

    public java.time.LocalDateTime getAuthorizedAt() { return authorizedAt; }
    public void setAuthorizedAt(java.time.LocalDateTime authorizedAt) { this.authorizedAt = authorizedAt; }

    public String getAuthorizationReason() { return authorizationReason; }
    public void setAuthorizationReason(String authorizationReason) { this.authorizationReason = authorizationReason; }

    public java.time.LocalDateTime getReversedAt() { return reversedAt; }
    public void setReversedAt(java.time.LocalDateTime reversedAt) { this.reversedAt = reversedAt; }

    public String getReversedBy() { return reversedBy; }
    public void setReversedBy(String reversedBy) { this.reversedBy = reversedBy; }

    public String getReversalReason() { return reversalReason; }
    public void setReversalReason(String reversalReason) { this.reversalReason = reversalReason; }

    // ----- Workflow stamps (V171) ---------------------------------------------------
    // Written only by the service's transitions (updateStatus / cancel / reopen); a save never
    // takes them from the request body — see copyWorkflowStampsFrom.

    /** Who approved (posted) the return. Not the supervisor sign-off — that is authorizedBy*. */
    @Column(name = "approved_by", length = 150)
    private String approvedBy;

    @Column(name = "approved_at")
    private java.time.LocalDateTime approvedAt;

    @Column(name = "approval_remarks", length = 1000)
    private String approvalRemarks;

    @Column(name = "cancelled_by", length = 150)
    private String cancelledBy;

    @Column(name = "cancelled_at")
    private java.time.LocalDateTime cancelledAt;

    @Column(name = "cancellation_reason", length = 1000)
    private String cancellationReason;

    public String getApprovedBy() { return approvedBy; }
    public void setApprovedBy(String approvedBy) { this.approvedBy = approvedBy; }
    public java.time.LocalDateTime getApprovedAt() { return approvedAt; }
    public void setApprovedAt(java.time.LocalDateTime approvedAt) { this.approvedAt = approvedAt; }
    public String getApprovalRemarks() { return approvalRemarks; }
    public void setApprovalRemarks(String approvalRemarks) { this.approvalRemarks = approvalRemarks; }
    public String getCancelledBy() { return cancelledBy; }
    public void setCancelledBy(String cancelledBy) { this.cancelledBy = cancelledBy; }
    public java.time.LocalDateTime getCancelledAt() { return cancelledAt; }
    public void setCancelledAt(java.time.LocalDateTime cancelledAt) { this.cancelledAt = cancelledAt; }
    public String getCancellationReason() { return cancellationReason; }
    public void setCancellationReason(String cancellationReason) { this.cancellationReason = cancellationReason; }

    /**
     * Replaces every server-owned workflow field with {@code source}'s (null clears them all).
     * Used by save so a request body can neither wipe nor forge who approved, authorized,
     * cancelled or reversed a return.
     */
    public void copyWorkflowStampsFrom(SalesReturn source) {
        boolean has = source != null;
        this.approvedBy = has ? source.approvedBy : null;
        this.approvedAt = has ? source.approvedAt : null;
        this.approvalRemarks = has ? source.approvalRemarks : null;
        this.cancelledBy = has ? source.cancelledBy : null;
        this.cancelledAt = has ? source.cancelledAt : null;
        this.cancellationReason = has ? source.cancellationReason : null;
        this.authorizedByUserId = has ? source.authorizedByUserId : null;
        this.authorizedByUsername = has ? source.authorizedByUsername : null;
        this.authorizedAt = has ? source.authorizedAt : null;
        // authorizationReason is deliberately NOT copied: the screen sends it on save as an
        // advisory hint (RETURN_WINDOW_EXPIRED is read from it by the authorization gate).
        this.reversedAt = has ? source.reversedAt : null;
        this.reversedBy = has ? source.reversedBy : null;
        this.reversalReason = has ? source.reversalReason : null;
    }

    /**
     * The credit voucher issued by this return, populated only in the response to the approval
     * that created it. Transient — the voucher is its own persisted entity, linked back by
     * {@code sourceReturnNumber}; this just saves the client a second round trip to fetch the
     * code, balance and expiry it needs to display and print immediately.
     */
    @Transient
    private com.billbull.backend.sales.voucher.CreditVoucherResponse issuedVoucher;

    public com.billbull.backend.sales.voucher.CreditVoucherResponse getIssuedVoucher() { return issuedVoucher; }
    public void setIssuedVoucher(com.billbull.backend.sales.voucher.CreditVoucherResponse issuedVoucher) {
        this.issuedVoucher = issuedVoucher;
    }

    public SalesReturnStatus getStatus() {
        return status;
    }

    public void setStatus(SalesReturnStatus status) {
        this.status = status;
    }

    public List<SalesReturnItem> getItems() {
        return items;
    }

    public void setItems(List<SalesReturnItem> items) {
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

    /**
     * True when settling this return hands the customer value from somewhere other than their
     * ledger — cash from the drawer, a card/bank reversal, or a store-credit voucher.
     *
     * <p>This is the single rule the AR sub-ledger and the Customer SoA both read. The return
     * journal always posts {@code Cr Accounts Receivable} for the full total; what differs by
     * refund method is whether a second entry posts {@code Dr Accounts Receivable} to clear it:
     *
     * <ul>
     *   <li>CASH_REFUND — cleared by the drawer DROP_OUT, whose category posts to AR.</li>
     *   <li>CREDIT_VOUCHER — cleared by the voucher-issue journal (AR → store-credit liability).</li>
     *   <li>CARD_REFUND / BANK_TRANSFER — cleared by the refund-settlement journal.</li>
     *   <li>CUSTOMER_CREDIT — <b>not</b> cleared: the credit is the settlement, and it stays on
     *       the customer's account until a later invoice or refund consumes it.</li>
     * </ul>
     *
     * <p>Legacy rows written before {@code refundMethod} existed kept the method as prose. For
     * those, {@code returnAction} decides: a plain credit note stays on the ledger, anything
     * else was paid out.
     *
     * <p>Not named {@code getX} on purpose — this is a classification rule, not a persisted
     * column, and it must not appear in the entity's JSON.
     */
    public boolean settlesOutsideReceivable() {
        if (refundMethod != null) {
            return refundMethod != SalesReturnRefundMethod.CUSTOMER_CREDIT;
        }
        if (returnAction == null || returnAction.isBlank()) {
            return false;
        }
        return !returnAction.toUpperCase().contains("CREDIT");
    }
}
