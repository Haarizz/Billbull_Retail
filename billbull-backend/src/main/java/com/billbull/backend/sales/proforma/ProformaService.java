package com.billbull.backend.sales.proforma;

import com.billbull.backend.inventory.product.ProductPackingRepository;
import com.billbull.backend.sales.common.FooterDiscountAllocator;
import com.billbull.backend.sales.common.VatMode;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import org.springframework.cache.annotation.CacheEvict;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.billbull.backend.inventory.product.Product;
import com.billbull.backend.inventory.product.ProductBarcode;
import com.billbull.backend.inventory.product.ProductBarcodeRepository;
import com.billbull.backend.inventory.product.ProductMediaRepository;
import com.billbull.backend.inventory.product.ProductRepository;
import com.billbull.backend.inventory.warehouse.Warehouse;
import com.billbull.backend.inventory.warehouse.WarehouseStockService;
import com.billbull.backend.sales.settings.SalesDocumentNumberingService;
import com.billbull.backend.sales.settings.SalesDocumentType;
import com.billbull.backend.settings.branch.Branch;
import com.billbull.backend.settings.branch.BranchAccessService;
import com.billbull.backend.util.DocumentOrderingUtil;

@Service
@Transactional
public class ProformaService {
    private static final BigDecimal ISSUE_BALANCE_TOLERANCE = new BigDecimal("0.01");

    private final ProformaRepository repo;
    private final ProductRepository productRepo;
    private final ProductBarcodeRepository barcodeRepo;
    private final ProductMediaRepository productMediaRepository;
    private final BranchAccessService branchAccessService;
    private final com.billbull.backend.common.ownership.OwnershipAccessService ownershipAccessService;
    private final WarehouseStockService warehouseStockService;
    private final SalesDocumentNumberingService numberingService;
    private final ProductPackingRepository packingRepo;

    public ProformaService(
            ProformaRepository repo,
            ProductRepository productRepo,
            ProductBarcodeRepository barcodeRepo,
            ProductMediaRepository productMediaRepository,
            BranchAccessService branchAccessService,
            com.billbull.backend.common.ownership.OwnershipAccessService ownershipAccessService,
            WarehouseStockService warehouseStockService,
            SalesDocumentNumberingService numberingService,
            ProductPackingRepository packingRepo) {
        this.repo = repo;
        this.productRepo = productRepo;
        this.barcodeRepo = barcodeRepo;
        this.productMediaRepository = productMediaRepository;
        this.branchAccessService = branchAccessService;
        this.ownershipAccessService = ownershipAccessService;
        this.warehouseStockService = warehouseStockService;
        this.numberingService = numberingService;
        this.packingRepo = packingRepo;
    }

    /** The shared price resolver (Pricing Phase 2.1); null in hand-built tests = don't stamp. */
    private com.billbull.backend.sales.pricing.PricingResolutionService pricingResolutionService;
    private com.billbull.backend.sales.pricing.SourceDocumentPrices sourceDocumentPrices;
    private com.billbull.backend.sales.settings.SalesSettingsService salesSettingsService;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    public void setPricingResolutionService(
            com.billbull.backend.sales.pricing.PricingResolutionService pricingResolutionService) {
        this.pricingResolutionService = pricingResolutionService;
    }

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    public void setSourceDocumentPrices(com.billbull.backend.sales.pricing.SourceDocumentPrices sourceDocumentPrices) {
        this.sourceDocumentPrices = sourceDocumentPrices;
    }

    /** Null in hand-built tests = no delivery-note check on cancel. */
    private com.billbull.backend.sales.delivery.DeliveryNoteRepository deliveryNoteRepository;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    public void setDeliveryNoteRepository(com.billbull.backend.sales.delivery.DeliveryNoteRepository deliveryNoteRepository) {
        this.deliveryNoteRepository = deliveryNoteRepository;
    }

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    public void setSalesSettingsService(com.billbull.backend.sales.settings.SalesSettingsService salesSettingsService) {
        this.salesSettingsService = salesSettingsService;
    }

