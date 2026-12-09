package com.billbull.backend.purchase.grn;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.cache.annotation.CacheEvict;
import org.springframework.cache.annotation.Caching;

import com.billbull.backend.inventory.batch.BatchMaster;
import com.billbull.backend.inventory.batch.PurchaseBatchCreationService;
import com.billbull.backend.purchase.batch.PurchaseBatchLotDraft;
import com.billbull.backend.inventory.product.Product;
import com.billbull.backend.inventory.product.ProductBarcodeRepository;
import com.billbull.backend.inventory.product.ProductPackingRepository;
import com.billbull.backend.inventory.product.ProductRepository;
import com.billbull.backend.inventory.serial.SerialMaster;
import com.billbull.backend.inventory.serial.SerialMasterRepository;
import com.billbull.backend.inventory.warehouse.Warehouse;
import com.billbull.backend.inventory.warehouse.WarehouseRepository;
import com.billbull.backend.inventory.warehouse.Bin;
import com.billbull.backend.inventory.warehouse.LineLocationSource;
import com.billbull.backend.inventory.warehouse.LocationControlMode;
import com.billbull.backend.inventory.warehouse.ReceivingLocationService.ResolvedLocation;
import com.billbull.backend.purchase.lpo.Lpo;
import com.billbull.backend.purchase.lpo.LpoRepository;
import com.billbull.backend.purchase.serial.PurchaseSerialDraft;
import com.billbull.backend.purchase.serial.PurchaseSerialService;

import com.billbull.backend.purchase.stockmovement.StockMovementService;
import com.billbull.backend.purchase.stockmovement.StockSourceType;

import com.billbull.backend.inventory.warehouse.BinRepository;
import com.billbull.backend.inventory.warehouse.ZoneRepository;
import com.billbull.backend.inventory.warehouse.LocatorRepository;
import com.billbull.backend.inventory.product.ProductMediaRepository;
import com.billbull.backend.settings.branch.Branch;
import com.billbull.backend.settings.branch.BranchAccessService;
import com.billbull.backend.util.DocumentOrderingUtil;

@Service
@Transactional
public class GrnService {

    private final StockMovementService stockMovementService;
    private final GrnRepository grnRepo;
    private final WarehouseRepository warehouseRepo;
    private final ProductRepository productRepo;
    private final LpoRepository lpoRepo;

    private final BinRepository binRepo;
    private final ZoneRepository zoneRepo;
    private final LocatorRepository locatorRepo;
    private final com.billbull.backend.purchase.invoice.PurchaseInvoiceRepository invoiceRepo;
    private final com.billbull.backend.financials.generalledger.postingengine.PostingEngineService postingEngineService;
    private final ProductMediaRepository productMediaRepo;
    private final ProductBarcodeRepository productBarcodeRepo;
    private final BranchAccessService branchAccessService;
    private final com.billbull.backend.common.ownership.OwnershipAccessService ownershipAccessService;
    private final ProductPackingRepository packingRepository;
    private final PurchaseBatchCreationService purchaseBatchCreationService;
    private final com.billbull.backend.purchase.batch.PurchaseBatchLotService purchaseBatchLotService;
    private final PurchaseSerialService purchaseSerialService;
    private final SerialMasterRepository serialMasterRepository;
    private final com.billbull.backend.notification.NotificationEventPublisher notifPublisher;
    private final com.billbull.backend.purchase.settings.PurchaseDocumentNumberingService documentNumberingService;
    private final com.billbull.backend.common.tax.PurchaseTaxResolutionService purchaseTaxResolutionService;
    private final com.billbull.backend.purchase.vendor.VendorValidationService vendorValidationService;
    private final com.billbull.backend.inventory.warehouse.ReceivingLocationService receivingLocationService;

    public GrnService(
            StockMovementService stockMovementService,
            GrnRepository grnRepo,
            WarehouseRepository warehouseRepo,
            ProductRepository productRepo,
            LpoRepository lpoRepo,
            BinRepository binRepo,
            ZoneRepository zoneRepo,
            LocatorRepository locatorRepo,
            com.billbull.backend.purchase.invoice.PurchaseInvoiceRepository invoiceRepo,
            com.billbull.backend.financials.generalledger.postingengine.PostingEngineService postingEngineService,
            ProductMediaRepository productMediaRepo,
            ProductBarcodeRepository productBarcodeRepo,
            BranchAccessService branchAccessService,
            com.billbull.backend.common.ownership.OwnershipAccessService ownershipAccessService,
            ProductPackingRepository packingRepository,
            PurchaseBatchCreationService purchaseBatchCreationService,
            com.billbull.backend.purchase.batch.PurchaseBatchLotService purchaseBatchLotService,
            PurchaseSerialService purchaseSerialService,
            SerialMasterRepository serialMasterRepository,
            com.billbull.backend.notification.NotificationEventPublisher notifPublisher,
            com.billbull.backend.purchase.settings.PurchaseDocumentNumberingService documentNumberingService,
            com.billbull.backend.common.tax.PurchaseTaxResolutionService purchaseTaxResolutionService,
            com.billbull.backend.purchase.vendor.VendorValidationService vendorValidationService,
            com.billbull.backend.inventory.warehouse.ReceivingLocationService receivingLocationService) {
        this.stockMovementService = stockMovementService;
        this.grnRepo = grnRepo;
        this.warehouseRepo = warehouseRepo;
        this.productRepo = productRepo;
        this.lpoRepo = lpoRepo;

        this.binRepo = binRepo;
        this.zoneRepo = zoneRepo;
        this.locatorRepo = locatorRepo;
        this.invoiceRepo = invoiceRepo;
        this.postingEngineService = postingEngineService;
        this.productMediaRepo = productMediaRepo;
        this.productBarcodeRepo = productBarcodeRepo;
        this.branchAccessService = branchAccessService;
        this.ownershipAccessService = ownershipAccessService;
        this.packingRepository = packingRepository;
        this.purchaseBatchCreationService = purchaseBatchCreationService;
        this.purchaseBatchLotService = purchaseBatchLotService;
        this.purchaseSerialService = purchaseSerialService;
        this.serialMasterRepository = serialMasterRepository;
        this.notifPublisher = notifPublisher;
        this.documentNumberingService = documentNumberingService;
        this.purchaseTaxResolutionService = purchaseTaxResolutionService;
        this.vendorValidationService = vendorValidationService;
        this.receivingLocationService = receivingLocationService;
    }

