package com.billbull.backend.sales.invoice;

import com.billbull.backend.hr.employees.Employee;
import com.billbull.backend.settings.branch.Branch;
import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonManagedReference;
import jakarta.persistence.*;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

@Entity
@Table(name = "sales_invoices", indexes = {
    @Index(name = "idx_sales_invoice_branch",        columnList = "branch_id"),
    @Index(name = "idx_sales_invoice_date",          columnList = "invoice_date"),
    @Index(name = "idx_sales_invoice_customer",      columnList = "customer_code"),
    @Index(name = "idx_sales_invoice_status",        columnList = "status"),
    // dueDate is persisted in the delivery_date column (see the field below), so this is
    // the overdue read's index (SalesInvoiceRepository.overdueSummaryForCustomerCode).
    // There is no due_date column on this table and never has been.
    @Index(name = "idx_sales_invoice_customer_due",  columnList = "customer_code, delivery_date"),
    @Index(name = "idx_sales_invoice_number",        columnList = "invoice_number")
})
@JsonIgnoreProperties({ "hibernateLazyInitializer", "handler" })
@EntityListeners(com.billbull.backend.common.ownership.OwnershipAuditListener.class)
@org.hibernate.annotations.Filter(name = "ownerFilter", condition = "created_by_user_id = :ownerId")
public class SalesInvoice implements com.billbull.backend.common.ownership.OwnedEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "created_at", updatable = false)
    @org.hibernate.annotations.CreationTimestamp
    private LocalDateTime createdAt;

    /** Stable owner id for user-based data visibility (ownership filtering). Stamped on persist by
     *  {@link com.billbull.backend.common.ownership.OwnershipAuditListener}. Nullable forever. */
    @Column(name = "created_by_user_id", updatable = false)
    private Long createdByUserId;

    @Column(unique = true)
    private String invoiceNumber;

    private LocalDate invoiceDate;

    @Column(name = "sales_channel", length = 50)
    private String salesChannel;

    @Column(name = "is_fast_sale", columnDefinition = "boolean default false")
    private boolean isFastSale = false;

    @Column(name = "delivery_date")
    private LocalDate dueDate;

    private String customerCode;
    private String customerName;

    private String linkedSalesOrder;
    private String linkedDeliveryNote;
    private String linkedProforma;
    private String linkedQuotation;

    @Column(length = 1000)
    private String shippingAddress;

    private String paymentMode;
    private String paymentTerms;
    private String salesperson;
    private String branch;
    @Column(name = "branch_id")
    private Long branchId;
    private String branchName;
    private String branchCode;

    /**
     * The price level the transaction priced at (V126). Sent by the client only to choose a level
     * explicitly; on save the server resolves and overwrites all three fields
     * (sales.pricing.PricingResolutionService#applyToInvoice).
     */
    @Column(name = "price_level_id")
    private Long priceLevelId;
    @Column(name = "price_level_name", length = 100)
    private String priceLevelName;
    /** TRANSACTION, CUSTOMER or DEFAULT — see sales.pricing.PriceLevelSource. */
    @Column(name = "price_level_source", length = 20)
    private String priceLevelSource;

    public Long getPriceLevelId() { return priceLevelId; }
    public void setPriceLevelId(Long priceLevelId) { this.priceLevelId = priceLevelId; }
    public String getPriceLevelName() { return priceLevelName; }
    public void setPriceLevelName(String priceLevelName) { this.priceLevelName = priceLevelName; }
    public String getPriceLevelSource() { return priceLevelSource; }
    public void setPriceLevelSource(String priceLevelSource) { this.priceLevelSource = priceLevelSource; }

    /** Navigable view of {@link #branchId}. Read-only — writes go through {@link #setBranchId(Long)}. */
    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "branch_id", insertable = false, updatable = false)
    @com.fasterxml.jackson.annotation.JsonIgnore
    private Branch branchEntity;

    @Column(precision = 15, scale = 2)
    private BigDecimal subTotal;
    @Column(precision = 15, scale = 2)
    private BigDecimal taxTotal;
    @Column(precision = 15, scale = 2)
    private BigDecimal invoiceTotal;

    @Column(precision = 15, scale = 2)
    private BigDecimal amountPaid;
    /**
     * Sales Return credit applied to this invoice — the sum of its {@code APPLIED}
     * {@code sales_return_credit_applications} rows, maintained by
     * {@link InvoiceBalanceService#recomputeInvoiceBalance}.
     *
     * <p>Derived, so not required for correctness; stored because an invoice screen that shows a
     * reduced balance with no visible reason is a support ticket. An invoice reading
     * total 10,000 / paid 6,000 / credited 2,000 / balance 2,000 explains itself.
     */
    @Column(name = "return_credited", precision = 15, scale = 2)
    private BigDecimal returnCredited;
    @Column(precision = 15, scale = 2)
    private BigDecimal balance;
    /** Bill-level discount as a PERCENTAGE rate (not money) — paired with {@link #billDiscountAmount}. */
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

    /** Flat delivery/shipping charge added to the invoice total (no VAT applied). */
    @Column(precision = 15, scale = 2)
    private BigDecimal deliveryCharge;

    /** Flat shipping charge added to the invoice total (no VAT applied). Kept distinct
     *  from deliveryCharge so a sale can show "Shipping" separately from "Delivery". */
    @Column(name = "shipping_charge", precision = 15, scale = 2)
    private BigDecimal shippingCharge;

    /** True when line prices already include VAT (Inclusive mode); VAT is then
     *  extracted from the price rather than added on top. Persisted per-invoice so
     *  historical receipts/reports recompute against the mode used at sale time. */
    @Column(name = "tax_inclusive")
    private Boolean taxInclusive = Boolean.FALSE;

    /** Manual rounding adjustment (+/-) applied to the invoice total. */
    @Column(precision = 15, scale = 2)
    private BigDecimal roundOff;

    /**
     * Customer's credit limit (copied from Customer record at invoice creation, or
     * entered manually). Used by the credit-limit enforcement policy in Sales
     * Settings.
     * A value of 0 or null means no limit is configured.
     */
    @Column(precision = 15, scale = 2)
    private BigDecimal creditLimit;

    @Column(length = 1000)
    private String customerNotes;

    @Column(length = 1000)
    private String internalNotes;

    /**
     * Terms & Conditions printed on this invoice. Pre-filled from the default Sales Invoice print
     * template when the invoice is created and editable per invoice, so a reprint always shows the
     * terms the customer was given even after the template's default changes. Null (invoices saved
     * before V131, POS bills) prints the template's own terms; an empty string prints none.
     */
    @Column(name = "terms_conditions", columnDefinition = "TEXT")
    private String termsConditions;

    @Enumerated(EnumType.STRING)
    private SalesInvoiceStatus status;

    // ---- Workflow stamps (V175): server-owned. save() restores them from the stored row, so a
    // request body can neither forge nor wipe them. ----
    @Column(name = "posted_by", length = 150)
    private String postedBy;
    @Column(name = "posted_at")
    private LocalDateTime postedAt;
    @Column(name = "cancelled_by", length = 150)
    private String cancelledBy;
    @Column(name = "cancelled_at")
    private LocalDateTime cancelledAt;
    @Column(name = "cancellation_reason", length = 1000)
    private String cancellationReason;

    public String getPostedBy() { return postedBy; }
    public void setPostedBy(String postedBy) { this.postedBy = postedBy; }
    public LocalDateTime getPostedAt() { return postedAt; }
    public void setPostedAt(LocalDateTime postedAt) { this.postedAt = postedAt; }
    public String getCancelledBy() { return cancelledBy; }
    public void setCancelledBy(String cancelledBy) { this.cancelledBy = cancelledBy; }
    public LocalDateTime getCancelledAt() { return cancelledAt; }
    public void setCancelledAt(LocalDateTime cancelledAt) { this.cancelledAt = cancelledAt; }
    public String getCancellationReason() { return cancellationReason; }
    public void setCancellationReason(String cancellationReason) { this.cancellationReason = cancellationReason; }

    /** Copies the server-owned workflow stamps from the stored row ({@code null} = clear them). */
    public void copyWorkflowStampsFrom(SalesInvoice stored) {
        this.postedBy = stored != null ? stored.postedBy : null;
        this.postedAt = stored != null ? stored.postedAt : null;
        this.cancelledBy = stored != null ? stored.cancelledBy : null;
        this.cancelledAt = stored != null ? stored.cancelledAt : null;
        this.cancellationReason = stored != null ? stored.cancellationReason : null;
    }

    /**
     * Whether line prices on this invoice are entered VAT-exclusive (tax
     * added on top) or VAT-inclusive (tax extracted out of the line).
     * Default EXCLUSIVE preserves legacy behaviour.
     */
    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 12, columnDefinition = "varchar(12) default 'EXCLUSIVE'")
    private com.billbull.backend.sales.common.VatMode vatMode
            = com.billbull.backend.sales.common.VatMode.EXCLUSIVE;

    @Enumerated(EnumType.STRING)
    private SalesType salesType = SalesType.STANDARD_FLOW;

    @Column(name = "pos_session_id")
    private Long posSessionId;

    @Column(name = "pos_terminal_id", length = 100)
    private String posTerminalId;

    @Column(name = "pos_checkout_key", length = 100, unique = true)
    private String posCheckoutKey;

    @Column(name = "pos_counter_name", length = 100)
    private String posCounterName;

    @Column(name = "pos_driver_name", length = 200)
    private String posDriverName;

    @Column(name = "pos_driver_employee_id")
    private Long posDriverEmployeeId;

    @Column(name = "pos_driver_employee_code", length = 100)
    private String posDriverEmployeeCode;

    /** When this delivery order was closed out by a return raised from POS Delivery Settlement,
     *  leaving nothing to collect. Set only once the order owes nothing: a return that leaves
     *  the delivery charge (or part of the goods) payable deliberately leaves this null, because
     *  the cashier still has to settle that balance and the order must stay in the list.
     *
     *  <p>This, not the invoice status, is what removes a returned order from the pending
     *  delivery list — see {@code SalesInvoiceRepository#findPendingDeliveryOrders}. The status
     *  is left alone on purpose: the sale genuinely happened and its journals stand; what
     *  changed is that there is no longer a delivery to settle. */
    @Column(name = "pos_delivery_returned_at")
    private java.time.LocalDateTime posDeliveryReturnedAt;

    /** The sales return that closed this delivery order out, for the audit trail and so the
     *  register can navigate from the order back to its credit note. */
    @Column(name = "pos_delivery_return_number", length = 50)
    private String posDeliveryReturnNumber;

    /** True while this invoice is a POS Pro-forma Invoice: a delivery order sent out under the
     *  PI Flow delivery workflow, held as DRAFT (no stock movement, no GL, not in sales reports)
     *  until Delivery Settlement converts it. Cleared at conversion; null on every other invoice.
     *  See {@code PosProformaDeliveryService}. */
    @Column(name = "pos_proforma_pending")
    private Boolean posProformaPending;

    /** When the Pro-forma Invoice was issued (the order went out for delivery). Kept after
     *  conversion so the register can still show that the sale started life as a PI. */
    @Column(name = "pos_proforma_issued_at")
    private java.time.LocalDateTime posProformaIssuedAt;

    /** When the Pro-forma Invoice was converted into this final sales invoice. */
    @Column(name = "pos_proforma_converted_at")
    private java.time.LocalDateTime posProformaConvertedAt;

    /** Read-only view for Delivery Settlement: the Sales Order advance a pending Pro-forma Invoice
     *  absorbs when it is converted, so the till collects only the remainder. Not persisted. */
    @jakarta.persistence.Transient
    private BigDecimal posProformaAdvance;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "pos_driver_employee_id", insertable = false, updatable = false)
    @com.fasterxml.jackson.annotation.JsonIgnore
    private Employee posDriverEmployee;

    /**
     * Salesperson attribution — WHO the sale belongs to for employee performance and commission,
     * as distinct from WHO rang it up. The POS operator (cashier) stays recoverable from
     * {@link #posSessionId} / {@link #createdByUserId}; these three carry a different fact, because
     * Cashier 1 may be logged in while the sale belongs to Manager 1.
     *
     * <p>Shaped exactly like the {@code posDriverEmployee*} trio above: a real employee id plus a
     * denormalised code and name snapshot, so reports render a row without joining {@code employees}.
     * Resolved server-side at checkout — the client sends an id/code, never a name.
     *
     * <p>Deliberately separate from the legacy {@link #salesperson} String, which carries mixed
     * semantics (defaulted to the JWT username by SalesInvoiceService when blank; an employee display
     * name when set by the back-office invoice screen) and still backs several existing reports.
     * Null here = "Unassigned" for the new employee-performance feature.
     */
    @Column(name = "salesperson_employee_id")
    private Long salespersonEmployeeId;

    @Column(name = "salesperson_employee_code", length = 100)
    private String salespersonEmployeeCode;

    @Column(name = "salesperson_name", length = 200)
    private String salespersonName;

    /** Navigable view of {@link #salespersonEmployeeId}. Read-only — writes go through the id setter. */
    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "salesperson_employee_id", insertable = false, updatable = false)
    @com.fasterxml.jackson.annotation.JsonIgnore
    private Employee salespersonEmployee;

    @Column(name = "pos_delivery_notes", length = 1000)
    private String posDeliveryNotes;

    /** ZATCA Phase-1 TLV base64 QR stored at checkout time for receipt archival and reprint. */
    @Column(name = "pos_receipt_qr", length = 500)
    private String posReceiptQr;

    @Enumerated(EnumType.STRING)
    private DeliveryStatus deliveryStatus = DeliveryStatus.PENDING;

    /** How many times this invoice's receipt has been reprinted (POS "Reprint Previous Invoices"). */
    @Column(name = "reprint_count", nullable = false, columnDefinition = "integer default 0")
    private Integer reprintCount = 0;

    @Column(name = "last_reprinted_by", length = 255)
    private String lastReprintedBy;

    /** True UTC instant (not server-local wall-clock) so every viewer's browser
     *  renders it in their own local timezone rather than the server's. */
    @Column(name = "last_reprinted_at")
    private Instant lastReprintedAt;

    @Transient
    private Boolean requirePickingNote = Boolean.TRUE;

    @Transient
    private String requestedFulfillmentType = "Picking";

    /* Customer contact details for the printed receipt's CUSTOMER block. The invoice
     * itself persists only customerCode/customerName, so these are filled in on the
     * receipt responses by looking the customer up by code (see
     * InvoiceCustomerContactService). Without them a reprint could only show these rows when
     * the till's locally-cached customer list happened to be loaded AND to contain
     * that customer — so a reprint from a fresh page load silently dropped the TRN. */
    @Transient
    private String customerPhone;

    @Transient
    private String customerEmail;

    @Transient
    private String customerTrn;

    @Transient
    private String customerAddress;

    @OneToMany(mappedBy = "salesInvoice", cascade = CascadeType.ALL, orphanRemoval = true)
    @JsonManagedReference
    private List<SalesInvoiceItem> items;

    /* ===== GETTERS & SETTERS ===== */

    public Long getId() {
        return id;
    }

    public void setId(Long id) {
        this.id = id;
    }

    public LocalDateTime getCreatedAt() {
        return createdAt;
    }

    @Override
    public Long getCreatedByUserId() {
        return createdByUserId;
    }

    @Override
    public void setCreatedByUserId(Long createdByUserId) {
        this.createdByUserId = createdByUserId;
    }

    public void setCreatedAt(LocalDateTime createdAt) {
        this.createdAt = createdAt;
    }

    public String getInvoiceNumber() {
        return invoiceNumber;
    }

    public void setInvoiceNumber(String invoiceNumber) {
        this.invoiceNumber = invoiceNumber;
    }

    public LocalDate getInvoiceDate() {
        return invoiceDate;
    }

    public void setInvoiceDate(LocalDate invoiceDate) {
        this.invoiceDate = invoiceDate;
    }

    public String getSalesChannel() {
        return salesChannel;
    }

    public void setSalesChannel(String salesChannel) {
        this.salesChannel = salesChannel;
    }

    public boolean isFastSale() {
        return isFastSale;
    }

    public void setFastSale(boolean fastSale) {
        isFastSale = fastSale;
    }

    public LocalDate getDueDate() {
        return dueDate;
    }

    public void setDueDate(LocalDate dueDate) {
        this.dueDate = dueDate;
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

    public String getCustomerPhone() { return customerPhone; }
    public void setCustomerPhone(String customerPhone) { this.customerPhone = customerPhone; }

    public String getCustomerEmail() { return customerEmail; }
    public void setCustomerEmail(String customerEmail) { this.customerEmail = customerEmail; }

    public String getCustomerTrn() { return customerTrn; }
    public void setCustomerTrn(String customerTrn) { this.customerTrn = customerTrn; }

    public String getCustomerAddress() { return customerAddress; }
    public void setCustomerAddress(String customerAddress) { this.customerAddress = customerAddress; }

    public String getLinkedSalesOrder() {
        return linkedSalesOrder;
    }

    public void setLinkedSalesOrder(String linkedSalesOrder) {
        this.linkedSalesOrder = linkedSalesOrder;
    }

    public String getLinkedDeliveryNote() {
        return linkedDeliveryNote;
    }

    public void setLinkedDeliveryNote(String linkedDeliveryNote) {
        this.linkedDeliveryNote = linkedDeliveryNote;
    }

    public String getLinkedProforma() {
        return linkedProforma;
    }

    public void setLinkedProforma(String linkedProforma) {
        this.linkedProforma = linkedProforma;
    }

    public String getLinkedQuotation() {
        return linkedQuotation;
    }

    public void setLinkedQuotation(String linkedQuotation) {
        this.linkedQuotation = linkedQuotation;
    }

    public com.billbull.backend.sales.common.VatMode getVatMode() {
        return vatMode;
    }

    public void setVatMode(com.billbull.backend.sales.common.VatMode vatMode) {
        this.vatMode = vatMode;
    }

    public String getShippingAddress() {
        return shippingAddress;
    }

    public void setShippingAddress(String shippingAddress) {
        this.shippingAddress = shippingAddress;
    }

    public String getPaymentMode() {
        return paymentMode;
    }

    public void setPaymentMode(String paymentMode) {
        this.paymentMode = paymentMode;
    }

    public String getPaymentTerms() {
        return paymentTerms;
    }

    public void setPaymentTerms(String paymentTerms) {
        this.paymentTerms = paymentTerms;
    }

    public String getSalesperson() {
        return salesperson;
    }

    public void setSalesperson(String salesperson) {
        this.salesperson = salesperson;
    }

    public String getBranch() {
        return branch;
    }

    public void setBranch(String branch) {
        this.branch = branch;
    }

    public Long getBranchId() {
        return branchId;
    }

    public void setBranchId(Long branchId) {
        this.branchId = branchId;
    }

    public String getBranchName() {
        return branchName;
    }

    public void setBranchName(String branchName) {
        this.branchName = branchName;
    }

    public String getBranchCode() {
        return branchCode;
    }

    public void setBranchCode(String branchCode) {
        this.branchCode = branchCode;
    }

    public Branch getBranchEntity() { return branchEntity; }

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

    public BigDecimal getInvoiceTotal() {
        return invoiceTotal;
    }

    public void setInvoiceTotal(BigDecimal invoiceTotal) {
        this.invoiceTotal = invoiceTotal;
    }

    public BigDecimal getAmountPaid() {
        return amountPaid;
    }

    public void setAmountPaid(BigDecimal amountPaid) {
        this.amountPaid = amountPaid;
    }

    public BigDecimal getReturnCredited() {
        return returnCredited;
    }

    public void setReturnCredited(BigDecimal returnCredited) {
        this.returnCredited = returnCredited;
    }

    public BigDecimal getBalance() {
        return balance;
    }

    public void setBalance(BigDecimal balance) {
        this.balance = balance;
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

    public BigDecimal getDeliveryCharge() {
        return deliveryCharge;
    }

    public void setDeliveryCharge(BigDecimal deliveryCharge) {
        this.deliveryCharge = deliveryCharge;
    }

    public BigDecimal getShippingCharge() {
        return shippingCharge;
    }

    public void setShippingCharge(BigDecimal shippingCharge) {
        this.shippingCharge = shippingCharge;
    }

    public Boolean getTaxInclusive() {
        return taxInclusive;
    }

    public void setTaxInclusive(Boolean taxInclusive) {
        this.taxInclusive = taxInclusive;
    }

    public BigDecimal getRoundOff() {
        return roundOff;
    }

    public void setRoundOff(BigDecimal roundOff) {
        this.roundOff = roundOff;
    }

    public BigDecimal getCreditLimit() {
        return creditLimit;
    }

    public void setCreditLimit(BigDecimal creditLimit) {
        this.creditLimit = creditLimit;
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

    public String getTermsConditions() {
        return termsConditions;
    }

    public void setTermsConditions(String termsConditions) {
        this.termsConditions = termsConditions;
    }

    public SalesInvoiceStatus getStatus() {
        return status;
    }

    public void setStatus(SalesInvoiceStatus status) {
        this.status = status;
    }

    public List<SalesInvoiceItem> getItems() {
        return items;
    }

    public void setItems(List<SalesInvoiceItem> items) {
        this.items = items;
    }

    public SalesType getSalesType() {
        return salesType;
    }

    public void setSalesType(SalesType salesType) {
        this.salesType = salesType;
    }

    public Long getPosSessionId() { return posSessionId; }
    public void setPosSessionId(Long posSessionId) { this.posSessionId = posSessionId; }

    public String getPosTerminalId() { return posTerminalId; }
    public void setPosTerminalId(String posTerminalId) { this.posTerminalId = posTerminalId; }
    public String getPosCheckoutKey() { return posCheckoutKey; }
    public void setPosCheckoutKey(String posCheckoutKey) { this.posCheckoutKey = posCheckoutKey; }

    public String getPosCounterName() { return posCounterName; }
    public void setPosCounterName(String posCounterName) { this.posCounterName = posCounterName; }

    public String getPosDriverName() { return posDriverName; }
    public void setPosDriverName(String posDriverName) { this.posDriverName = posDriverName; }

    public java.time.LocalDateTime getPosDeliveryReturnedAt() { return posDeliveryReturnedAt; }
    public void setPosDeliveryReturnedAt(java.time.LocalDateTime posDeliveryReturnedAt) { this.posDeliveryReturnedAt = posDeliveryReturnedAt; }

    public Boolean getPosProformaPending() { return posProformaPending; }
    public void setPosProformaPending(Boolean posProformaPending) { this.posProformaPending = posProformaPending; }
    public java.time.LocalDateTime getPosProformaIssuedAt() { return posProformaIssuedAt; }
    public void setPosProformaIssuedAt(java.time.LocalDateTime posProformaIssuedAt) { this.posProformaIssuedAt = posProformaIssuedAt; }
    public java.time.LocalDateTime getPosProformaConvertedAt() { return posProformaConvertedAt; }
    public void setPosProformaConvertedAt(java.time.LocalDateTime posProformaConvertedAt) { this.posProformaConvertedAt = posProformaConvertedAt; }
    public BigDecimal getPosProformaAdvance() { return posProformaAdvance; }
    public void setPosProformaAdvance(BigDecimal posProformaAdvance) { this.posProformaAdvance = posProformaAdvance; }

    public String getPosDeliveryReturnNumber() { return posDeliveryReturnNumber; }
    public void setPosDeliveryReturnNumber(String posDeliveryReturnNumber) { this.posDeliveryReturnNumber = posDeliveryReturnNumber; }

    public Long getPosDriverEmployeeId() { return posDriverEmployeeId; }
    public void setPosDriverEmployeeId(Long posDriverEmployeeId) { this.posDriverEmployeeId = posDriverEmployeeId; }

    public String getPosDriverEmployeeCode() { return posDriverEmployeeCode; }
    public void setPosDriverEmployeeCode(String posDriverEmployeeCode) { this.posDriverEmployeeCode = posDriverEmployeeCode; }

    public Employee getPosDriverEmployee() { return posDriverEmployee; }
    public void setPosDriverEmployee(Employee posDriverEmployee) { this.posDriverEmployee = posDriverEmployee; }

    public Long getSalespersonEmployeeId() { return salespersonEmployeeId; }
    public void setSalespersonEmployeeId(Long salespersonEmployeeId) { this.salespersonEmployeeId = salespersonEmployeeId; }

    public String getSalespersonEmployeeCode() { return salespersonEmployeeCode; }
    public void setSalespersonEmployeeCode(String salespersonEmployeeCode) { this.salespersonEmployeeCode = salespersonEmployeeCode; }

    public String getSalespersonName() { return salespersonName; }
    public void setSalespersonName(String salespersonName) { this.salespersonName = salespersonName; }

    public Employee getSalespersonEmployee() { return salespersonEmployee; }
    public void setSalespersonEmployee(Employee salespersonEmployee) { this.salespersonEmployee = salespersonEmployee; }

    public String getPosDeliveryNotes() { return posDeliveryNotes; }
    public void setPosDeliveryNotes(String posDeliveryNotes) { this.posDeliveryNotes = posDeliveryNotes; }

    public String getPosReceiptQr() { return posReceiptQr; }
    public void setPosReceiptQr(String posReceiptQr) { this.posReceiptQr = posReceiptQr; }

    public DeliveryStatus getDeliveryStatus() {
        return deliveryStatus;
    }

    public void setDeliveryStatus(DeliveryStatus deliveryStatus) {
        this.deliveryStatus = deliveryStatus;
    }

    public Integer getReprintCount() {
        return reprintCount;
    }

    public void setReprintCount(Integer reprintCount) {
        this.reprintCount = reprintCount;
    }

    public String getLastReprintedBy() {
        return lastReprintedBy;
    }

    public void setLastReprintedBy(String lastReprintedBy) {
        this.lastReprintedBy = lastReprintedBy;
    }

    public Instant getLastReprintedAt() {
        return lastReprintedAt;
    }

    public void setLastReprintedAt(Instant lastReprintedAt) {
        this.lastReprintedAt = lastReprintedAt;
    }

    public Boolean getRequirePickingNote() {
        return requirePickingNote;
    }

    public void setRequirePickingNote(Boolean requirePickingNote) {
        this.requirePickingNote = requirePickingNote;
    }

    public String getRequestedFulfillmentType() {
        return requestedFulfillmentType;
    }

    public void setRequestedFulfillmentType(String requestedFulfillmentType) {
        this.requestedFulfillmentType = requestedFulfillmentType;
    }
}