    /**
     * Re-resolves and stamps every line on the pro-forma's trusted branch, customer and date. Prices
     * are never filled in here (the client's price is the document's price): one that differs from
     * the resolved price is kept as a manual price, flagged {@code priceOverridden}. A line unchanged
     * since the last save keeps its pricing record; one carrying its quotation's or sales order's
     * price is priced by that document.
     */
    void applyPricing(ProformaInvoice pi, Long requestedLevelId, Long previousLevelId,
                      List<com.billbull.backend.sales.pricing.PricingModels.CarriedPrice> previous) {
        if (pricingResolutionService == null) return;
        com.billbull.backend.sales.settings.SalesSettings settings =
                salesSettingsService != null ? salesSettingsService.getSettings() : null;
        var level = pricingResolutionService.applyToLines(
                new com.billbull.backend.sales.pricing.PricingModels.DocumentPricing(
                        pi.getCustomerId(), pi.getCustomerCode(), requestedLevelId, previousLevelId,
                        pi.getBranch() != null ? pi.getBranch().getId() : null,
                        settings != null ? settings.getSalesItemPricePolicy() : null,
                        pi.getPiDate(), false, previous,
                        sourceDocumentPrices != null
                                ? sourceDocumentPrices.forDocuments(pi.getQuotationNo(), pi.getSalesOrderNo(), null)
                                : List.of()),
                pi.getItems());
        pi.setPriceLevelId(level.id());
        pi.setPriceLevelName(level.name());
        pi.setPriceLevelSource(level.source() != null ? level.source().name() : null);
    }

    @Transactional
    public String generateProformaNumber() {
        return numberingService.preview(SalesDocumentType.PROFORMA_INVOICE);
    }

    /* ================= CREATE ================= */

    public ProformaResponse create(ProformaRequest req) {
        req.piNumber = numberingService.resolveNumberForCreate(
                SalesDocumentType.PROFORMA_INVOICE,
                req.piNumber);
        ProformaInvoice pi = buildEntity(req, new ProformaInvoice());
        pi.setBranch(branchAccessService.getRequiredCurrentUserBranch());
        applyPricing(pi, req.priceLevelId, null, List.of());
        return toResponse(repo.save(pi));
    }

    /* ================= UPDATE ================= */

    public ProformaResponse update(Long id, ProformaRequest req) {

        ProformaInvoice pi = repo.findById(id)
                .orElseThrow(() -> new RuntimeException("Proforma not found"));

        Long existingBranchId = pi.getBranch() != null ? pi.getBranch().getId() : null;
        branchAccessService.assertTransactionBranchAccessible(existingBranchId, "Proforma Invoice");
        ownershipAccessService.assertCanAccessRecord(pi.getCreatedByUserId(), "Proforma Invoice");
        com.billbull.backend.settings.branch.Branch lockedBranch = pi.getBranch();

        if (pi.getStatus() == ProformaStatus.ISSUED) {
            throw new IllegalStateException("Issued Proforma cannot be edited");
        }
        if (pi.getStatus() == ProformaStatus.CANCELLED) {
            throw new IllegalStateException("Cancelled proforma " + pi.getPiNumber() + " cannot be edited.");
        }

        String existingPiNumber = pi.getPiNumber();
        // Snapshot before the lines are rebuilt: an unchanged line keeps its pricing record.
        List<com.billbull.backend.sales.pricing.PricingModels.CarriedPrice> previousLines =
                com.billbull.backend.sales.pricing.PricingModels.CarriedPrice.of(pi.getItems());
        Long previousLevelId = pi.getPriceLevelId();
        pi.getItems().clear(); // orphanRemoval handles delete

        buildEntity(req, pi);
        pi.setBranch(lockedBranch);   // branch immutable on update
        applyPricing(pi, req.priceLevelId, previousLevelId, previousLines);
        pi.setPiNumber(numberingService.resolveNumberForUpdate(
                SalesDocumentType.PROFORMA_INVOICE,
                existingPiNumber,
                req.piNumber));
        return toResponse(repo.save(pi));
    }

    /* ================= READ ================= */

    @Transactional(readOnly = true)
    public List<ProformaResponse> list() {
        return listScoped(null, null).stream()
                .map(this::toResponse) // mapping happens INSIDE TX
                .toList();
    }