    /* ================= UOM CONVERSION HELPERS ================= */

    private int resolveBaseQty(Long productId, String unitName, int qty) {
        if (qty <= 0 || unitName == null || unitName.isBlank()) return qty;
        return packingRepository.findByProductId(productId).stream()
                .filter(p -> p.getUnit() != null && unitName.equalsIgnoreCase(p.getUnit().getName()))
                .findFirst()
                .map(p -> p.getConversion() != null
                        ? BigDecimal.valueOf(qty).multiply(p.getConversion())
                                .setScale(0, RoundingMode.HALF_UP).intValue()
                        : qty)
                .orElse(qty);
    }

    private BigDecimal resolveBaseUnitCost(Long productId, String unitName, BigDecimal uomCost) {
        if (uomCost == null || unitName == null || unitName.isBlank()) return uomCost;
        return packingRepository.findByProductId(productId).stream()
                .filter(p -> p.getUnit() != null && unitName.equalsIgnoreCase(p.getUnit().getName()))
                .findFirst()
                .map(p -> (p.getConversion() != null && p.getConversion().compareTo(BigDecimal.ZERO) > 0)
                        ? uomCost.divide(p.getConversion(), 4, RoundingMode.HALF_UP)
                        : uomCost)
                .orElse(uomCost);
    }

    /* ================= CREATE / UPDATE ================= */

    public GrnDetailResponse saveOrUpdate(Long id, GrnSaveRequest req) {
        vendorValidationService.validateVendorEligibleForPurchasing(req.vendorId());
        GrnEntity grn = (id == null)
                ? new GrnEntity()
                : grnRepo.findById(id)
                        .orElseThrow(() -> new RuntimeException("GRN not found"));

        if (id != null) {
            branchAccessService.assertTransactionBranchAccessible(grn.getBranchId(), "GRN");
            ownershipAccessService.assertCanAccessRecord(grn.getCreatedByUserId(), "GRN");
        }

        if (id != null && grn.isStockPosted()) {
            throw new IllegalStateException("Posted GRN cannot be edited");
        }

        grn.setGrnDate(req.date());
        grn.setVendorName(req.vendor());
        grn.setVendorId(req.vendorId());

        // 🔓 PARTIAL GRN SUPPORT: Removed "GRN already exists" check to allow multiple
        // GRNs per LPO.
        // The check for stock posting via Invoice remains relevant if strict flow is
        // needed,
        // but for now we trust the partial logic.
        if (id == null && req.lpo() != null && !req.lpo().isBlank()) {
            lpoRepo.findByLpoNumber(req.lpo().trim()).ifPresent(lpo -> {
                if (invoiceRepo.existsByLpoIdAndStockPostedTrue(lpo.getId())) {
                    throw new IllegalStateException(
                            "Stock for this LPO has already been posted via an Invoice. Cannot create GRN.");
                }
            });
        }

        Warehouse warehouse = warehouseRepo.findById(req.warehouseId())
                .orElseThrow(() -> new IllegalArgumentException("Invalid warehouse"));

        LocationControlMode locationMode = receivingLocationService.effectiveMode(warehouse);
        applyHeaderLocation(grn, req, warehouse, locationMode);

        grn.setPackageCount(req.packages());
        grn.setReceivedBy(req.receivedBy());
        grn.setCheckedBy(req.checkedBy());
        if (req.logistics() != null) {
            req.logistics().applyTo(grn);
        }

        // ✅ LINK SOURCE DOCUMENT (LPO or Direct Purchase)
        if (req.lpo() != null && !req.lpo().isBlank() && !req.lpo().equalsIgnoreCase("Manual")
                && !req.lpo().equalsIgnoreCase("(Link-Lost)")) {

            String refNum = req.lpo().trim();
            grn.setLpoNumber(refNum);

            // 1. Try LPO
            var lpoOpt = lpoRepo.findByLpoNumber(refNum);
            if (lpoOpt.isPresent()) {
                Lpo lpo = lpoOpt.get();
                branchAccessService.assertTransactionBranchAccessible(lpo.getBranchId(), "LPO");
                grn.setLpo(lpo);
                grn.setLpoNumber(lpo.getLpoNumber());
                grn.setSourceType(GrnSourceType.SYSTEM_AUTO);
                grn.setReferenceId(lpo.getId());
            } else {
                // 2. Try Direct Purchase - REMOVED
                // var dpOpt = dpRepo.findByDpNumber(req.lpo()); ...
                {
                    // Document not found. If this is a NEW GRN, it's manual with a ref number.
                    if (id == null) {
                        grn.setSourceType(GrnSourceType.MANUAL);
                        grn.setLpo(null);
                        // grn.setLpoNumber already set above
                    }
                }
            }
        } else if (req.lpo() == null || req.lpo().isBlank()) {
            // Explicitly clearing the reference only if the input is empty
            grn.setSourceType(GrnSourceType.MANUAL);
            grn.setReferenceId(null);
            grn.setLpo(null);
            grn.setLpoNumber(null);
        }
        // If req.lpo() is "Manual" or "(Link-Lost)", we preserve the existing state.

        if (id == null) {
            grn.setGrnNo(generateGrnNo());
            grn.setStatus(GrnStatus.DRAFT);
            grn.setQcStatus(QcStatus.NOT_STARTED);
            grn.setStockPosted(false);
        }

        Branch resolvedBranch = resolveBranchForGrn(grn);
        if (resolvedBranch != null) {
            branchAccessService.assertWarehouseMatchesBranch(warehouse, resolvedBranch.getId(), "GRN");
            grn.setBranchId(resolvedBranch.getId());
            grn.setBranchName(resolvedBranch.getName());
            grn.setBranchCode(resolvedBranch.getCode());
        } else {
            grn.setBranchId(null);
            grn.setBranchName(null);
            grn.setBranchCode(null);
        }
        grn.setWarehouse(warehouse);

        grn.getItems().clear();

        BigDecimal subtotal = BigDecimal.ZERO;
        Set<String> documentSerials = new HashSet<>();

        for (GrnItemRequest i : req.items()) {

            Product product = productRepo.findById(i.productId())
                    .orElseThrow(() -> new IllegalArgumentException("Invalid product ID"));

            if (i.received() == null || i.received() < 0) {
                throw new IllegalStateException("Received quantity invalid");
            }

            if (i.accepted() == null || i.accepted() < 0 || i.accepted() > i.received()) {
                throw new IllegalStateException("Accepted quantity invalid");
            }

            GrnItemEntity item = new GrnItemEntity();
            item.setGrn(grn);
            item.setProduct(product);

            item.setProductCode(i.code());
            item.setProductName(i.name());
            item.setBarcode(i.barcode());
            item.setUom(i.uom());

            item.setLpoQty(i.lpoQty());
            item.setReceivedQty(i.received());
            item.setAcceptedQty(i.accepted());
            item.setRejectedQty(i.received() - i.accepted());

            item.setUnitCost(i.unitCost());
            item.setNetCost(i.netCost());
            item.setLineTotal(i.total());
            item.setDiscountPercent(i.discountPercent() != null ? i.discountPercent() : BigDecimal.ZERO);
            item.setTaxAmount(i.taxAmt());
            item.setPurchaseTax(i.purchaseTax());
            // Derived from product configuration, not the client flag: an expiry-controlled product
            // is lot-tracked even when the caller did not tick "batch".
            item.setBatchManaged(purchaseBatchLotService.isLotTracked(product));
            item.setFocQty(i.focQty());
            item.setFocUnit(i.focUnit());
            item.setRemarks(i.remarks());
            // Only an explicit pick is stored before posting; automatic lines are resolved at
            // post time so a later change to the product's home bin is still honoured.
            Bin pickedBin = locationMode == LocationControlMode.WAREHOUSE_ONLY
                    ? null
                    : receivingLocationService.requireBinInWarehouse(
                            i.binId(), warehouse, "GRN line " + i.code());
            item.setBin(pickedBin);
            item.setBinSource(pickedBin != null ? LineLocationSource.MANUAL.name() : null);
            syncItemSerials(item, i.serials(), documentSerials, grn.getGrnNo());
            syncItemBatchLots(item, product, i.batchLots(), grn.getGrnNo());

            subtotal = subtotal.add(i.total());
            grn.getItems().add(item);
        }

        grn.setSubtotal(subtotal);

        BigDecimal tax = grn.getItems().stream()
                .map(item -> {
                    BigDecimal lineTotal = item.getLineTotal() != null ? item.getLineTotal() : BigDecimal.ZERO;
                    if (item.getTaxAmount() != null) {
                        return item.getTaxAmount();
                    }
                    BigDecimal taxPercent = item.getPurchaseTax() != null
                            ? item.getPurchaseTax()
                            : purchaseTaxResolutionService.resolvePurchaseTaxRateForProduct(item.getProduct(), grn.getBranchId());
                    return lineTotal.multiply(taxPercent).divide(BigDecimal.valueOf(100), 2, RoundingMode.HALF_UP);
                })
                .reduce(BigDecimal.ZERO, BigDecimal::add)
                .setScale(2, RoundingMode.HALF_UP);

        grn.setTaxAmount(tax);
        grn.setGrandTotal(subtotal.add(tax));

        return mapDetail(grnRepo.save(grn));
    }

