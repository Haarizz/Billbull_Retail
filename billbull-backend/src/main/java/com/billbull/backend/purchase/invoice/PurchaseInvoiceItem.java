package com.billbull.backend.purchase.invoice;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;

import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;
import jakarta.persistence.OneToMany;

@Entity
@Table(name = "purchase_invoice_items")
public class PurchaseInvoiceItem {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    private String itemCode;
    private String itemName;
    private String barcode;
    private String uom;

    private Integer qty;
    private Integer focQty;
    private String focUnit;

    private BigDecimal unitCost;

    private BigDecimal discountPercent;
    private BigDecimal discountAmount;

    private BigDecimal taxPercent;
    private BigDecimal taxAmount;

    private BigDecimal lineTotal;

    private String warehouseName;
    private String remarks;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "invoice_id", nullable = false)
    private PurchaseInvoice invoice;

    @OneToMany(mappedBy = "invoiceItem", cascade = jakarta.persistence.CascadeType.ALL, orphanRemoval = true)
    private List<PurchaseInvoiceItemSerial> serials = new ArrayList<>();

    /** Batch/expiry lots captured on the line; drive BatchMaster generation for this invoice. */
    @OneToMany(mappedBy = "invoiceItem", cascade = jakarta.persistence.CascadeType.ALL, orphanRemoval = true)
    private List<PurchaseInvoiceItemBatch> batchLots = new ArrayList<>();

	public Long getId() {
		return id;
	}

	public void setId(Long id) {
		this.id = id;
	}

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

	public BigDecimal getDiscountAmount() {
		return discountAmount;
	}

	public void setDiscountAmount(BigDecimal discountAmount) {
		this.discountAmount = discountAmount;
	}

	public BigDecimal getTaxPercent() {
		return taxPercent;
	}

	public void setTaxPercent(BigDecimal taxPercent) {
		this.taxPercent = taxPercent;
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

	public PurchaseInvoice getInvoice() {
		return invoice;
	}

	public void setInvoice(PurchaseInvoice invoice) {
		this.invoice = invoice;
	}

    public List<PurchaseInvoiceItemSerial> getSerials() {
        return serials;
    }

    public void setSerials(List<PurchaseInvoiceItemSerial> serials) {
        this.serials = serials;
    }

    public List<PurchaseInvoiceItemBatch> getBatchLots() {
        return batchLots;
    }

    public void setBatchLots(List<PurchaseInvoiceItemBatch> batchLots) {
        this.batchLots = batchLots;
    }

    /**
     * Before approval: the bin the user picked for this line (null = automatic, see
     * ReceivingLocationService). After stock is posted: the bin the stock went to. Flyway V158.
     */
    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "bin_id")
    private com.billbull.backend.inventory.warehouse.Bin bin;

    /** LineLocationSource name; MANUAL before posting when {@link #bin} was picked by the user. */
    @jakarta.persistence.Column(name = "bin_source", length = 20)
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
}