    /**
     * The list tab's page: searches and pages header-only responses, then maps only the
     * visible rows with their items. A null range means every proforma.
     */
    @Transactional(readOnly = true)
    public com.billbull.backend.util.PageResponse<ProformaResponse> page(
            java.time.LocalDate from, java.time.LocalDate to, int page, int size, String search, String status) {
        List<ProformaInvoice> proformas = listScoped(from, to);
        Map<Long, ProformaInvoice> byId = new HashMap<>();
        proformas.forEach(pi -> byId.put(pi.getId(), pi));
        return com.billbull.backend.util.PaginationUtil.paginate(
                proformas.stream().map(pi -> toResponse(pi, false)).toList(),
                page, size, search, status,
                rows -> rows.stream().map(r -> toResponse(byId.get(r.getId()))).toList());
    }

    /** Branch/ownership-scoped, sorted proformas; a null range means all of them. */
    private List<ProformaInvoice> listScoped(java.time.LocalDate from, java.time.LocalDate to) {
        boolean ranged = from != null && to != null;
        List<ProformaInvoice> proformas = new ArrayList<>(
                ownershipAccessService.filterOwned(
                        branchAccessService.filterBranchScopedByBranch(
                                ranged ? repo.findByPiDateBetween(from, to) : repo.findAll(),
                                ProformaInvoice::getBranch),
                        ProformaInvoice::getCreatedByUserId));
        if (ranged) {
            DocumentOrderingUtil.sortByDocumentDateAndNumberDesc(
                    proformas, ProformaInvoice::getPiDate, ProformaInvoice::getPiNumber, ProformaInvoice::getId);
        } else {
            DocumentOrderingUtil.sortByDocumentNumberAndDateDesc(
                    proformas, ProformaInvoice::getPiDate, ProformaInvoice::getPiNumber, ProformaInvoice::getId);
        }
        return proformas;
    }

    @Transactional(readOnly = true)
    public List<ProformaResponse> listByDateRange(java.time.LocalDate from, java.time.LocalDate to) {
        return listScoped(from, to).stream().map(this::toResponse).toList();
    }

    @Transactional(readOnly = true)
    public ProformaResponse get(Long id) {
        ProformaInvoice pi = repo.findById(id)
                .orElseThrow(() -> new RuntimeException("Proforma not found"));
        branchAccessService.assertTransactionBranchAccessible(
                pi.getBranch() != null ? pi.getBranch().getId() : null, "Proforma Invoice");
        ownershipAccessService.assertCanAccessRecord(pi.getCreatedByUserId(), "Proforma Invoice");
        return toResponse(pi);
    }

    /* ================= DELETE ================= */

    public void delete(Long id) {
        ProformaInvoice pi = repo.findById(id)
                .orElseThrow(() -> new RuntimeException("Proforma not found"));
        ownershipAccessService.assertCanAccessRecord(pi.getCreatedByUserId(), "Proforma Invoice");
        if (pi.getStatus() == ProformaStatus.ISSUED) {
            throw new IllegalStateException("Issued proforma cannot be deleted. Cancel it first.");
        }
        repo.deleteById(id);
    }

    /* ================= ISSUE ================= */

    @CacheEvict(value = "stockAvailability", allEntries = true)
    public ProformaResponse issue(Long id) {

        ProformaInvoice pi = loadForWorkflow(id);

        if (pi.getStatus() == ProformaStatus.ISSUED) {
            return toResponse(pi);
        }

        if (pi.getStatus() == ProformaStatus.CANCELLED) {
            throw new IllegalStateException("Cancelled proforma cannot be issued.");
        }

        if (pi.getWarehouse() == null) {
            Warehouse defaultWarehouse = resolveDefaultWarehouse();
            if (defaultWarehouse == null) {
                throw new IllegalStateException(
                        "Default warehouse is not configured for the current branch. Set it before issuing the proforma.");
            }
            pi.setWarehouse(defaultWarehouse);
        }

        BigDecimal balanceDue = pi.getBalanceDue() != null ? pi.getBalanceDue() : BigDecimal.ZERO;
        if (balanceDue.compareTo(ISSUE_BALANCE_TOLERANCE) > 0) {
            throw new IllegalStateException("Full payment required. Remaining balance: " + balanceDue);
        }

        if (balanceDue.compareTo(BigDecimal.ZERO) > 0) {
            pi.setBalanceDue(BigDecimal.ZERO);
        }

        validateStockAvailability(pi);

        pi.setStatus(ProformaStatus.ISSUED);
        pi.setIssuedAt(java.time.LocalDateTime.now());
        pi.setIssuedBy(currentUsername());

        return toResponse(repo.save(pi));
    }