    /* ================= READ ================= */
    private String getDocRef(GrnEntity g) {
        // 1. Prefer join field if available (for LPOs)
        if (g.getLpo() != null) {
            return g.getLpo().getLpoNumber();
        }

        // 2. Handle Direct Purchases - REMOVED

        // 3. Fallback to lpoNumber field (stores LPO number or DP number or Manual Ref)
        // Ensure we don't return generic labels if we have a real referenceId or
        // something else
        if (g.getLpoNumber() != null && !g.getLpoNumber().isBlank() &&
                !g.getLpoNumber().equalsIgnoreCase("Manual") &&
                !g.getLpoNumber().equalsIgnoreCase("(Link-Lost)")) {
            return g.getLpoNumber();
        }

        // 4. Ultimate fallback
        return (g.getSourceType() == GrnSourceType.MANUAL) ? "Manual" : "(Link-Lost)";
    }

    @Transactional(readOnly = true)
    public List<GrnListResponse> list() {
        List<GrnEntity> grns = new ArrayList<>(
                ownershipAccessService.filterOwned(
                        branchAccessService.filterBranchScoped(grnRepo.findAll(), GrnEntity::getBranchId),
                        GrnEntity::getCreatedByUserId));
        DocumentOrderingUtil.sortByDocumentNumberAndDateDesc(
                grns,
                GrnEntity::getGrnDate,
                GrnEntity::getGrnNo,
                GrnEntity::getId);

        return grns.stream().map(g -> {
            return new GrnListResponse(
                    g.getId(),
                    g.getGrnNo(),
                    g.getGrnDate(),
                    g.getVendorId(),
                    g.getVendorName(),
                    getDocRef(g),
                    g.getWarehouse() != null ? g.getWarehouse().getName() : null,
                    g.getPackageCount(),
                    g.getGrandTotal(),
                    g.getQcStatus().name(),
                    "Not Invoiced",
                    g.isStockPosted(),
                    g.getStatus().name(),
                    g.getReferenceId(),
                    g.getSourceType() != null ? g.getSourceType().name() : null,
                    g.getBranchId(),
                    g.getBranchName(),
                    g.getBranchCode());
        }).toList();
    }

