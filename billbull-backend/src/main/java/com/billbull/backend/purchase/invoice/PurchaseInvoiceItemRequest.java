package com.billbull.backend.purchase.invoice;

import lombok.Data;
import java.math.BigDecimal;
import java.util.List;

import com.billbull.backend.purchase.batch.PurchaseBatchLotDraft;
import com.billbull.backend.purchase.serial.PurchaseSerialDraft;

@Data
public class PurchaseInvoiceItemRequest {

    private String itemCode;
    private String itemName;
    private String barcode;
    private String uom;

    private Integer qty;
    private Integer focQty;
    private String focUnit;

    private BigDecimal unitCost;

    private BigDecimal discountPercent;
    private BigDecimal taxPercent;

    // frontend-calculated, backend re-validates
    private BigDecimal discountAmount;
    private BigDecimal taxAmount;
    private BigDecimal lineTotal;

    private String warehouseName;
    private String remarks;
    private List<PurchaseSerialDraft> serials;
    /** Batch/expiry lots for this line; one entry per distinct batch + expiry combination. */
    private List<PurchaseBatchLotDraft> batchLots;

	public String getItemCode() {
		return itemCode;
	}

	public void setItemCode(String itemCode) {
		this.itemCode = itemCode;
	}

	public String getItemName() {
		return itemName;
	}

	public void setItemName(String itemName) {
		this.itemName = itemName;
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

	public Integer getQty() {
		return qty;
	}

	public void setQty(Integer qty) {
		this.qty = qty;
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

	public BigDecimal getUnitCost() {
		return unitCost;
	}

	public void setUnitCost(BigDecimal unitCost) {
		this.unitCost = unitCost;
	}

	public BigDecimal getDiscountPercent() {
		return discountPercent;
	}

	public void setDiscountPercent(BigDecimal discountPercent) {
		this.discountPercent = discountPercent;
	}

	public BigDecimal getTaxPercent() {
		return taxPercent;
	}

	public void setTaxPercent(BigDecimal taxPercent) {
		this.taxPercent = taxPercent;
	}

	public BigDecimal getDiscountAmount() {
		return discountAmount;
	}

	public void setDiscountAmount(BigDecimal discountAmount) {
		this.discountAmount = discountAmount;
	}

	public BigDecimal getTaxAmount() {
		return taxAmount;
	}

	public void setTaxAmount(BigDecimal taxAmount) {
		this.taxAmount = taxAmount;
	}

	public BigDecimal getLineTotal() {
		return lineTotal;
	}

	public void setLineTotal(BigDecimal lineTotal) {
		this.lineTotal = lineTotal;
	}

	public String getWarehouseName() {
		return warehouseName;
	}

	public void setWarehouseName(String warehouseName) {
		this.warehouseName = warehouseName;
	}

	public String getRemarks() {
		return remarks;
	}

	public void setRemarks(String remarks) {
		this.remarks = remarks;
	}

    public List<PurchaseSerialDraft> getSerials() {
        return serials;
    }

    public void setSerials(List<PurchaseSerialDraft> serials) {
        this.serials = serials;
    }

    public List<PurchaseBatchLotDraft> getBatchLots() {
        return batchLots;
    }

    public void setBatchLots(List<PurchaseBatchLotDraft> batchLots) {
        this.batchLots = batchLots;
    }

	/** Bin picked on this line; null = automatic (home bin / header / receiving). */
	private Long binId;

	public Long getBinId() {
		return binId;
	}

	public void setBinId(Long binId) {
		this.binId = binId;
	}
}