    /* ================= CANCEL ================= */

    /**
     * Cancels a draft or issued proforma, releasing an issued one's stock reservation. A reason is
     * required. Refused once a live delivery note exists against it (the note has taken over the
     * reservation; cancel the note first). Cancelling is final: a cancelled proforma cannot be
     * edited, issued or delivered.
     */
    @CacheEvict(value = "stockAvailability", allEntries = true)
    public ProformaResponse cancel(Long id, String reason) {
        String why = reason != null ? reason.trim() : "";
        if (why.isEmpty()) {
            throw new IllegalArgumentException("A reason is required to cancel a proforma.");
        }
        if (why.length() > 1000) why = why.substring(0, 1000);

        ProformaInvoice pi = loadForWorkflow(id);
        if (pi.getStatus() == ProformaStatus.CANCELLED) {
            throw new IllegalStateException("Proforma " + pi.getPiNumber() + " is already cancelled.");
        }
        if (deliveryNoteRepository != null && pi.getPiNumber() != null
                && deliveryNoteRepository.existsActiveByProformaNo(pi.getPiNumber())) {
            throw new IllegalStateException("Proforma " + pi.getPiNumber()
                    + " has an active delivery note. Cancel the delivery note first.");
        }

        pi.setStatus(ProformaStatus.CANCELLED);
        pi.setCancelledBy(currentUsername());
        pi.setCancelledAt(java.time.LocalDateTime.now());
        pi.setCancellationReason(why);
        return toResponse(repo.save(pi));
    }

    /** Refuses a delivery note against a cancelled proforma. Blank / "-" numbers pass. */
    @Transactional(readOnly = true)
    public void assertNotCancelled(String piNumber) {
        if (piNumber == null || piNumber.isBlank() || "-".equals(piNumber.trim())) return;
        repo.findFirstByPiNumberOrderByIdDesc(piNumber.trim()).ifPresent(pi -> {
            if (pi.getStatus() == ProformaStatus.CANCELLED) {
                throw new IllegalStateException("Proforma " + pi.getPiNumber() + " is cancelled.");
            }
        });
    }

    /** Loads a proforma for issue/cancel with the same branch and ownership checks as get(). */
    private ProformaInvoice loadForWorkflow(Long id) {
        ProformaInvoice pi = repo.findById(id)
                .orElseThrow(() -> new RuntimeException("Proforma not found"));
        branchAccessService.assertTransactionBranchAccessible(
                pi.getBranch() != null ? pi.getBranch().getId() : null, "Proforma Invoice");
        ownershipAccessService.assertCanAccessRecord(pi.getCreatedByUserId(), "Proforma Invoice");
        return pi;
    }

    private static String currentUsername() {
        var auth = org.springframework.security.core.context.SecurityContextHolder.getContext().getAuthentication();
        return auth != null ? auth.getName() : "System";
    }

    /* ================= ENTITY BUILDER ================= */