    @Transactional(readOnly = true)
    public GrnDetailResponse get(Long id) {
        GrnEntity grn = getScopedGrn(id);
        return mapDetail(grn);
    }

    /* ================= DELETE ================= */

    public void delete(Long id) {

        GrnEntity grn = getScopedGrn(id);

        if (grn.isStockPosted()) {
            throw new IllegalStateException("Cannot delete posted GRN");
        }

        grnRepo.delete(grn);
    }

    /* ================= QC FLOW ================= */

    public void submitQc(Long id) {
        GrnEntity grn = getScopedGrn(id);
        vendorValidationService.validateVendorEligibleForPurchasing(grn.getVendorId());

        if (grn.getStatus() != GrnStatus.DRAFT) {
            throw new IllegalStateException("Only DRAFT GRN can be submitted for QC");
        }

        // Only the legacy BIN_DIRECT mode needs a header bin. BIN_MANAGED places each line
        // itself (home bin, else RECEIVING) and WAREHOUSE_ONLY does not use bins at all.
        if (receivingLocationService.effectiveMode(grn.getWarehouse()) == LocationControlMode.BIN_DIRECT) {
            assertHeaderBinPresent(grn, "submitting GRN for QC");
        }

        grn.setStatus(GrnStatus.QC_PENDING);
        grn.setQcStatus(QcStatus.IN_PROGRESS);
        grn.setQcSubmittedAt(java.time.LocalDateTime.now());
        grn.setQcSubmittedBy(currentUsername());
        // A fresh submission starts a fresh decision.
        grn.setQcDecidedAt(null);
        grn.setQcDecidedBy(null);
        grn.setQcRemarks(null);
        grn.setQcRejected(null);
    }

    public void approveQc(Long id) {
        approveQc(id, null);
    }

    /** QC approval: QC_PENDING -> QC_COMPLETED, stamped with the approver and optional remarks. */
    public void approveQc(Long id, String remarks) {
        GrnEntity grn = getScopedGrn(id);
        vendorValidationService.validateVendorEligibleForPurchasing(grn.getVendorId());

        if (grn.getQcStatus() != QcStatus.IN_PROGRESS) {
            throw new IllegalStateException("QC not in progress");
        }

        grn.setStatus(GrnStatus.QC_COMPLETED);
        grn.setQcStatus(QcStatus.COMPLETED);
        grn.setQcDecidedAt(java.time.LocalDateTime.now());
        grn.setQcDecidedBy(currentUsername());
        grn.setQcRemarks(blankToNull(remarks));
        grn.setQcRejected(false);
    }

    /**
     * QC rejection: QC_PENDING -> DRAFT so the receiver can correct quantities and resubmit.
     * Nothing has been posted at this point, so no stock or ledger effect. A reason is required.
     */
    public void rejectQc(Long id, String remarks) {
        GrnEntity grn = getScopedGrn(id);

        if (grn.getStatus() != GrnStatus.QC_PENDING || grn.getQcStatus() != QcStatus.IN_PROGRESS) {
            throw new IllegalStateException("Only a GRN awaiting QC can be rejected");
        }
        if (remarks == null || remarks.isBlank()) {
            throw new IllegalArgumentException("A reason is required to reject QC");
        }

        grn.setStatus(GrnStatus.DRAFT);
        grn.setQcStatus(QcStatus.NOT_STARTED);
        grn.setQcDecidedAt(java.time.LocalDateTime.now());
        grn.setQcDecidedBy(currentUsername());
        grn.setQcRemarks(remarks.trim());
        grn.setQcRejected(true);
    }

    private static String blankToNull(String s) {
        return s == null || s.isBlank() ? null : s.trim();
    }

    private static String currentUsername() {
        org.springframework.security.core.Authentication auth =
                org.springframework.security.core.context.SecurityContextHolder.getContext().getAuthentication();
        return auth != null && auth.isAuthenticated() ? auth.getName() : null;
    }

