package com.billbull.backend.sales.proforma;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

public class ProformaResponse {

    private Long id;
    private String piNumber;
    private LocalDate piDate;
    private LocalDate validUntil;

    private Long customerId;
    private String customerCode;

    public static class BranchInfo {
        private Long id;
        private String name;
        private String code;

        public BranchInfo(Long id, String name, String code) {
            this.id = id;
            this.name = name;
            this.code = code;
        }

        public Long getId() { return id; }
        public String getName() { return name; }
        public String getCode() { return code; }
    }

    private BranchInfo branch;
    private String customerName;
    private String customerTrn;

    private String quotationNo;
    private String salesOrderNo;
    private Long warehouseId;
    private String warehouseName;

    private BigDecimal subTotal;
    private BigDecimal billDiscount;
    private BigDecimal billDiscountAmount;
    private String billDiscountType;
    private BigDecimal taxTotal;
    private BigDecimal grandTotal;
    private Boolean taxInclusive;

    private BigDecimal advancePaid;
    private BigDecimal balanceDue;

    private String paymentMethod;
    private String paymentNotes;
    private String termsConditions;

    private ProformaStatus status;
    private Integer revisionNo;

    // Workflow stamps for the preview's Document Workflow card (V174).
    private java.time.LocalDateTime createdAt;
    private java.time.LocalDateTime issuedAt;
    private String issuedBy;
    private String cancelledBy;
    private java.time.LocalDateTime cancelledAt;
    private String cancellationReason;

    public java.time.LocalDateTime getCreatedAt() { return createdAt; }
    public void setCreatedAt(java.time.LocalDateTime createdAt) { this.createdAt = createdAt; }
    public java.time.LocalDateTime getIssuedAt() { return issuedAt; }
    public void setIssuedAt(java.time.LocalDateTime issuedAt) { this.issuedAt = issuedAt; }
    public String getIssuedBy() { return issuedBy; }
    public void setIssuedBy(String issuedBy) { this.issuedBy = issuedBy; }
    public String getCancelledBy() { return cancelledBy; }
    public void setCancelledBy(String cancelledBy) { this.cancelledBy = cancelledBy; }
    public java.time.LocalDateTime getCancelledAt() { return cancelledAt; }
    public void setCancelledAt(java.time.LocalDateTime cancelledAt) { this.cancelledAt = cancelledAt; }
    public String getCancellationReason() { return cancellationReason; }
    public void setCancellationReason(String cancellationReason) { this.cancellationReason = cancellationReason; }

    private List<ProformaItemResponse> items;

	public Long getId() {
		return id;
	}

	public String getPiNumber() {
		return piNumber;
	}

	public LocalDate getPiDate() {
		return piDate;
	}

	public LocalDate getValidUntil() {
		return validUntil;
	}

	public Long getCustomerId() {
		return customerId;
	}

	public String getCustomerCode() {
		return customerCode;
	}

	public String getCustomerName() {
		return customerName;
	}

	public String getCustomerTrn() {
		return customerTrn;
	}

	public String getQuotationNo() {
		return quotationNo;
	}

	public String getSalesOrderNo() {
		return salesOrderNo;
	}

	public Long getWarehouseId() {
		return warehouseId;
	}

	public String getWarehouseName() {
		return warehouseName;
	}

	public BigDecimal getSubTotal() {
		return subTotal;
	}

	public BigDecimal getBillDiscount() {
		return billDiscount;
	}

	public void setBillDiscount(BigDecimal billDiscount) {
		this.billDiscount = billDiscount;
	}

	public BigDecimal getTaxTotal() {
		return taxTotal;
	}

	public BigDecimal getGrandTotal() {
		return grandTotal;
	}

	public Boolean getTaxInclusive() {
		return taxInclusive;
	}

	public void setTaxInclusive(Boolean taxInclusive) {
		this.taxInclusive = taxInclusive;
	}

	public BigDecimal getAdvancePaid() {
		return advancePaid;
	}

	public BigDecimal getBalanceDue() {
		return balanceDue;
	}

	public String getPaymentMethod() {
		return paymentMethod;
	}

	public String getPaymentNotes() {
		return paymentNotes;
	}

	public ProformaStatus getStatus() {
		return status;
	}

	public Integer getRevisionNo() {
		return revisionNo;
	}

	public List<ProformaItemResponse> getItems() {
		return items;
	}

	public void setId(Long id) {
		this.id = id;
	}

	public void setPiNumber(String piNumber) {
		this.piNumber = piNumber;
	}

	public void setPiDate(LocalDate piDate) {
		this.piDate = piDate;
	}

	public void setValidUntil(LocalDate validUntil) {
		this.validUntil = validUntil;
	}

	public void setCustomerId(Long customerId) {
		this.customerId = customerId;
	}

	public void setCustomerCode(String customerCode) {
		this.customerCode = customerCode;
	}

	public void setCustomerName(String customerName) {
		this.customerName = customerName;
	}

	public void setCustomerTrn(String customerTrn) {
		this.customerTrn = customerTrn;
	}

	public void setQuotationNo(String quotationNo) {
		this.quotationNo = quotationNo;
	}

	public void setSalesOrderNo(String salesOrderNo) {
		this.salesOrderNo = salesOrderNo;
	}

	public void setWarehouseId(Long warehouseId) {
		this.warehouseId = warehouseId;
	}

	public void setWarehouseName(String warehouseName) {
		this.warehouseName = warehouseName;
	}

	public void setSubTotal(BigDecimal subTotal) {
		this.subTotal = subTotal;
	}

	public void setTaxTotal(BigDecimal taxTotal) {
		this.taxTotal = taxTotal;
	}

	public void setGrandTotal(BigDecimal grandTotal) {
		this.grandTotal = grandTotal;
	}

	public void setAdvancePaid(BigDecimal advancePaid) {
		this.advancePaid = advancePaid;
	}

	public void setBalanceDue(BigDecimal balanceDue) {
		this.balanceDue = balanceDue;
	}

	public void setPaymentMethod(String paymentMethod) {
		this.paymentMethod = paymentMethod;
	}

	public void setPaymentNotes(String paymentNotes) {
		this.paymentNotes = paymentNotes;
	}

	public String getTermsConditions() { return termsConditions; }
	public void setTermsConditions(String termsConditions) { this.termsConditions = termsConditions; }

	public void setStatus(ProformaStatus status) {
		this.status = status;
	}

	public void setRevisionNo(Integer revisionNo) {
		this.revisionNo = revisionNo;
	}

	public void setItems(List<ProformaItemResponse> items) {
		this.items = items;
	}

    public BranchInfo getBranch() { return branch; }
    public void setBranch(BranchInfo branch) { this.branch = branch; }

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

    /** The level the document priced at (Pricing Phase 2.1). */
    private Long priceLevelId;
    private String priceLevelName;
    private String priceLevelSource;

    public Long getPriceLevelId() { return priceLevelId; }
    public void setPriceLevelId(Long v) { this.priceLevelId = v; }
    public String getPriceLevelName() { return priceLevelName; }
    public void setPriceLevelName(String v) { this.priceLevelName = v; }
    public String getPriceLevelSource() { return priceLevelSource; }
    public void setPriceLevelSource(String v) { this.priceLevelSource = v; }
}
