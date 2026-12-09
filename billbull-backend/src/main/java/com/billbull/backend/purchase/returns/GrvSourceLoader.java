package com.billbull.backend.purchase.returns;

import com.billbull.backend.inventory.batch.BatchMaster;
import com.billbull.backend.inventory.batch.PurchaseBatchCreationService;
import com.billbull.backend.inventory.product.Product;
import com.billbull.backend.inventory.product.ProductPackingRepository;
import com.billbull.backend.inventory.product.ProductRepository;
import com.billbull.backend.inventory.warehouse.Bin;
import com.billbull.backend.purchase.batch.PurchaseBatchLotService;
import com.billbull.backend.purchase.grn.GrnEntity;
import com.billbull.backend.purchase.grn.GrnItemEntity;
import com.billbull.backend.purchase.grn.GrnItemSerial;
import com.billbull.backend.purchase.grn.GrnRepository;
import com.billbull.backend.purchase.grn.GrnStatus;
import com.billbull.backend.purchase.invoice.InvoiceStatus;
import com.billbull.backend.purchase.invoice.PurchaseInvoice;
import com.billbull.backend.purchase.invoice.PurchaseInvoiceItem;
import com.billbull.backend.purchase.invoice.PurchaseInvoiceItemSerial;
import com.billbull.backend.purchase.invoice.PurchaseInvoiceRepository;
import com.billbull.backend.purchase.stockmovement.StockMovement;
import com.billbull.backend.purchase.stockmovement.StockSourceType;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;

/**
 * Reads a GRV source document — a posted GRN or a posted stock-receiving purchase invoice — into
 * one shape: what each line put into stock, in which unit, at what carrying cost and tax rate,
 * into which bin, under which serials and batches. Everything downstream (eligibility, caps,
 * stock allocation, valuation) works on this model and never on the two source entities.
 */
@Component
public class GrvSourceLoader {

    private static final int MONEY_SCALE = 2;
    private static final int COST_SCALE = 6;

    private final GrnRepository grnRepository;
    private final PurchaseInvoiceRepository invoiceRepository;
    private final ProductRepository productRepository;
    private final ProductPackingRepository packingRepository;
    private final PurchaseBatchLotService batchLotService;
    private final PurchaseBatchCreationService batchCreationService;
    private final PurchaseReturnRepository returnRepository;

    public GrvSourceLoader(GrnRepository grnRepository,
                           PurchaseInvoiceRepository invoiceRepository,
                           ProductRepository productRepository,
                           ProductPackingRepository packingRepository,
                           PurchaseBatchLotService batchLotService,
                           PurchaseBatchCreationService batchCreationService,
                           PurchaseReturnRepository returnRepository) {
        this.grnRepository = grnRepository;
        this.invoiceRepository = invoiceRepository;
        this.productRepository = productRepository;
        this.packingRepository = packingRepository;
        this.batchLotService = batchLotService;
        this.batchCreationService = batchCreationService;
        this.returnRepository = returnRepository;
    }

    /** Loads and validates the source; throws IllegalStateException when goods cannot go back against it. */
    public GrvSource load(GrvSourceType type, Long sourceId) {
        if (type == null || sourceId == null) {
            throw new IllegalArgumentException("Choose the GRN or purchase invoice the goods were received on.");
        }
        return switch (type) {
            case GRN -> fromGrn(grnRepository.findById(sourceId)
                    .orElseThrow(() -> new IllegalArgumentException("GRN not found: " + sourceId)));
            case PURCHASE_INVOICE -> fromInvoice(invoiceRepository.findById(sourceId)
                    .orElseThrow(() -> new IllegalArgumentException("Purchase invoice not found: " + sourceId)));
        };
    }

    // ------------------------------------------------------------------ GRN