    /* ================= POST STOCK (ONLY PLACE) ================= */
    @Caching(evict = {
        @CacheEvict(value = "stockAvailability", allEntries = true),
        @CacheEvict(value = "productList", allEntries = true)
    })
    public void postGrn(Long grnId, GrnPostRequest postReq) {
        GrnEntity grn = getScopedGrn(grnId);
        vendorValidationService.validateVendorEligibleForPurchasing(grn.getVendorId());

        if (grn.isStockPosted()) {
            throw new IllegalStateException("GRN already posted");
        }

        if (grn.getQcStatus() != QcStatus.COMPLETED) {
            throw new IllegalStateException("QC not completed");
        }

        if (grn.getItems().isEmpty()) {
            throw new IllegalStateException("GRN has no items");
        }

        // Decide every line's bin once, persist it on the line, and post stock + batches there.
        resolveLineLocationsForPosting(grn, postReq);

        // Strict batch/expiry validation before any identity is minted or stock is written.
        validateBatchLotsForPosting(grn);

        // Lines carry their resolved bin, which buildForGrn prefers over the header.
        purchaseBatchCreationService.createForGrnPost(grn, java.util.Map.of());

        for (GrnItemEntity item : grn.getItems()) {

            Integer accepted = item.getAcceptedQty() != null ? item.getAcceptedQty() : 0;
            Integer foc = item.getFocQty() != null ? item.getFocQty() : 0;

            if (accepted <= 0 && foc <= 0) {
                continue; // Skip rejected/zero items
            }

            Long productId = item.getProduct().getId();
            int baseAccepted = resolveBaseQty(productId, item.getUom(), accepted);
            int baseFoc = resolveBaseQty(productId, item.getFocUnit(), foc);

            // Zone/locator follow the line's own bin, not the header, so a line placed in another
            // bin never records the header's zone/locator against it.
            Bin lineBin = item.getBin();
            Long effectiveBinId = lineBin != null ? lineBin.getId() : null;
            Long grnLocatorId = lineBin != null && lineBin.getLocator() != null ? lineBin.getLocator().getId() : null;
            Long grnZoneId = lineBin != null && lineBin.getLocator() != null && lineBin.getLocator().getZone() != null
                    ? lineBin.getLocator().getZone().getId()
                    : null;

            if (item.getProduct().isSerial()) {
                int baseQty = baseAccepted + baseFoc;
                List<GrnItemSerial> serials = item.getSerials() != null ? item.getSerials() : List.of();
                if (serials.size() != baseQty) {
                    throw new IllegalStateException(
                            "Expected " + baseQty + " serial numbers for GRN " + grn.getGrnNo()
                                    + " line #" + item.getId() + " but found " + serials.size());
                }

                List<String> serialNumbers = serials.stream()
                        .map(GrnItemSerial::getSerialNumber)
                        .toList();
                purchaseSerialService.assertNoDuplicateSerials(serialNumbers,
                        "GRN " + grn.getGrnNo() + " line " + item.getProductCode());
                purchaseSerialService.assertSerialsNotAlreadyPosted(serialNumbers,
                        "GRN " + grn.getGrnNo() + " line " + item.getProductCode());

                BigDecimal baseUnitCost = resolveBaseUnitCost(
                        productId,
                        item.getUom(),
                        item.getNetCost() != null ? item.getNetCost() : item.getUnitCost());
                List<SerialMaster> serialMasters = new ArrayList<>(serials.size());
                for (GrnItemSerial serial : serials) {
                    stockMovementService.postInboundSerializedStock(
                            StockSourceType.GRN,
                            grn.getId(),
                            productId,
                            grn.getWarehouse().getId(),
                            grnZoneId,
                            grnLocatorId,
                            effectiveBinId,
                            serial.getSerialNumber(),
                            serial.getExpiryDate(),
                            baseUnitCost,
                            grn.getGrnNo());
                    serialMasters.add(purchaseSerialService.newSerialMaster(
                            serial.getSerialNumber(),
                            item.getProductCode(),
                            item.getProductName(),
                            grn.getGrnNo(),
                            grn.getWarehouse() != null ? grn.getWarehouse().getName() : null,
                            grn.getBranchCode()));
                }
                serialMasterRepository.saveAll(serialMasters);
            } else if (purchaseBatchLotService.isLotTracked(item.getProduct())) {
                int baseQty = baseAccepted + baseFoc;
                List<BatchMaster> batches = purchaseBatchCreationService.findForGrnLine(grn.getId(), item.getId());
                if (batches.size() != baseQty) {
                    throw new IllegalStateException(
                            "Expected " + baseQty + " purchase batches for GRN " + grn.getGrnNo()
                                    + " line #" + item.getId() + " but found " + batches.size());
                }
                for (BatchMaster batch : batches) {
                    stockMovementService.postInboundStock(
                            StockSourceType.GRN,
                            grn.getId(),
                            productId,
                            grn.getWarehouse().getId(),
                            grnZoneId,
                            grnLocatorId,
                            effectiveBinId,
                            batch.getBatchNumber(),
                            batch.getExpiryDate(),
                            batch.getUnitCost(),
                            1,
                            grn.getGrnNo());
                }
            } else {
                stockMovementService.postInboundStock(
                    StockSourceType.GRN,
                    grn.getId(),
                    productId,
                    grn.getWarehouse().getId(),
                    grnZoneId, // Zone of the line's bin
                    grnLocatorId, // Locator of the line's bin
                    effectiveBinId, // Line bin resolved by resolveLineLocationsForPosting
                    baseAccepted + baseFoc,
                    grn.getGrnNo());
            }
        }

        grn.setStockPosted(true);
        grn.setStatus(GrnStatus.POSTED);
        grn.setPostedAt(java.time.LocalDateTime.now());
        grn.setPostedBy(currentUsername());

        // Update linked LPO to COMPLETED
        if (grn.getLpo() != null) {
            Lpo lpo = grn.getLpo();
            lpo.setStatus(com.billbull.backend.purchase.lpo.LpoStatus.COMPLETED);
            lpoRepo.save(lpo);
        }

        grnRepo.save(grn);

        // GL posting runs in the same @Transactional boundary as the StockMovement writes above.
        // WAC (getWeightedAverageCost) is derived live from StockMovement.unitCost rows, so the
        // updated cost is immediately visible to COGS lookups after this transaction commits.
        // Dr. Inventory (1120), Cr. GRN Clearing (2103)
        postingEngineService.createJournalFromGRN(grn);

        // Notify
        notifPublisher.grnCompleted(
                grn.getGrnNo(),
                grn.getVendorName(),
                grn.getReceivedBy() != null ? grn.getReceivedBy() : "System"
        );
    }

    /* ================= MAPPER ================= */