    private ProformaInvoice buildEntity(ProformaRequest req, ProformaInvoice pi) {
        Warehouse defaultWarehouse = resolveDefaultWarehouse();
        if (defaultWarehouse != null) {
            pi.setWarehouse(defaultWarehouse);
        }

        pi.setPiNumber(req.piNumber);
        pi.setPiDate(req.piDate);
        pi.setValidUntil(req.validUntil);

        pi.setCustomerId(req.customerId);
        pi.setCustomerCode(req.customerCode);
        pi.setCustomerName(req.customerName);
        pi.setCustomerTrn(req.customerTrn);

        pi.setQuotationNo(req.quotationNo);
        pi.setSalesOrderNo(req.salesOrderNo);

        pi.setPaymentMethod(req.paymentMethod);
        pi.setAdvancePaid(req.advancePaid != null ? req.advancePaid : BigDecimal.ZERO);
        pi.setPaymentReference(req.paymentReference);
        pi.setPaymentNotes(req.paymentNotes);
        if (req.termsConditions != null) {
            pi.setTermsConditions(req.termsConditions);
        }

        boolean taxInclusive = Boolean.TRUE.equals(req.taxInclusive);
        pi.setTaxInclusive(taxInclusive);

        if (pi.getItems() == null) {
            pi.setItems(new ArrayList<>());
        }

        for (ProformaItemRequest i : req.items != null ? req.items : List.<ProformaItemRequest>of()) {
            ProformaInvoiceItem item = new ProformaInvoiceItem();
            item.setProforma(pi);
            item.setItemCode(i.itemCode);
            item.setBarcode(i.barcode);
            item.setDescription(i.description);
            item.setUnit(i.unit);
            item.setQuantity(i.quantity != null ? i.quantity : BigDecimal.ZERO);
            item.setPrice(i.price != null ? i.price : BigDecimal.ZERO);
            item.setTaxPercent(i.taxPercent != null ? i.taxPercent : BigDecimal.ZERO);
            item.setDiscountPercent(i.discountPercent != null ? i.discountPercent : BigDecimal.ZERO);
            item.setFoc(i.foc);
            item.setFocUnit(i.focUnit);
            item.setRemarks(i.remarks);
            hydrateProformaItemDisplayData(item);
            pi.getItems().add(item);
        }

        // Footer discount: % or fixed amount, allocated across the lines BEFORE VAT by the
        // shared allocator, exactly like Quotation / Sales Order / Sales Invoice. Previously VAT
        // was calculated before the discount here, so the saved Proforma disagreed with its own
        // preview (docs/footer-discount-audit-2026-10-01.md, C.2).
        FooterDiscountAllocator.DiscountType type = FooterDiscountAllocator.DiscountType.resolve(
                req.billDiscountType, req.billDiscount, req.billDiscountAmount);
        BigDecimal value = FooterDiscountAllocator.requestedValue(
                type, req.billDiscount, req.billDiscountAmount, null);
        Map<String, Long> productIdByCode = new HashMap<>();
        FooterDiscountAllocator.Result result = FooterDiscountAllocator.allocateLines(
                pi.getItems(),
                item -> new FooterDiscountAllocator.LineSpec(
                        item.getQuantity(),
                        item.getPrice(),
                        FooterDiscountAllocator.focInSellingUnit(
                                BigDecimal.valueOf(item.getFoc() != null ? item.getFoc() : 0),
                                item.getUnit(), item.getFocUnit(),
                                unit -> packingConversion(item.getItemCode(), unit, productIdByCode)),
                        item.getDiscountPercent(),
                        item.getTaxPercent(),
                        true),
                type, value, taxInclusive ? VatMode.INCLUSIVE : VatMode.EXCLUSIVE,
                (item, lineBase, line) -> {
                    item.setFooterDiscount(line.footerShare());
                    item.setTaxableAmount(line.taxableAmount());
                    item.setTaxAmount(line.taxAmount());
                    item.setLineTotal(line.lineTotal());
                });

        pi.setBillDiscountType(type.wireValue());
        pi.setBillDiscount(type == FooterDiscountAllocator.DiscountType.PERCENT && req.billDiscount != null
                ? req.billDiscount.max(BigDecimal.ZERO).min(BigDecimal.valueOf(100))
                : BigDecimal.ZERO);
        pi.setBillDiscountAmount(result.footerAmount());
        pi.setSubTotal(result.subTotal());
        pi.setTaxTotal(result.taxTotal());
        pi.setGrandTotal(result.lineTotal());
        pi.setBalanceDue(pi.getGrandTotal().subtract(pi.getAdvancePaid()));

        return pi;
    }