    GrvSource fromGrn(GrnEntity grn) {
        if (!grn.isStockPosted() || grn.getStatus() != GrnStatus.POSTED) {
            throw new IllegalStateException("GRN " + grn.getGrnNo() + " is "
                    + (grn.getStatus() != null ? grn.getStatus().name().replace('_', ' ').toLowerCase() : "not posted")
                    + ". Goods can only be returned against a posted GRN.");
        }
        GrvSource s = new GrvSource();
        s.type = GrvSourceType.GRN;
        s.id = grn.getId();
        s.number = grn.getGrnNo();
        s.date = grn.getGrnDate();
        s.vendorId = grn.getVendorId();
        s.vendorName = grn.getVendorName();
        s.vendorInvoiceNo = grn.getVendorInvoiceNo();
        s.lpoNumber = grn.getLpoNumber();
        s.branchId = grn.getBranchId();
        s.branchName = grn.getBranchName();
        s.branch = grn.getBranchEntity();
        s.warehouseId = grn.getWarehouse() != null ? grn.getWarehouse().getId() : null;
        s.warehouseName = grn.getWarehouse() != null ? grn.getWarehouse().getName() : null;
        s.value = grn.getGrandTotal();

        List<PurchaseInvoice> posted = returnRepository.findPostedInvoicesForGrn(grn.getId());
        if (!posted.isEmpty()) {
            s.invoiced = true;
            s.invoiceId = posted.get(0).getId();
            s.invoiceNumber = posted.get(0).getInvoiceNumber();
        }

        List<StockMovement> inbound = returnRepository.findInboundMovementsForSource(StockSourceType.GRN, grn.getId());
        Bin headerBin = grn.getBin();
        for (GrnItemEntity item : grn.getItems()) {
            Product product = item.getProduct();
            if (product == null) continue;
            int accepted = nz(item.getAcceptedQty());
            int foc = nz(item.getFocQty());
            if (accepted <= 0 && foc <= 0) continue; // rejected-only lines never entered stock

            GrvSourceLine l = new GrvSourceLine();
            l.sourceLineId = item.getId();
            l.product = product;
            l.productId = product.getId();
            l.itemCode = item.getProductCode() != null ? item.getProductCode() : product.getCode();
            l.itemName = item.getProductName() != null ? item.getProductName() : product.getName();
            l.uom = item.getUom();
            l.conversion = conversion(product.getId(), item.getUom());
            boolean focSameUnit = sameUnit(item.getFocUnit(), item.getUom());
            l.paidQty = BigDecimal.valueOf(accepted);
            l.receivedQty = BigDecimal.valueOf(accepted + (focSameUnit ? foc : 0));
            l.receivedBase = toBase(product.getId(), item.getUom(), accepted)
                    + toBase(product.getId(), item.getFocUnit(), foc);

            BigDecimal value = item.getLineTotal() != null ? item.getLineTotal()
                    : (item.getNetCost() != null ? item.getNetCost() : nzd(item.getUnitCost()))
                            .multiply(BigDecimal.valueOf(accepted));
            l.lineValueExVat = value;
            l.netUnitCost = item.getNetCost() != null ? item.getNetCost()
                    : (accepted > 0 ? value.divide(BigDecimal.valueOf(accepted), 4, RoundingMode.HALF_UP)
                            : nzd(item.getUnitCost()));
            l.taxRate = item.getPurchaseTax() != null ? item.getPurchaseTax()
                    : impliedRate(item.getTaxAmount(), value);
            l.carryingCostPerBase = l.receivedBase > 0
                    ? value.divide(BigDecimal.valueOf(l.receivedBase), COST_SCALE, RoundingMode.HALF_UP)
                    : BigDecimal.ZERO;

            Bin bin = item.getBin() != null ? item.getBin() : headerBin;
            l.sourceBinId = bin != null ? bin.getId() : null;
            l.serialTracked = product.isSerial();
            l.lotTracked = !l.serialTracked && batchLotService.isLotTracked(product);
            if (item.getSerials() != null) {
                for (GrnItemSerial serial : item.getSerials()) {
                    if (serial.getSerialNumber() != null) l.receivedSerials.add(serial.getSerialNumber().trim());
                }
            }
            if (l.lotTracked) {
                for (BatchMaster b : batchCreationService.findForGrnLine(grn.getId(), item.getId())) {
                    if (b.getBatchNumber() != null) l.receivedBatches.add(b.getBatchNumber());
                }
                if (l.receivedBatches.isEmpty()) addMovementBatches(l, inbound);
            }
            s.lines.add(l);
        }
        return s;
    }

    // ------------------------------------------------------------------ Purchase invoice

