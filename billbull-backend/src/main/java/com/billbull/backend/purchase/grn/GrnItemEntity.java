package com.billbull.backend.purchase.grn;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;

import com.billbull.backend.common.BaseEntity;
import com.billbull.backend.inventory.product.Product;

import jakarta.persistence.*;

@Entity
@Table(name = "grn_items")
public class GrnItemEntity extends BaseEntity {

	@ManyToOne(fetch = FetchType.LAZY)
	@JoinColumn(name = "grn_id", nullable = false)
	private GrnEntity grn;

	private String productCode;
	private String productName;
	private String barcode;
	private String uom;

	private Integer lpoQty;
	private Integer receivedQty;
	private Integer acceptedQty;
	private Integer rejectedQty;

	private BigDecimal unitCost;
	private BigDecimal netCost;
	private BigDecimal lineTotal;
	private BigDecimal discountPercent;
	private BigDecimal taxAmount;
	private BigDecimal purchaseTax;
	private Integer focQty;
	private String focUnit;
	private String remarks;

	private boolean batchManaged;

	@OneToMany(mappedBy = "grnItem", cascade = CascadeType.ALL, orphanRemoval = true)
	private List<GrnItemSerial> serials = new ArrayList<>();

	/** Batch/expiry lots captured at receiving; consumed when the GRN posts stock. */
	@OneToMany(mappedBy = "grnItem", cascade = CascadeType.ALL, orphanRemoval = true)
	private List<GrnItemBatch> batchLots = new ArrayList<>();

	@ManyToOne(fetch = FetchType.LAZY)
	@JoinColumn(name = "product_id", nullable = false)
	private Product product;

	/**
	 * Before posting: the bin the user picked for this line (null = automatic, see
	 * ReceivingLocationService). After posting: the bin the stock actually went to. Flyway V157.
	 */
	@ManyToOne(fetch = FetchType.LAZY)
	@JoinColumn(name = "bin_id")
	private com.billbull.backend.inventory.warehouse.Bin bin;

	/** LineLocationSource name; MANUAL before posting when {@link #bin} was picked by the user. */
	@Column(name = "bin_source", length = 20)
	private String binSource;

	public com.billbull.backend.inventory.warehouse.Bin getBin() {
		return bin;
	}

	public void setBin(com.billbull.backend.inventory.warehouse.Bin bin) {
		this.bin = bin;
	}

	public String getBinSource() {
		return binSource;
	}

	public void setBinSource(String binSource) {
		this.binSource = binSource;
	}

	public Integer getReceivedQty() {
		return receivedQty;
	}

	public Product getProduct() {
		return product;
	}

	public GrnEntity getGrn() {
		return grn;
	}

	public void setGrn(GrnEntity grn) {
		this.grn = grn;
	}

	public String getProductCode() {
		return productCode;
	}

	public void setProductCode(String productCode) {
		this.productCode = productCode;
	}

	public String getProductName() {
		return productName;
	}

	public void setProductName(String productName) {
		this.productName = productName;
	}

	public String getBarcode() {
		return barcode;
	}

	public void setBarcode(String barcode) {
		this.barcode = barcode;
	}

	public String getUom() {
		return uom;
	}

	public void setUom(String uom) {
		this.uom = uom;
	}

	public Integer getLpoQty() {
		return lpoQty;
	}

	public void setLpoQty(Integer lpoQty) {
		this.lpoQty = lpoQty;
	}

	public Integer getAcceptedQty() {
		return acceptedQty;
	}

	public void setAcceptedQty(Integer acceptedQty) {
		this.acceptedQty = acceptedQty;
	}

	public Integer getRejectedQty() {
		return rejectedQty;
	}

	public void setRejectedQty(Integer rejectedQty) {
		this.rejectedQty = rejectedQty;
	}

	public BigDecimal getUnitCost() {
		return unitCost;
	}

	public void setUnitCost(BigDecimal unitCost) {
		this.unitCost = unitCost;
	}

	public BigDecimal getNetCost() {
		return netCost;
	}

	public void setNetCost(BigDecimal netCost) {
		this.netCost = netCost;
	}

	public BigDecimal getLineTotal() {
		return lineTotal;
	}

	public void setLineTotal(BigDecimal lineTotal) {
		this.lineTotal = lineTotal;
	}

	public BigDecimal getDiscountPercent() {
		return discountPercent;
	}

	public void setDiscountPercent(BigDecimal discountPercent) {
		this.discountPercent = discountPercent;
	}

	public BigDecimal getTaxAmount() {
		return taxAmount;
	}

	public void setTaxAmount(BigDecimal taxAmount) {
		this.taxAmount = taxAmount;
	}

	public BigDecimal getPurchaseTax() {
		return purchaseTax;
	}

	public void setPurchaseTax(BigDecimal purchaseTax) {
		this.purchaseTax = purchaseTax;
	}

	public boolean isBatchManaged() {
		return batchManaged;
	}

	public void setBatchManaged(boolean batchManaged) {
		this.batchManaged = batchManaged;
	}

	public void setReceivedQty(Integer receivedQty) {
		this.receivedQty = receivedQty;
	}

	public void setProduct(Product product) {
		this.product = product;
	}

	public Integer getFocQty() {
		return focQty;
	}

	public void setFocQty(Integer focQty) {
		this.focQty = focQty;
	}

	public String getFocUnit() {
		return focUnit;
	}

	public void setFocUnit(String focUnit) {
		this.focUnit = focUnit;
	}

	public String getRemarks() {
		return remarks;
	}

	public void setRemarks(String remarks) {
		this.remarks = remarks;
	}

	public List<GrnItemSerial> getSerials() {
		return serials;
	}

	public void setSerials(List<GrnItemSerial> serials) {
		this.serials = serials;
	}

	public List<GrnItemBatch> getBatchLots() {
		return batchLots;
	}

	public void setBatchLots(List<GrnItemBatch> batchLots) {
		this.batchLots = batchLots;
	}
}