    private BigDecimal packingConversion(String itemCode, String unitName, Map<String, Long> productIdByCode) {
        if (itemCode == null || itemCode.isBlank() || unitName == null || unitName.isBlank()) return null;
        Long productId = productIdByCode.computeIfAbsent(itemCode, code -> productRepo.findByCodeAndIsActiveTrue(code)
                .map(com.billbull.backend.inventory.product.Product::getId)
                .orElse(null));
        if (productId == null) return null;
        return packingRepo.findByProductId(productId).stream()
                .filter(p -> p.getUnit() != null && unitName.equalsIgnoreCase(p.getUnit().getName()))
                .findFirst()
                .map(p -> p.getConversion())
                .orElse(null);
    }

    /* ================= DTO MAPPER ================= */

    public ProformaResponse toResponse(ProformaInvoice pi) {
        return toResponse(pi, true);
    }

    /**
     * {@code withItems=false} builds the header only (no product/media lookups) — the list
     * page searches and pages those, then maps just the visible rows in full.
     */
    private ProformaResponse toResponse(ProformaInvoice pi, boolean withItems) {
        if (withItems) {
            hydrateProformaItemDisplayData(pi);
        }

        ProformaResponse res = new ProformaResponse();

        res.setId(pi.getId());
        res.setPiNumber(pi.getPiNumber());
        res.setPiDate(pi.getPiDate());
        res.setValidUntil(pi.getValidUntil());

        res.setCustomerId(pi.getCustomerId());
        res.setCustomerCode(pi.getCustomerCode());
        res.setCustomerName(pi.getCustomerName());
        res.setCustomerTrn(pi.getCustomerTrn());

        res.setQuotationNo(pi.getQuotationNo());
        res.setSalesOrderNo(pi.getSalesOrderNo());
        res.setWarehouseId(pi.getWarehouse() != null ? pi.getWarehouse().getId() : null);
        res.setWarehouseName(pi.getWarehouse() != null ? pi.getWarehouse().getName() : null);
        if (pi.getBranch() != null) {
            res.setBranch(new ProformaResponse.BranchInfo(
                    pi.getBranch().getId(),
                    pi.getBranch().getName(),
                    pi.getBranch().getCode()));
        }

        res.setSubTotal(pi.getSubTotal());
        res.setBillDiscount(pi.getBillDiscount());
        res.setBillDiscountAmount(pi.getBillDiscountAmount());
        res.setBillDiscountType(pi.getBillDiscountType());
        res.setTaxTotal(pi.getTaxTotal());
        res.setGrandTotal(pi.getGrandTotal());
        res.setTaxInclusive(pi.getTaxInclusive());

        res.setAdvancePaid(pi.getAdvancePaid());
        res.setBalanceDue(pi.getBalanceDue());

        res.setPaymentMethod(pi.getPaymentMethod());
        res.setPaymentNotes(pi.getPaymentNotes());
        res.setTermsConditions(pi.getTermsConditions());

        res.setStatus(pi.getStatus());
        res.setRevisionNo(pi.getRevisionNo());
        res.setCreatedAt(pi.getCreatedAt());
        res.setIssuedAt(pi.getIssuedAt());
        res.setIssuedBy(pi.getIssuedBy());
        res.setCancelledBy(pi.getCancelledBy());
        res.setCancelledAt(pi.getCancelledAt());
        res.setCancellationReason(pi.getCancellationReason());
        res.setPriceLevelId(pi.getPriceLevelId());
        res.setPriceLevelName(pi.getPriceLevelName());
        res.setPriceLevelSource(pi.getPriceLevelSource());

        if (!withItems) {
            res.setItems(List.of());
            return res;
        }

        List<ProformaItemResponse> itemResponses = pi.getItems().stream().map(item -> {
                    ProformaItemResponse ir = new ProformaItemResponse();
                    ir.setId(item.getId());
                    ir.setItemCode(item.getItemCode());
                    ir.setBarcode(item.getBarcode());
                    ir.setDescription(item.getDescription());
                    ir.setUnit(item.getUnit());
                    ir.setQuantity(item.getQuantity());
                    ir.setPrice(item.getPrice());
                    ir.setTaxPercent(item.getTaxPercent());
                    ir.setDiscountPercent(item.getDiscountPercent());
                    ir.setFoc(item.getFoc());
                    ir.setFocUnit(item.getFocUnit());
                    ir.setRemarks(item.getRemarks());
                    ir.setTaxableAmount(item.getTaxableAmount());
                    ir.setFooterDiscount(item.getFooterDiscount());
                    ir.setTaxAmount(item.getTaxAmount());
                    ir.setLineTotal(item.getLineTotal());
                    ir.setPriceLevelId(item.getPriceLevelId());
                    ir.setPriceLevelName(item.getPriceLevelName());
                    ir.setPriceSource(item.getPriceSource());
                    ir.setResolvedUnitPrice(item.getResolvedUnitPrice());
                    ir.setPriceOverridden(item.getPriceOverridden());
                    ir.setCustomerPriceId(item.getCustomerPriceId());
                    ir.setQuantityTierId(item.getQuantityTierId());
                    ir.setTierMinQuantity(item.getTierMinQuantity());
                    ir.setTierEligibleQuantity(item.getTierEligibleQuantity());
                    return ir;
                }).toList();

        List<String> codes = itemResponses.stream()
                .map(ProformaItemResponse::getItemCode)
                .filter(c -> c != null && !c.isBlank())
                .distinct()
                .toList();

        if (!codes.isEmpty()) {
            Map<String, String> imageMap = new HashMap<>();
            productMediaRepository.findPrimaryByProductCodesIn(codes)
                    .forEach(m -> imageMap.put(m.getProduct().getCode(), m.getImageUrl()));
            itemResponses.forEach(ir -> ir.setImage(imageMap.get(ir.getItemCode())));
        }

        res.setItems(itemResponses);

        return res;
    }