    GrvSource fromInvoice(PurchaseInvoice inv) {
        if ("AGAINST_GRN".equalsIgnoreCase(inv.getSourceType())) {
            throw new IllegalStateException("Invoice " + inv.getInvoiceNumber() + " was raised against GRN "
                    + inv.getGrnNo() + ", which is where its goods were received. Return them against that GRN.");
        }
        if (inv.getStatus() != InvoiceStatus.POSTED) {
            throw new IllegalStateException("Invoice " + inv.getInvoiceNumber() + " is "
                    + (inv.getStatus() != null ? inv.getStatus().name().replace('_', ' ').toLowerCase() : "not posted")
                    + ". Goods can only be returned against a posted invoice.");
        }
        GrvSource s = new GrvSource();
        s.type = GrvSourceType.PURCHASE_INVOICE;
        s.id = inv.getId();
        s.number = inv.getInvoiceNumber();
        s.date = inv.getInvoiceDate();
        s.vendorId = inv.getVendorId();
        s.vendorName = inv.getVendorName();
        s.vendorInvoiceNo = inv.getVendorInvoiceNo();
        s.branchId = inv.getBranchId();
        s.branchName = inv.getBranchName();
        s.branch = inv.getBranchEntity();
        s.warehouseId = inv.getWarehouse() != null ? inv.getWarehouse().getId() : null;
        s.warehouseName = inv.getWarehouse() != null ? inv.getWarehouse().getName() : inv.getWarehouseName();
        s.value = inv.getGrandTotal();
        s.invoiced = true;
        s.invoiceId = inv.getId();
        s.invoiceNumber = inv.getInvoiceNumber();

        List<StockMovement> inbound = returnRepository.findInboundMovementsForSource(
                StockSourceType.DIRECT_PURCHASE, inv.getId());
        Bin headerBin = inv.getBin();
        for (PurchaseInvoiceItem item : inv.getItems()) {
            if (item.getItemCode() == null) continue;
            Product product = productRepository.findByCodeAndIsActiveTrue(item.getItemCode()).orElse(null);
            if (product == null) continue;
            int qty = nz(item.getQty());
            int foc = nz(item.getFocQty());
            if (qty <= 0 && foc <= 0) continue;

            GrvSourceLine l = new GrvSourceLine();
            l.sourceLineId = item.getId();
            l.product = product;
            l.productId = product.getId();
            l.itemCode = item.getItemCode();
            l.itemName = item.getItemName() != null ? item.getItemName() : product.getName();
            l.uom = item.getUom();
            l.conversion = conversion(product.getId(), item.getUom());
            boolean focSameUnit = sameUnit(item.getFocUnit(), item.getUom());
            l.paidQty = BigDecimal.valueOf(qty);
            l.receivedQty = BigDecimal.valueOf(qty + (focSameUnit ? foc : 0));
            l.receivedBase = toBase(product.getId(), item.getUom(), qty)
                    + toBase(product.getId(), item.getFocUnit(), foc);

            // Invoice line totals include VAT; the stock value is the ex-VAT amount.
            BigDecimal value;
            if (item.getLineTotal() != null && item.getTaxAmount() != null) {
                value = item.getLineTotal().subtract(item.getTaxAmount());
            } else {
                BigDecimal gross = nzd(item.getUnitCost()).multiply(BigDecimal.valueOf(qty));
                BigDecimal discount = item.getDiscountAmount() != null ? item.getDiscountAmount()
                        : gross.multiply(nzd(item.getDiscountPercent())).divide(BigDecimal.valueOf(100), MONEY_SCALE, RoundingMode.HALF_UP);
                value = gross.subtract(discount);
            }
            value = value.max(BigDecimal.ZERO);
            l.lineValueExVat = value;
            l.netUnitCost = qty > 0 ? value.divide(BigDecimal.valueOf(qty), 4, RoundingMode.HALF_UP) : nzd(item.getUnitCost());
            l.taxRate = item.getTaxPercent() != null ? item.getTaxPercent() : impliedRate(item.getTaxAmount(), value);
            l.carryingCostPerBase = l.receivedBase > 0
                    ? value.divide(BigDecimal.valueOf(l.receivedBase), COST_SCALE, RoundingMode.HALF_UP)
                    : BigDecimal.ZERO;

            Bin bin = item.getBin() != null ? item.getBin() : headerBin;
            l.sourceBinId = bin != null ? bin.getId() : null;
            l.serialTracked = product.isSerial();
            l.lotTracked = !l.serialTracked && batchLotService.isLotTracked(product);
            if (item.getSerials() != null) {
                for (PurchaseInvoiceItemSerial serial : item.getSerials()) {
                    if (serial.getSerialNumber() != null) l.receivedSerials.add(serial.getSerialNumber().trim());
                }
            }
            if (l.lotTracked) {
                for (BatchMaster b : batchCreationService.findForPurchaseInvoiceLine(inv.getId(), item.getId())) {
                    if (b.getBatchNumber() != null) l.receivedBatches.add(b.getBatchNumber());
                }
                if (l.receivedBatches.isEmpty()) addMovementBatches(l, inbound);
            }
            s.lines.add(l);
        }
        return s;
    }