    private GrnDetailResponse mapDetail(GrnEntity g) {
        // Bulk-fetch primary images for all items in one query
        java.util.List<Long> productIds = g.getItems().stream()
                .map(i -> i.getProduct().getId()).toList();
        java.util.Map<Long, String> imageMap = new java.util.HashMap<>();
        productMediaRepo.findByProductIdInAndIsPrimaryTrue(productIds)
                .forEach(m -> imageMap.put(m.getProduct().getId(), m.getImageUrl()));

        LocationControlMode locationMode = receivingLocationService.effectiveMode(g.getWarehouse());
        java.util.Map<GrnItemEntity, ResolvedLocation> lineLocations = new java.util.IdentityHashMap<>();
        for (GrnItemEntity item : g.getItems()) {
            lineLocations.put(item, displayLocation(g, item, locationMode));
        }

        return new GrnDetailResponse(
                g.getId(),
                g.getGrnNo(),
                g.getGrnDate(),
                g.getVendorId(),
                g.getVendorName(),
                getDocRef(g),
                g.getStatus().name(),
                g.getQcStatus().name(),
                g.isStockPosted(),
                g.getWarehouse() != null ? g.getWarehouse().getId() : null,
                g.getWarehouse() != null ? g.getWarehouse().getName() : null,
                g.getZone() != null ? g.getZone().getId() : null,
                g.getZone() != null ? g.getZone().getName() : null,
                g.getLocator() != null ? g.getLocator().getId() : null,
                g.getLocator() != null ? g.getLocator().getName() : null,
                g.getBin() != null ? g.getBin().getId() : null,
                g.getBin() != null ? g.getBin().getName() : null,
                g.getSubtotal(),
                g.getTaxAmount(),
                g.getGrandTotal(),
                g.getPackageCount(),
                g.getReceivedBy(),
                g.getCheckedBy(),
                g.getItems().stream().map(i -> new GrnItemResponse(
                        i.getId(),
                        i.getProduct().getId(),
                        i.getProductCode(),
                        i.getProductName(),
                        i.getBarcode() != null && !i.getBarcode().isBlank()
                                ? i.getBarcode()
                                : productBarcodeRepo.findByProductId(i.getProduct().getId()).stream()
                                        .map(b -> b.getBarcode())
                                        .filter(b -> b != null && !b.isBlank())
                                        .findFirst()
                                        .orElse(null),
                        imageMap.get(i.getProduct().getId()),
                        i.getUom(),
                        i.getLpoQty(),
                        i.getReceivedQty(),
                        i.getAcceptedQty(),
                        i.getRejectedQty(),
                        i.getUnitCost(),
                        i.getNetCost(),
                        i.getLineTotal(),
                        i.getDiscountPercent(),
                        i.getTaxAmount(),
                        i.getProduct().isSerial(),
                        toSerialDrafts(i.getSerials()),
                        i.isBatchManaged(),
                        i.getFocQty(),
                        i.getFocUnit(),
                        i.getRemarks(),
                        i.getPurchaseTax() != null
                                ? i.getPurchaseTax()
                                : purchaseTaxResolutionService.resolvePurchaseTaxRateForProduct(i.getProduct(), g.getBranchId()),
                        i.getProduct().getDetailedDesc(),
                        i.getProduct().isExpiryEnabled(),
                        i.getProduct().isFefoEnabled(),
                        i.getProduct().getMinExpiryDaysForSale(),
                        toBatchLotDrafts(i),
                        lineLocations.get(i).binId(),
                        binCode(lineLocations.get(i).bin()),
                        binName(lineLocations.get(i).bin()),
                        zoneName(lineLocations.get(i).bin()),
                        locatorName(lineLocations.get(i).bin()),
                        lineLocations.get(i).source() != null ? lineLocations.get(i).source().name() : null))
                        .toList(),
                g.getBranchId(),
                g.getBranchName(),
                g.getBranchCode(),
                locationMode.name(),
                g.getSourceType() != null ? g.getSourceType().name() : null,
                linkedLpoId(g),
                linkedLpoNumber(g),
                g.getCreatedBy(),
                g.getCreatedAt(),
                g.getUpdatedAt(),
                g.getQcSubmittedAt(),
                g.getQcSubmittedBy(),
                g.getQcDecidedAt(),
                g.getQcDecidedBy(),
                g.getQcRemarks(),
                g.getQcRejected(),
                g.getPostedAt(),
                g.getPostedBy(),
                g.getId() == null ? List.of() : invoiceRepo.findByGrnId(g.getId()).stream()
                        .filter(inv -> inv.getStatus() != com.billbull.backend.purchase.invoice.InvoiceStatus.REVERSED)
                        .map(inv -> new GrnDetailResponse.LinkedInvoice(
                                inv.getId(), inv.getInvoiceNumber(),
                                inv.getStatus() != null ? inv.getStatus().name() : null))
                        .toList(),
                GrnLogistics.of(g));
    }

    /** The LPO this GRN receives against (join first, else the referenceId LpoService links by). */
    private Long linkedLpoId(GrnEntity g) {
        if (g.getLpo() != null) return g.getLpo().getId();
        if (g.getReferenceId() != null
                && (g.getSourceType() == GrnSourceType.MANUAL || g.getSourceType() == GrnSourceType.SYSTEM_AUTO)) {
            return g.getReferenceId();
        }
        return null;
    }

    private String linkedLpoNumber(GrnEntity g) {
        if (g.getLpo() != null) return g.getLpo().getLpoNumber();
        if (linkedLpoId(g) == null) return null;
        String n = g.getLpoNumber();
        return n == null || n.isBlank() || n.equalsIgnoreCase("Manual") || n.equalsIgnoreCase("(Link-Lost)") ? null : n;
    }

    /* ================= LINE LOCATIONS ================= */

    /**
     * Header location on save. WAREHOUSE_ONLY clears it. Otherwise a header bin must be an active
     * bin of the GRN's warehouse, and its zone/locator are taken from the bin itself so the three
     * can never disagree.
     */
    private void applyHeaderLocation(GrnEntity grn, GrnSaveRequest req, Warehouse warehouse,
            LocationControlMode mode) {
        if (mode == LocationControlMode.WAREHOUSE_ONLY) {
            grn.setZone(null);
            grn.setLocator(null);
            grn.setBin(null);
            return;
        }
        if (req.binId() != null) {
            Bin bin = receivingLocationService.requireBinInWarehouse(req.binId(), warehouse, "GRN header");
            grn.setBin(bin);
            grn.setLocator(bin.getLocator());
            grn.setZone(bin.getLocator() != null ? bin.getLocator().getZone() : null);
            return;
        }
        grn.setBin(null);
        grn.setZone(req.zoneId() != null ? zoneRepo.findById(req.zoneId()).orElse(null) : null);
        grn.setLocator(req.locatorId() != null ? locatorRepo.findById(req.locatorId()).orElse(null) : null);
    }

    private static void assertHeaderBinPresent(GrnEntity grn, String action) {
        if (grn.getZone() == null) {
            throw new IllegalArgumentException("Zone is required before " + action);
        }
        if (grn.getLocator() == null) {
            throw new IllegalArgumentException("Locator is required before " + action);
        }
        if (grn.getBin() == null) {
            throw new IllegalArgumentException("Bin is required before " + action);
        }
    }