    private void hydrateProformaItemDisplayData(ProformaInvoice pi) {
        if (pi == null || pi.getItems() == null) {
            return;
        }

        pi.getItems().forEach(this::hydrateProformaItemDisplayData);
    }

    private void hydrateProformaItemDisplayData(ProformaInvoiceItem item) {
        if (item == null || item.getItemCode() == null || item.getItemCode().isBlank()) {
            return;
        }

        Product product = productRepo.findByCodeAndIsActiveTrue(item.getItemCode()).orElse(null);
        if (product == null) {
            return;
        }

        if (item.getBarcode() == null || item.getBarcode().isBlank()) {
            String barcode = barcodeRepo.findByProductId(product.getId()).stream()
                    .map(ProductBarcode::getBarcode)
                    .filter(code -> code != null && !code.isBlank())
                    .findFirst()
                    .orElse(null);

            if (barcode != null) {
                item.setBarcode(barcode);
            }
        }

        if (item.getFocUnit() == null || item.getFocUnit().isBlank()) {
            item.setFocUnit(item.getUnit());
        }

        if (item.getRemarks() == null || item.getRemarks().isBlank()) {
            item.setRemarks(item.getDescription());
        }
    }

    private void validateStockAvailability(ProformaInvoice pi) {
        Warehouse warehouse = pi.getWarehouse();
        if (warehouse == null) {
            return;
        }

        List<Object[]> requiredStock = repo.getRequiredStockByProduct(pi.getId());
        List<String> shortfall = new ArrayList<>();

        for (Object[] row : requiredStock) {
            String itemCode = (String) row[0];
            Long productId = (Long) row[1];
            BigDecimal required = new BigDecimal(row[2].toString());

            BigDecimal available = warehouseStockService.getAvailableStock(warehouse.getId(), productId);
            if (available.compareTo(required) < 0) {
                shortfall.add(itemCode + " (need " + required.stripTrailingZeros().toPlainString()
                        + ", available " + available.stripTrailingZeros().toPlainString() + ")");
            }
        }

        if (!shortfall.isEmpty()) {
            throw new IllegalStateException(
                    "Insufficient stock in warehouse '" + warehouse.getName() + "' for: "
                    + String.join(", ", shortfall));
        }
    }

    private Warehouse resolveDefaultWarehouse() {
        Branch currentBranch = branchAccessService.getCurrentUserBranchOrNull();
        return currentBranch != null ? currentBranch.getDefaultWarehouse() : null;
    }
}