    // ------------------------------------------------------------------ helpers

    private static void addMovementBatches(GrvSourceLine l, List<StockMovement> inbound) {
        for (StockMovement m : inbound) {
            if (Objects.equals(m.getProductId(), l.productId) && m.getBatchNumber() != null) {
                l.receivedBatches.add(m.getBatchNumber());
            }
        }
    }

    /** Base units per one {@code unitName}; 1 when the unit is the base unit or unknown. */
    BigDecimal conversion(Long productId, String unitName) {
        if (unitName == null || unitName.isBlank()) return BigDecimal.ONE;
        return packingRepository.findByProductId(productId).stream()
                .filter(p -> p.getUnit() != null && unitName.equalsIgnoreCase(p.getUnit().getName()))
                .findFirst()
                .map(p -> p.getConversion() != null && p.getConversion().signum() > 0 ? p.getConversion() : BigDecimal.ONE)
                .orElse(BigDecimal.ONE);
    }

    /** Same rounding the GRN and invoice postings use, so base quantities always agree with stock. */
    int toBase(Long productId, String unitName, int qty) {
        if (qty <= 0) return Math.max(qty, 0);
        return BigDecimal.valueOf(qty).multiply(conversion(productId, unitName))
                .setScale(0, RoundingMode.HALF_UP).intValue();
    }

    private static boolean sameUnit(String focUnit, String uom) {
        return focUnit == null || focUnit.isBlank() || focUnit.equalsIgnoreCase(uom != null ? uom : "");
    }

    private static BigDecimal impliedRate(BigDecimal tax, BigDecimal base) {
        if (tax == null || base == null || base.signum() == 0) return BigDecimal.ZERO;
        return tax.multiply(BigDecimal.valueOf(100)).divide(base, 2, RoundingMode.HALF_UP);
    }

    private static int nz(Integer v) { return v != null ? v : 0; }
    private static BigDecimal nzd(BigDecimal v) { return v != null ? v : BigDecimal.ZERO; }

    // ------------------------------------------------------------------ model

    /** A source document as the GRV sees it. */
    public static class GrvSource {
        public GrvSourceType type;
        public Long id;
        public String number;
        public LocalDate date;
        public Long vendorId;
        public String vendorName;
        public String vendorInvoiceNo;
        public String lpoNumber;
        public Long branchId;
        public String branchName;
        public com.billbull.backend.settings.branch.Branch branch;
        public Long warehouseId;
        public String warehouseName;
        public BigDecimal value;
        public boolean invoiced;
        public Long invoiceId;
        public String invoiceNumber;
        public final List<GrvSourceLine> lines = new ArrayList<>();

        public GrvSourceLine line(Long sourceLineId) {
            return lines.stream().filter(l -> Objects.equals(l.sourceLineId, sourceLineId)).findFirst().orElse(null);
        }

        public GrvSettlementMode settlementMode() {
            return invoiced ? GrvSettlementMode.DEBIT_NOTE : GrvSettlementMode.GRN_CLEARING;
        }
    }

    /** One received line of a source document. Quantities without "Base" are in {@link #uom}. */
    public static class GrvSourceLine {
        public Long sourceLineId;
        public Product product;
        public Long productId;
        public String itemCode;
        public String itemName;
        public String uom;
        public BigDecimal conversion = BigDecimal.ONE;
        /** Paid quantity (excludes free goods). */
        public BigDecimal paidQty = BigDecimal.ZERO;
        /** Paid + free goods in the same unit: the most that can go back on this line. */
        public BigDecimal receivedQty = BigDecimal.ZERO;
        public int receivedBase;
        public BigDecimal lineValueExVat = BigDecimal.ZERO;
        /** What the vendor charged per {@link #uom}, ex-VAT, after discount. */
        public BigDecimal netUnitCost = BigDecimal.ZERO;
        public BigDecimal taxRate = BigDecimal.ZERO;
        /** Inventory value per base unit as received (free goods spread the value). */
        public BigDecimal carryingCostPerBase = BigDecimal.ZERO;
        public Long sourceBinId;
        public boolean serialTracked;
        public boolean lotTracked;
        public final Set<String> receivedSerials = new LinkedHashSet<>();
        public final Set<String> receivedBatches = new LinkedHashSet<>();
    }
}