    /**
     * Fix each line's bin for posting and store it on the line (bin + source). Explicit picks win;
     * the deprecated post-time {@code binMappings} still count as picks for older clients.
     */
    private void resolveLineLocationsForPosting(GrnEntity grn, GrnPostRequest postReq) {
        Warehouse warehouse = grn.getWarehouse();
        LocationControlMode mode = receivingLocationService.effectiveMode(warehouse);

        if (mode == LocationControlMode.WAREHOUSE_ONLY) {
            // The mode may have changed after the draft was saved; drop any stale location so
            // neither stock nor batches pick it up.
            grn.setZone(null);
            grn.setLocator(null);
            grn.setBin(null);
        } else if (mode == LocationControlMode.BIN_DIRECT) {
            assertHeaderBinPresent(grn, "posting GRN stock");
        }

        java.util.Map<Long, Bin> legacyPicks = legacyBinMappings(postReq, warehouse);

        for (GrnItemEntity item : grn.getItems()) {
            Bin picked = null;
            if (mode != LocationControlMode.WAREHOUSE_ONLY) {
                picked = legacyPicks.get(item.getProduct().getId());
                if (picked == null && isManualPick(item)) {
                    picked = item.getBin();
                }
                if (picked != null && !receivingLocationService.belongsTo(picked, warehouse)) {
                    throw new IllegalStateException("GRN line " + item.getProductCode() + ": bin "
                            + picked.getCode() + " is not in warehouse " + warehouse.getName());
                }
            }
            int accepted = item.getAcceptedQty() != null ? item.getAcceptedQty() : 0;
            int foc = item.getFocQty() != null ? item.getFocQty() : 0;
            boolean receivesStock = accepted > 0 || foc > 0;
            // A fully rejected line posts nothing, so it must not create a RECEIVING bin.
            ResolvedLocation resolved = receivingLocationService.resolve(
                    mode, warehouse, picked, item.getProduct(), grn.getBin(), receivesStock);
            item.setBin(resolved.bin());
            item.setBinSource(resolved.source().name());
        }
    }

    private java.util.Map<Long, Bin> legacyBinMappings(GrnPostRequest postReq, Warehouse warehouse) {
        java.util.Map<Long, Bin> picks = new java.util.HashMap<>();
        if (postReq == null || postReq.binMappings() == null) {
            return picks;
        }
        for (GrnPostRequest.ItemBinMapping mapping : postReq.binMappings()) {
            if (mapping == null || mapping.productId() == null) {
                continue;
            }
            Bin bin = null;
            if (mapping.binId() != null) {
                bin = receivingLocationService.requireBinInWarehouse(mapping.binId(), warehouse, "GRN bin mapping");
            } else if (mapping.binCode() != null && !mapping.binCode().isBlank()) {
                // Codes are only unique per locator: accept the code only if it names exactly
                // one bin in this warehouse.
                List<Bin> matches = binRepo.findAllByCode(mapping.binCode().trim()).stream()
                        .filter(b -> receivingLocationService.belongsTo(b, warehouse))
                        .toList();
                if (matches.size() > 1) {
                    throw new IllegalArgumentException("Bin code " + mapping.binCode()
                            + " matches more than one bin in warehouse " + warehouse.getName()
                            + "; send binId instead");
                }
                bin = matches.isEmpty() ? null : matches.get(0);
            }
            if (bin != null) {
                picks.put(mapping.productId(), bin);
            }
        }
        return picks;
    }

    private static boolean isManualPick(GrnItemEntity item) {
        if (item.getBin() == null) {
            return false;
        }
        LineLocationSource source = LineLocationSource.parseOrNull(item.getBinSource());
        return source == null || source == LineLocationSource.MANUAL;
    }

    /** Posted: where the stock went. Unposted: where it would go if posted now (no writes). */
    private ResolvedLocation displayLocation(GrnEntity g, GrnItemEntity item, LocationControlMode mode) {
        if (g.isStockPosted()) {
            LineLocationSource source = LineLocationSource.parseOrNull(item.getBinSource());
            if (item.getBin() == null && source == null) {
                // Posted before line locations were stored: every line went to the header bin.
                return new ResolvedLocation(g.getBin(), g.getBin() != null ? LineLocationSource.HEADER : null);
            }
            return new ResolvedLocation(item.getBin(), source);
        }
        Bin picked = mode != LocationControlMode.WAREHOUSE_ONLY && isManualPick(item) ? item.getBin() : null;
        return receivingLocationService.resolve(mode, g.getWarehouse(), picked, item.getProduct(), g.getBin(), false);
    }

    /** Where each line of an unsaved GRN would go. Read-only. */
    @Transactional(readOnly = true)
    public com.billbull.backend.inventory.warehouse.ReceivingLocationPreview.Response previewLocations(
            com.billbull.backend.inventory.warehouse.ReceivingLocationPreview.Request req) {
        return receivingLocationService.preview(req);
    }

    private static String binCode(Bin bin) {
        return com.billbull.backend.inventory.warehouse.ReceivingLocationService.binCode(bin);
    }

    private static String binName(Bin bin) {
        return com.billbull.backend.inventory.warehouse.ReceivingLocationService.binName(bin);
    }

    private static String locatorName(Bin bin) {
        return com.billbull.backend.inventory.warehouse.ReceivingLocationService.locatorName(bin);
    }

    private static String zoneName(Bin bin) {
        return com.billbull.backend.inventory.warehouse.ReceivingLocationService.zoneName(bin);
    }

    private String generateGrnNo() {
        return documentNumberingService.resolveNumberForCreate(
                com.billbull.backend.purchase.settings.PurchaseDocumentType.GRN, null);
    }

    private void syncItemSerials(
            GrnItemEntity item,
            List<PurchaseSerialDraft> requestSerials,
            Set<String> documentSerials,
            String grnNo) {
        item.getSerials().clear();

        List<PurchaseSerialDraft> normalized = purchaseSerialService.normalizeDrafts(requestSerials);
        purchaseSerialService.assertNoDuplicateSerials(
                normalized.stream().map(PurchaseSerialDraft::getSerialNumber).toList(),
                "GRN item " + item.getProductCode());

        for (PurchaseSerialDraft serial : normalized) {
            if (!documentSerials.add(serial.getSerialNumber())) {
                throw new IllegalArgumentException(
                        "Duplicate serial number '" + serial.getSerialNumber() + "' in GRN " + grnNo);
            }
            GrnItemSerial entity = new GrnItemSerial();
            entity.setGrnItem(item);
            entity.setSerialNumber(serial.getSerialNumber());
            entity.setManufacturingDate(serial.getManufacturingDate());
            entity.setExpiryDate(serial.getExpiryDate());
            item.getSerials().add(entity);
        }
    }

    /**
     * Persist the batch/expiry lots captured on a GRN line. Save-time validation only: a GRN can
     * be saved as a draft with lots still incomplete, and postGrn() runs the strict pass.
     */
    private void syncItemBatchLots(
            GrnItemEntity item,
            Product product,
            List<PurchaseBatchLotDraft> requestLots,
            String grnNo) {
        item.getBatchLots().clear();

        List<PurchaseBatchLotDraft> normalized = purchaseBatchLotService.normalizeDrafts(requestLots);
        if (normalized.isEmpty()) {
            return;
        }

        int baseQty = resolveBaseQty(product.getId(), item.getUom(), item.getAcceptedQty())
                + resolveBaseQty(product.getId(), item.getFocUnit(), item.getFocQty());
        purchaseBatchLotService.validateForCapture(
                product, normalized, baseQty,
                "GRN " + grnNo + " line " + item.getProductCode());

        for (PurchaseBatchLotDraft lot : normalized) {
            GrnItemBatch entity = new GrnItemBatch();
            entity.setGrnItem(item);
            entity.setBatchNumber(lot.getBatchNumber());
            entity.setManufacturingDate(lot.getManufacturingDate());
            entity.setExpiryDate(lot.getExpiryDate());
            entity.setQuantity(lot.getQuantity());
            item.getBatchLots().add(entity);
        }
    }

    /**
     * Post-time gate: every accepted line of a lot-tracked product must carry complete,
     * non-expired lot information before stock is posted.
     */
    private void validateBatchLotsForPosting(GrnEntity grn) {
        LocalDate receiptDate = grn.getGrnDate() != null ? grn.getGrnDate() : LocalDate.now();
        for (GrnItemEntity item : grn.getItems()) {
            Product product = item.getProduct();
            if (product == null || product.isSerial() || !purchaseBatchLotService.isLotTracked(product)) {
                continue;
            }
            int accepted = item.getAcceptedQty() != null ? item.getAcceptedQty() : 0;
            int foc = item.getFocQty() != null ? item.getFocQty() : 0;
            int baseQty = resolveBaseQty(product.getId(), item.getUom(), accepted)
                    + resolveBaseQty(product.getId(), item.getFocUnit(), foc);
            purchaseBatchLotService.validateForPosting(
                    product,
                    toBatchLotDrafts(item),
                    baseQty,
                    receiptDate,
                    "GRN " + grn.getGrnNo() + " line " + item.getProductCode());
        }
    }

    private List<PurchaseBatchLotDraft> toBatchLotDrafts(GrnItemEntity item) {
        if (item == null || item.getBatchLots() == null || item.getBatchLots().isEmpty()) {
            return List.of();
        }
        return item.getBatchLots().stream()
                .sorted(java.util.Comparator.comparing(
                        GrnItemBatch::getId,
                        java.util.Comparator.nullsLast(Long::compareTo)))
                .map(lot -> purchaseBatchLotService.toDraft(
                        lot.getId(), lot.getBatchNumber(), lot.getManufacturingDate(),
                        lot.getExpiryDate(), lot.getQuantity()))
                .toList();
    }

    private List<PurchaseSerialDraft> toSerialDrafts(List<GrnItemSerial> serials) {
        if (serials == null || serials.isEmpty()) {
            return List.of();
        }
        return serials.stream()
                .sorted(java.util.Comparator.comparing(
                        GrnItemSerial::getId,
                        java.util.Comparator.nullsLast(Long::compareTo)))
                .map(serial -> {
                    PurchaseSerialDraft dto = new PurchaseSerialDraft();
                    dto.setId(serial.getId());
                    dto.setSerialNumber(serial.getSerialNumber());
                    dto.setManufacturingDate(serial.getManufacturingDate());
                    dto.setExpiryDate(serial.getExpiryDate());
                    return dto;
                })
                .toList();
    }

    private GrnEntity getScopedGrn(Long id) {
        GrnEntity grn = grnRepo.findById(id)
                .orElseThrow(() -> new RuntimeException("GRN not found"));
        branchAccessService.assertTransactionBranchAccessible(grn.getBranchId(), "GRN");
        ownershipAccessService.assertCanAccessRecord(grn.getCreatedByUserId(), "GRN");
        return grn;
    }

    private Branch resolveBranchForGrn(GrnEntity grn) {
        if (grn.getLpo() != null) {
            if (grn.getLpo().getBranchId() == null) {
                return null;
            }
            Branch currentBranch = branchAccessService.getRequiredCurrentUserBranch();
            if (!currentBranch.getId().equals(grn.getLpo().getBranchId())) {
                throw new IllegalStateException("LPO belongs to another branch.");
            }
            return currentBranch;
        }

        // UPDATE — branch is locked to the existing value (PDF §3.4). Return a
        // stub so warehouse validation can match; the saveOrUpdate path leaves
        // the existing branch snapshot untouched downstream.
        if (grn.getId() != null) {
            if (grn.getBranchId() == null) {
                return null;
            }
            Branch stub = new Branch();
            stub.setId(grn.getBranchId());
            stub.setName(grn.getBranchName());
            stub.setCode(grn.getBranchCode());
            return stub;
        }

        return branchAccessService.getRequiredCurrentUserBranch();
    }
}
