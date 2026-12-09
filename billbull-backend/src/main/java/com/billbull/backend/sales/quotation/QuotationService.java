package com.billbull.backend.sales.quotation;

import com.billbull.backend.sales.common.FooterDiscountAllocator;
import com.billbull.backend.sales.common.VatMode;
import java.io.IOException;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import com.billbull.backend.customer.inquiries.CustomerInquiry;
import com.billbull.backend.customer.inquiries.CustomerInquiryRepository;
import com.billbull.backend.customer.inquiries.InquiryFollowUp;
import com.billbull.backend.customer.inquiries.InquiryFollowUpRepository;
import com.billbull.backend.inventory.product.Product;
import com.billbull.backend.inventory.product.ProductInventoryPolicyRepository;
import com.billbull.backend.inventory.product.ProductMedia;
import com.billbull.backend.inventory.product.ProductMediaRepository;
import com.billbull.backend.inventory.product.ProductBarcode;
import com.billbull.backend.inventory.product.ProductBarcodeRepository;
import com.billbull.backend.inventory.product.ProductPacking;
import com.billbull.backend.inventory.product.ProductPackingRepository;
import com.billbull.backend.inventory.product.ProductPricingRepository;
import com.billbull.backend.inventory.product.ProductRepository;
import com.billbull.backend.inventory.product.ProductTaxRepository;
import com.billbull.backend.purchase.stockmovement.StockMovementRepository;
import com.billbull.backend.sales.settings.SalesPriceResolver;
import com.billbull.backend.sales.settings.SalesItemPricePolicy;
import com.billbull.backend.sales.settings.SalesSettings;
import com.billbull.backend.sales.settings.SalesSettingsService;
import com.billbull.backend.sales.settings.SalesDocumentNumberingService;
import com.billbull.backend.sales.settings.SalesDocumentType;
import com.billbull.backend.settings.branch.Branch;
import com.billbull.backend.settings.branch.BranchAccessService;
import com.billbull.backend.util.DocumentOrderingUtil;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;

@Service
@Transactional
public class QuotationService {

    private static final Logger log = LoggerFactory.getLogger(QuotationService.class);

    private final QuotationRepository quotationRepo;
    private final ObjectMapper objectMapper;

    private final ProductRepository productRepo;
    private final ProductPricingRepository pricingRepo;
    private final ProductTaxRepository taxRepo;
    private final ProductInventoryPolicyRepository inventoryRepo;
    private final StockMovementRepository stockMovementRepo;
    private final com.billbull.backend.sales.salesorder.SalesOrderRepository salesOrderRepo;
    private final com.billbull.backend.sales.invoice.SalesInvoiceRepository salesInvoiceRepo;
    private final ProductPackingRepository packingRepo;
    private final ProductMediaRepository mediaRepo;
    private final ProductBarcodeRepository barcodeRepo;
    private final CustomerInquiryRepository customerInquiryRepo;
    private final InquiryFollowUpRepository inquiryFollowUpRepo;
    private final SalesSettingsService salesSettingsService;
    private final SalesDocumentNumberingService numberingService;
    private final BranchAccessService branchAccessService;
    private final com.billbull.backend.common.ownership.OwnershipAccessService ownershipAccessService;

    public QuotationService(
            QuotationRepository quotationRepo,
            ObjectMapper objectMapper,
            ProductRepository productRepo,
            ProductPricingRepository pricingRepo,
            ProductTaxRepository taxRepo,
            ProductInventoryPolicyRepository inventoryRepo,
            StockMovementRepository stockMovementRepo,
            com.billbull.backend.sales.salesorder.SalesOrderRepository salesOrderRepo,
            com.billbull.backend.sales.invoice.SalesInvoiceRepository salesInvoiceRepo,
            ProductPackingRepository packingRepo,
            ProductMediaRepository mediaRepo,
            ProductBarcodeRepository barcodeRepo,
            CustomerInquiryRepository customerInquiryRepo,
            InquiryFollowUpRepository inquiryFollowUpRepo,
            SalesSettingsService salesSettingsService,
            SalesDocumentNumberingService numberingService,
            BranchAccessService branchAccessService,
            com.billbull.backend.common.ownership.OwnershipAccessService ownershipAccessService) {
        this.quotationRepo = quotationRepo;
        this.objectMapper = objectMapper;
        this.productRepo = productRepo;
        this.pricingRepo = pricingRepo;
        this.taxRepo = taxRepo;
        this.inventoryRepo = inventoryRepo;
        this.stockMovementRepo = stockMovementRepo;
        this.salesOrderRepo = salesOrderRepo;
        this.salesInvoiceRepo = salesInvoiceRepo;
        this.packingRepo = packingRepo;
        this.mediaRepo = mediaRepo;
        this.barcodeRepo = barcodeRepo;
        this.customerInquiryRepo = customerInquiryRepo;
        this.inquiryFollowUpRepo = inquiryFollowUpRepo;
        this.salesSettingsService = salesSettingsService;
        this.numberingService = numberingService;
        this.branchAccessService = branchAccessService;
        this.ownershipAccessService = ownershipAccessService;
    }

    // -------------------------------------------------
    // BRANCH RESOLUTION (Phase 3 vertical slice)
    // -------------------------------------------------

    /**
     * Stamps the originating branch onto a quotation. On create, takes the
     * session's active branch; on update, branch is locked to the existing
     * value so an admin who switched branches can't move a saved quotation
     * (PDF section 3.4 — transaction branch immutability).
     */
    private void applyBranchSnapshot(Quotation quotation, Quotation existing) {
        if (existing != null) {
            quotation.setBranchId(existing.getBranchId());
            quotation.setBranchName(existing.getBranchName());
            quotation.setBranchCode(existing.getBranchCode());
            quotation.setBranchLocation(existing.getBranchLocation());
            return;
        }

        Branch resolved = branchAccessService.getRequiredCurrentUserBranch();
        if (resolved == null) {
            return;
        }
        quotation.setBranchId(resolved.getId());
        quotation.setBranchName(resolved.getName());
        quotation.setBranchCode(resolved.getCode());
    }

    /**
     * The shared price resolver (Pricing Phase 2.1). Setter-injected so hand-built test instances
     * keep compiling; null there means "don't stamp", the pre-pricing save.
     */
    private com.billbull.backend.sales.pricing.PricingResolutionService pricingResolutionService;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    public void setPricingResolutionService(
            com.billbull.backend.sales.pricing.PricingResolutionService pricingResolutionService) {
        this.pricingResolutionService = pricingResolutionService;
    }

    /**
     * Re-resolves and stamps every line on the quotation's trusted branch, customer and date, as the
     * Sales Invoice save does. A line without a price gets the resolved one (before the product
     * master fallback below); a different client price is kept as a manual price, flagged
     * {@code priceOverridden}; a line unchanged since the last save keeps its pricing record.
     */
    private void applyPricing(Quotation quotation, Quotation existing,
                              List<com.billbull.backend.sales.pricing.PricingModels.CarriedPrice> previous) {
        if (pricingResolutionService == null) return;
        var level = pricingResolutionService.applyToLines(
                new com.billbull.backend.sales.pricing.PricingModels.DocumentPricing(
                        null, quotation.getCustomerCode(), quotation.getPriceLevelId(),
                        existing != null ? existing.getPriceLevelId() : null,
                        quotation.getBranchId(), activePricePolicy(), quotation.getDate(), true,
                        previous, List.of()),
                quotation.getItems());
        quotation.setPriceLevelId(level.id());
        quotation.setPriceLevelName(level.name());
        quotation.setPriceLevelSource(level.source() != null ? level.source().name() : null);
    }

    private SalesItemPricePolicy activePricePolicy() {
        SalesSettings settings = salesSettingsService.getSettings();
        return settings != null && settings.getSalesItemPricePolicy() != null
                ? settings.getSalesItemPricePolicy()
                : SalesItemPricePolicy.RETAIL;
    }

    // -------------------------------------------------
    // -------------------------------------------------
    // STATS
    // -------------------------------------------------
    @Transactional(readOnly = true)
    public Map<String, Object> getStats() {
        LocalDate today = LocalDate.now();
        java.time.YearMonth month = java.time.YearMonth.now();
        LocalDate monthStart = month.atDay(1);
        LocalDate monthEnd = month.atEndOfMonth();
        List<Quotation> scopedQuotations = ownershipAccessService.filterOwned(
                branchAccessService.filterExactBranchScoped(
                        quotationRepo.findAll(),
                        Quotation::getBranchId),
                Quotation::getCreatedByUserId);
        long totalThisMonth = scopedQuotations.stream()
                .filter(quotation -> quotation.getDate() != null
                        && !quotation.getDate().isBefore(monthStart)
                        && !quotation.getDate().isAfter(monthEnd))
                .count();
        long convertedThisMonth = scopedQuotations.stream()
                .filter(quotation -> quotation.getDate() != null
                        && !quotation.getDate().isBefore(monthStart)
                        && !quotation.getDate().isAfter(monthEnd))
                .filter(quotation -> quotation.getStatus() == QuotationStatus.CONVERTED
                        || quotation.getStatus() == QuotationStatus.INVOICED)
                .count();
        double conversionRate = totalThisMonth > 0 ? (convertedThisMonth * 100.0 / totalThisMonth) : 0.0;
        BigDecimal thisMonthValue = scopedQuotations.stream()
                .filter(quotation -> quotation.getDate() != null
                        && !quotation.getDate().isBefore(monthStart)
                        && !quotation.getDate().isAfter(monthEnd))
                .filter(quotation -> quotation.getStatus() != QuotationStatus.REJECTED)
                .map(Quotation::getTotalAmount)
                .filter(java.util.Objects::nonNull)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        long openQuotations = scopedQuotations.stream()
                .filter(quotation -> quotation.getStatus() == QuotationStatus.DRAFT
                        || quotation.getStatus() == QuotationStatus.PENDING_APPROVAL
                        || quotation.getStatus() == QuotationStatus.APPROVED)
                .count();

        Map<String, Object> stats = new HashMap<>();
        stats.put("thisMonthCount", totalThisMonth);
        stats.put("thisMonthValue", thisMonthValue);
        stats.put("convertedCount", convertedThisMonth);
        stats.put("conversionRate", Math.round(conversionRate * 10.0) / 10.0);
        stats.put("openQuotations", openQuotations);
        return stats;
    }

    // GET ALL
    // -------------------------------------------------
    @Transactional(readOnly = true)
    public List<Quotation> getAllQuotations() {
        return hydrateForList(listScoped(null, null));
    }

    @Transactional(readOnly = true)
    public List<Quotation> getAllByDateRange(java.time.LocalDate from, java.time.LocalDate to) {
        return hydrateForList(listScoped(from, to));
    }

    /**
     * The list tab's page: pages the bare rows, then initializes and enriches only the visible
     * page (a product lookup per item code per quotation). A null range means every quotation.
     */
    @Transactional(readOnly = true)
    public com.billbull.backend.util.PageResponse<Quotation> getPage(
            java.time.LocalDate from, java.time.LocalDate to, int page, int size, String search, String status) {
        return com.billbull.backend.util.PaginationUtil.paginate(
                listScoped(from, to), page, size, search, status, this::hydrateForList);
    }

    /** Branch/ownership-scoped quotations, newest first; a null range means all of them. */
    private List<Quotation> listScoped(java.time.LocalDate from, java.time.LocalDate to) {
        List<Quotation> quotations = new ArrayList<>(
                ownershipAccessService.filterOwned(
                        branchAccessService.filterBranchScoped(
                                from != null && to != null ? quotationRepo.findByDateBetween(from, to) : quotationRepo.findAll(),
                                Quotation::getBranchId),
                        Quotation::getCreatedByUserId));
        quotations.sort((a, b) -> Long.compare(
                b.getId() == null ? 0 : b.getId(),
                a.getId() == null ? 0 : a.getId()));
        return quotations;
    }

    private List<Quotation> hydrateForList(List<Quotation> quotations) {
        quotations.forEach(this::initialize);
        enrichQuotationImages(quotations);
        return quotations;
    }

    // -------------------------------------------------
    // GET NEXT QUOTATION NO
    // -------------------------------------------------
    @Transactional
    public String generateNextQuotationNo() {
        return numberingService.preview(SalesDocumentType.QUOTATION);
    }

    // -------------------------------------------------
    // GET BY ID
    // -------------------------------------------------
    @Transactional(readOnly = true)
    public Quotation getQuotationById(Long id) {
        Quotation quotation = quotationRepo.findById(id)
                .orElseThrow(() -> new RuntimeException("Quotation not found with id: " + id));
        // Branch scope, as for Delivery Note and Sales Invoice. Every by-id path (open, email,
        // WhatsApp, revision, attachment) comes through here, so a guessed id from another branch stops.
        branchAccessService.assertTransactionBranchAccessible(quotation.getBranchId(), "Quotation");
        // Ownership guard (user-based data visibility) — restricted users may only open their own
        // quotations; 404 to avoid id-enumeration. No-op when the toggle is off / override held.
        ownershipAccessService.assertCanAccessRecord(quotation.getCreatedByUserId(), "Quotation");
        initialize(quotation);
        enrichQuotationImages(List.of(quotation));
        return quotation;
    }

    // -------------------------------------------------
    // CREATE / UPDATE
    // -------------------------------------------------
    public Quotation createOrUpdateQuotation(Quotation quotation) {
        Quotation existingQuotation = quotation.getId() != null
                ? quotationRepo.findById(quotation.getId()).orElse(null)
                : null;

        // Guard: restricted users can't edit a quotation belonging to another branch.
        if (existingQuotation != null) {
            branchAccessService.assertTransactionBranchAccessible(existingQuotation.getBranchId(), "Quotation");
            // ...nor one owned by another user (ownership AND branch). No-op when toggle off.
            ownershipAccessService.assertCanAccessRecord(existingQuotation.getCreatedByUserId(), "Quotation");
        }

        // Stamp branch (create) or carry forward existing branch (update — immutable).
        applyBranchSnapshot(quotation, existingQuotation);

        applyPricing(quotation, existingQuotation, existingQuotation != null
                ? com.billbull.backend.sales.pricing.PricingModels.CarriedPrice.of(existingQuotation.getItems())
                : List.of());
        enrichQuotationItemsFromProducts(quotation);
        validateAndCleanQuotationItems(quotation);

        if (quotation.getId() != null) {
    quotationRepo.findById(quotation.getId()).ifPresent(existing -> {

        // Preserve finalized statuses
        if (existing.getStatus() == QuotationStatus.CONVERTED
                || existing.getStatus() == QuotationStatus.INVOICED) {
            quotation.setStatus(existing.getStatus());
        }

        if (quotation.getSourceInquiryId() == null) {
            quotation.setSourceInquiryId(existing.getSourceInquiryId());
        }

        if (!hasText(quotation.getSourceInquiryNumber())) {
            quotation.setSourceInquiryNumber(existing.getSourceInquiryNumber());
        }

        if (existing.getStatus() == QuotationStatus.DRAFT) {
            quotation.setQtnNo(numberingService.resolveNumberForUpdate(
                    SalesDocumentType.QUOTATION,
                    existing.getQtnNo(),
                    quotation.getQtnNo()));
        } else {
            quotation.setQtnNo(existing.getQtnNo());
        }
    });

} else {
    quotation.setQtnNo(numberingService.resolveNumberForCreate(
            SalesDocumentType.QUOTATION,
            quotation.getQtnNo()));
}

        if (quotation.getItems() != null) {
            // Collect the set of persisted item ids for this quotation. Any incoming
            // item id that doesn't match a persisted row is a client-side temporary
            // key (e.g. Date.now()) — null it so Hibernate inserts instead of trying
            // to merge a phantom row (which throws StaleObjectStateException).
            final java.util.Set<Long> persistedItemIds = quotation.getId() == null
                    ? java.util.Collections.emptySet()
                    : quotationRepo.findById(quotation.getId())
                            .map(existing -> existing.getItems().stream()
                                    .map(QuotationItem::getId)
                                    .filter(java.util.Objects::nonNull)
                                    .collect(java.util.stream.Collectors.toSet()))
                            .orElse(java.util.Collections.emptySet());

            quotation.getItems().forEach(item -> {
                item.setQuotation(quotation);
                if (item.getId() != null && !persistedItemIds.contains(item.getId())) {
                    item.setId(null);
                }
            });
        }

        if (quotation.getAttachments() != null) {
            quotation.getAttachments().forEach(att -> att.setQuotation(quotation));
        }

        if (quotation.getRevisions() != null) {
            quotation.getRevisions().forEach(rev -> rev.setQuotation(quotation));
        }

        // Recalculate header totals from item-level values so the DB is always
        // consistent regardless of what the frontend sends. Open quotations also get the
        // footer discount allocated server-side first.
        recalculateTotals(quotation, shouldAllocateFooterDiscount(existingQuotation));

        // Workflow stamps are server-owned: start from the stored row (none on create) and
        // stamp whatever transition this save makes, exactly as the status endpoints do.
        quotation.copyWorkflowStampsFrom(existingQuotation);
        stampTransition(quotation,
                existingQuotation != null ? existingQuotation.getStatus() : null,
                currentUsername(), null);

        Quotation saved = quotationRepo.save(quotation);
        initialize(saved);
        if (shouldConvertSourceInquiry(saved)) {
            markSourceInquiryConverted(saved);
        }
        return saved;
    }

    private void enrichQuotationItemsFromProducts(Quotation quotation) {
        if (quotation == null || quotation.getItems() == null) {
            return;
        }

        for (QuotationItem item : quotation.getItems()) {
            if (item == null || !hasText(item.getItemCode())) {
                continue;
            }

            productRepo.findByCodeAndIsActiveTrue(item.getItemCode()).ifPresent(product -> {
                Long productId = product.getId();

                if (!hasText(item.getDescription())) {
                    item.setDescription(product.getName());
                }

                if (!hasText(item.getBarcode())) {
                    barcodeRepo.findByProductId(productId).stream()
                            .map(ProductBarcode::getBarcode)
                            .filter(this::hasText)
                            .findFirst()
                            .ifPresent(item::setBarcode);
                }

                if (!hasText(item.getImage())) {
                    mediaRepo.findByProductId(productId).stream()
                            .filter(ProductMedia::isPrimary)
                            .map(ProductMedia::getImageUrl)
                            .findFirst()
                            .or(() -> mediaRepo.findByProductId(productId).stream()
                                    .map(ProductMedia::getImageUrl)
                                    .findFirst())
                            .ifPresent(item::setImage);
                }

                if (!isPositive(item.getPrice())) {
                    SalesItemPricePolicy policy = activePricePolicy();
                    pricingRepo.findByProductId(productId)
                            .map(p -> SalesPriceResolver.resolve(p, policy))
                            .filter(this::isPositive)
                            .ifPresent(item::setPrice);
                }

                if (!hasText(item.getUnit())) {
                    inventoryRepo.findByProductId(productId)
                            .filter(inv -> inv.getDefaultUnit() != null)
                            .map(inv -> inv.getDefaultUnit().getName())
                            .filter(this::hasText)
                            .ifPresent(item::setUnit);
                }

                if (item.getBrandName() == null && product.getBrand() != null) {
                    item.setBrandName(product.getBrand().getName());
                }
                if (item.getDetailedDesc() == null && product.getDetailedDesc() != null) {
                    item.setDetailedDesc(product.getDetailedDesc());
                }
                // QA-029: hydrate the rest of the product identity so the
                // shared print template can render name / SKU / short desc /
                // arabic name without an extra fetch on the client side.
                if (item.getProductName() == null) {
                    item.setProductName(product.getName());
                }
                if (item.getSku() == null) {
                    item.setSku(product.getSku());
                }
                if (item.getShortDesc() == null) {
                    item.setShortDesc(product.getShortDesc());
                }
                if (item.getLocalName() == null) {
                    item.setLocalName(product.getLocalName());
                }

                completeMissingLineAmounts(item);
            });
        }
    }

    private void completeMissingLineAmounts(QuotationItem item) {
        if (!isPositive(item.getQuantity()) || !isPositive(item.getPrice())) {
            return;
        }

        if (isPositive(item.getLineTotal()) && item.getTaxAmount() != null) {
            return;
        }

        BigDecimal quantity = item.getQuantity();
        BigDecimal price = item.getPrice();
        BigDecimal discount = item.getDiscount() != null ? item.getDiscount() : BigDecimal.ZERO;
        BigDecimal taxRate = item.getTaxRate() != null ? item.getTaxRate() : BigDecimal.ZERO;

        BigDecimal gross = quantity.multiply(price);
        BigDecimal discountAmount = gross.multiply(discount)
                .divide(BigDecimal.valueOf(100), 2, RoundingMode.HALF_UP);
        BigDecimal footerDisc = item.getFooterDiscount() != null ? item.getFooterDiscount() : BigDecimal.ZERO;
        BigDecimal taxable = gross.subtract(discountAmount).subtract(footerDisc);
        if (taxable.compareTo(BigDecimal.ZERO) < 0) {
            taxable = BigDecimal.ZERO;
        }
        BigDecimal taxAmount = taxable.multiply(taxRate)
                .divide(BigDecimal.valueOf(100), 2, RoundingMode.HALF_UP);
        BigDecimal lineTotal = taxable.add(taxAmount).setScale(2, RoundingMode.HALF_UP);

        item.setTaxAmount(taxAmount);
        item.setLineTotal(lineTotal);
    }

    // -------------------------------------------------
    // DELETE
    // -------------------------------------------------
    public void deleteQuotation(Long id) {
        quotationRepo.deleteById(id);
    }

    // -------------------------------------------------
    // APPROVE / REJECT
    // -------------------------------------------------
    public Quotation updateStatus(Long id, QuotationStatus status) {
        return updateStatus(id, status, currentUsername());
    }

    /**
     * Legacy free-form status change (PUT /status), kept for the list and editor screens.
     * It still accepts any target, but now records who moved the quotation and when, the
     * same way the strict workflow endpoints below do.
     */
    public Quotation updateStatus(Long id, QuotationStatus status, String username) {

        Quotation quotation = quotationRepo.findById(id)
                .orElseThrow(() -> new RuntimeException("Quotation not found"));
        QuotationStatus previous = quotation.getStatus();

        if (status == QuotationStatus.PENDING_APPROVAL
                || status == QuotationStatus.APPROVED
                || status == QuotationStatus.CONVERTED
                || status == QuotationStatus.INVOICED) {
            validateAndCleanQuotationItems(quotation);
        }

        if (status == QuotationStatus.APPROVED) {
            validateStockBeforeApproval(quotation);
            if (quotation.getValidTill() == null) {
                quotation.setValidTill(LocalDate.now().plusDays(7));
            }
        }

        quotation.setStatus(status);
        stampTransition(quotation, previous, username, null);
        Quotation saved = quotationRepo.save(quotation);
        initialize(saved);
        if (shouldConvertSourceInquiry(saved)) {
            markSourceInquiryConverted(saved);
        }
        return saved;
    }

    // -------------------------------------------------
    // APPROVAL WORKFLOW (Transaction Preview)
    //   DRAFT --submit--> PENDING_APPROVAL --approve--> APPROVED
    //                                     \--reject--> REJECTED --reopen--> DRAFT
    //   EXPIRED --reopen--> DRAFT
    // Strict: each step only runs from its own source status (409 otherwise), so two
    // people acting on the same quotation cannot both win.
    // -------------------------------------------------

    public Quotation submitForApproval(Long id, String username) {
        Quotation quotation = loadForWorkflow(id);
        requireStatus(quotation, "submitted for approval", QuotationStatus.DRAFT);
        validateAndCleanQuotationItems(quotation);
        if (quotation.getValidTill() != null && quotation.getValidTill().isBefore(LocalDate.now())) {
            throw new IllegalStateException("Quotation " + quotation.getQtnNo() + " expired on "
                    + quotation.getValidTill() + ". Extend Valid Till before submitting it.");
        }
        return transition(quotation, QuotationStatus.PENDING_APPROVAL, username, null);
    }

    public Quotation approve(Long id, String username, String remarks) {
        Quotation quotation = loadForWorkflow(id);
        requireStatus(quotation, "approved", QuotationStatus.PENDING_APPROVAL);
        validateAndCleanQuotationItems(quotation);
        validateStockBeforeApproval(quotation);
        if (quotation.getValidTill() == null) {
            quotation.setValidTill(LocalDate.now().plusDays(7));
        }
        Quotation saved = transition(quotation, QuotationStatus.APPROVED, username, trimToNull(remarks));
        if (shouldConvertSourceInquiry(saved)) {
            markSourceInquiryConverted(saved);
        }
        return saved;
    }

    public Quotation reject(Long id, String username, String reason) {
        Quotation quotation = loadForWorkflow(id);
        requireStatus(quotation, "rejected", QuotationStatus.PENDING_APPROVAL);
        String trimmed = trimToNull(reason);
        if (trimmed == null) {
            throw new IllegalArgumentException("A reason is required to reject the quotation");
        }
        return transition(quotation, QuotationStatus.REJECTED, username, trimmed);
    }

    /** Back to DRAFT so a rejected or expired quotation can be corrected and resubmitted. */
    public Quotation reopen(Long id, String username) {
        Quotation quotation = loadForWorkflow(id);
        requireStatus(quotation, "reopened as a draft", QuotationStatus.REJECTED, QuotationStatus.EXPIRED);
        return transition(quotation, QuotationStatus.DRAFT, username, null);
    }

    private Quotation loadForWorkflow(Long id) {
        Quotation quotation = quotationRepo.findById(id)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Quotation not found"));
        branchAccessService.assertTransactionBranchAccessible(quotation.getBranchId(), "Quotation");
        ownershipAccessService.assertCanAccessRecord(quotation.getCreatedByUserId(), "Quotation");
        return quotation;
    }

    private static void requireStatus(Quotation quotation, String action, QuotationStatus... allowed) {
        for (QuotationStatus s : allowed) {
            if (quotation.getStatus() == s) return;
        }
        throw new IllegalStateException("Quotation " + quotation.getQtnNo() + " is "
                + quotation.getStatus() + " and cannot be " + action + ".");
    }

    private Quotation transition(Quotation quotation, QuotationStatus to, String username, String remarks) {
        QuotationStatus previous = quotation.getStatus();
        quotation.setStatus(to);
        stampTransition(quotation, previous, username, remarks);
        Quotation saved = quotationRepo.save(quotation);
        initialize(saved);
        return saved;
    }

    /**
     * Records a status change on the quotation's workflow stamps. One rule set for every path
     * (save, PUT /status, the workflow endpoints) so the preview's stepper reads the same
     * whichever screen moved the quotation. {@code remarks} is the approval note or the
     * rejection reason. No-op when the status did not change.
     */
    static void stampTransition(Quotation q, QuotationStatus previous, String username, String remarks) {
        QuotationStatus to = q.getStatus();
        if (to == null || to == previous) return;
        LocalDateTime now = LocalDateTime.now();
        switch (to) {
            case PENDING_APPROVAL -> {
                // A fresh submission starts a fresh decision.
                q.setSubmittedBy(username);
                q.setSubmittedAt(now);
                clearApproval(q);
                clearRejection(q);
            }
            case APPROVED -> {
                q.setApprovedBy(username);
                q.setApprovedAt(now);
                q.setApprovalRemarks(remarks);
                clearRejection(q);
            }
            case REJECTED -> {
                q.setRejectedBy(username);
                q.setRejectedAt(now);
                q.setRejectionReason(remarks);
                clearApproval(q);
            }
            case DRAFT -> {
                // Back to the drafting desk: the old submission/approval no longer applies,
                // but the last rejection stays visible until it is resubmitted.
                q.setSubmittedBy(null);
                q.setSubmittedAt(null);
                clearApproval(q);
            }
            default -> {
                // CONVERTED / INVOICED / EXPIRED keep the approval trail that led there.
            }
        }
    }

    private static void clearApproval(Quotation q) {
        q.setApprovedBy(null);
        q.setApprovedAt(null);
        q.setApprovalRemarks(null);
    }

    private static void clearRejection(Quotation q) {
        q.setRejectedBy(null);
        q.setRejectedAt(null);
        q.setRejectionReason(null);
    }

    private static String trimToNull(String value) {
        if (value == null) return null;
        String t = value.trim();
        return t.isEmpty() ? null : t;
    }

    /**
     * True when a save would itself approve or reject the quotation (status APPROVED/REJECTED
     * that the stored row does not already have). QuotationController then requires approve
     * rights, so the editor's save cannot bypass the approval permission.
     */
    @Transactional(readOnly = true)
    public boolean isDecisionTransition(Quotation incoming) {
        QuotationStatus to = incoming == null ? null : incoming.getStatus();
        if (to != QuotationStatus.APPROVED && to != QuotationStatus.REJECTED) return false;
        if (incoming.getId() == null) return true;
        return quotationRepo.findById(incoming.getId())
                .map(existing -> existing.getStatus() != to)
                .orElse(true);
    }

    private static String currentUsername() {
        org.springframework.security.core.Authentication auth =
                org.springframework.security.core.context.SecurityContextHolder.getContext().getAuthentication();
        return auth != null ? auth.getName() : null;
    }

    private boolean shouldConvertSourceInquiry(Quotation quotation) {
        return quotation != null
                && quotation.getSourceInquiryId() != null
                && (quotation.getStatus() == QuotationStatus.APPROVED
                        || quotation.getStatus() == QuotationStatus.CONVERTED);
    }

    private void markSourceInquiryConverted(Quotation quotation) {
        customerInquiryRepo.findByIdWithFollowUps(quotation.getSourceInquiryId())
                .ifPresentOrElse(inquiry -> {
                    String quoteNo = hasText(quotation.getQtnNo())
                            ? quotation.getQtnNo().trim()
                            : "quotation #" + quotation.getId();

                    inquiry.setStatus("Converted");
                    inquiry.setConvertedQuotationId(quotation.getId());
                    inquiry.setConvertedQuotationNo(quoteNo);
                    inquiry.setConvertedDate(LocalDate.now());

                    if (hasText(quotation.getSourceInquiryNumber()) && !hasText(inquiry.getInquiryNumber())) {
                        inquiry.setInquiryNumber(quotation.getSourceInquiryNumber());
                    }

                    if (!hasConversionActivity(inquiry, quoteNo)) {
                        LocalDateTime now = LocalDateTime.now();
                        InquiryFollowUp activity = new InquiryFollowUp();
                        activity.setType("Quotation");
                        activity.setSummary("Inquiry converted to approved quotation " + quoteNo + ".");
                        activity.setStatus("Converted");
                        activity.setNextFollowUpDate(now.toLocalDate());
                        activity.setNextFollowUpTime(now.toLocalTime().withNano(0));
                        activity.setCreatedBy("System");
                        activity.setCreatedAt(now);
                        activity.setUpdatedAt(now);
                        activity.setInquiry(inquiry);
                        inquiryFollowUpRepo.save(activity);
                    }

                    customerInquiryRepo.save(inquiry);
                }, () -> log.warn("Source inquiry {} was not found for quotation {}",
                        quotation.getSourceInquiryId(), quotation.getQtnNo()));
    }

    private boolean hasConversionActivity(CustomerInquiry inquiry, String quoteNo) {
        if (inquiry.getFollowUps() == null || !hasText(quoteNo)) {
            return false;
        }

        String quoteNoLower = quoteNo.toLowerCase();
        return inquiry.getFollowUps().stream()
                .map(InquiryFollowUp::getSummary)
                .filter(this::hasText)
                .map(String::toLowerCase)
                .anyMatch(summary -> summary.contains("quotation") && summary.contains(quoteNoLower));
    }

    // -------------------------------------------------
    // 🔒 STOCK VALIDATION (USED BY APPROVAL)
    // -------------------------------------------------
    private void validateAndCleanQuotationItems(Quotation quotation) {
        if (quotation == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Quotation payload is missing.");
        }

        if (quotation.getItems() == null) {
            quotation.setItems(new ArrayList<>());
        }

        quotation.getItems().removeIf(this::isBlankQuotationItem);

        if (quotation.getItems().isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Add at least one item before saving or approving the quotation.");
        }

        com.billbull.backend.sales.settings.SalesSettings settings = salesSettingsService.getSettings();
        boolean allowZeroPrice = settings != null && settings.getZeroPricePolicy() == com.billbull.backend.sales.settings.ZeroPricePolicy.ALLOW;

        List<String> issues = new ArrayList<>();
        for (int i = 0; i < quotation.getItems().size(); i++) {
            QuotationItem item = quotation.getItems().get(i);
            int lineNo = i + 1;

            if (!hasText(item.getItemCode()) && !hasText(item.getDescription())) {
                issues.add("Line " + lineNo + ": select an item or enter a description.");
            }
            if (!isPositive(item.getQuantity())) {
                issues.add("Line " + lineNo + ": quantity must be greater than 0.00.");
            }
            if (!isPositive(item.getPrice()) && !allowZeroPrice) {
                issues.add("Line " + lineNo + ": price must be greater than 0.00.");
            }
        }

        if (!issues.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, String.join(" ", issues));
        }
    }

    private boolean isBlankQuotationItem(QuotationItem item) {
        if (item == null) {
            return true;
        }

        return !hasText(item.getItemCode())
                && !hasText(item.getDescription())
                && !isPositive(item.getQuantity())
                && !isPositive(item.getPrice())
                && !isPositive(item.getLineTotal())
                && !isPositive(item.getFoc());
    }

    private boolean isPositive(BigDecimal value) {
        return value != null && value.compareTo(BigDecimal.ZERO) > 0;
    }

    private boolean hasText(String value) {
        return value != null && !value.trim().isEmpty();
    }

    private void validateStockBeforeApproval(Quotation quotation) {

        for (QuotationItem item : quotation.getItems()) {
            String itemCode = item.getItemCode();

            // Skip stock validation for free-text items
            if (itemCode == null || itemCode.trim().isEmpty()) {
                continue;
            }

            Long productId = resolveProductId(item);

            BigDecimal onHand = stockMovementRepo.getTotalAvailableStock(productId);
            BigDecimal qtnReserved = quotationRepo.sumReservedQuantity(itemCode);
            BigDecimal soReserved = salesOrderRepo.sumReservedQuantity(itemCode);
            BigDecimal invReserved = salesInvoiceRepo.sumDraftDirectSaleQuantity(itemCode);

            int totalReserved = (qtnReserved != null ? qtnReserved.intValue() : 0) +
                    (soReserved != null ? soReserved.intValue() : 0) +
                    (invReserved != null ? invReserved.intValue() : 0);

            int availableQty = (onHand != null ? onHand.intValue() : 0) - totalReserved;
            int requiredQty = item.getQuantity().intValue();

            if (availableQty < requiredQty) {
                // Now a Soft Reservation Rule: Do not block Quotations from being approved
                log.warn("Soft Reservation Warning: Insufficient stock for item {}. Available: {}, Required: {}",
                        item.getItemCode(), availableQty, requiredQty);
            }
        }
    }

    // -------------------------------------------------
    // 🕒 EXPIRY SCHEDULER
    // -------------------------------------------------
    @Scheduled(cron = "0 0 0 * * ?") // Runs daily at midnight
    public void expireOldQuotations() {
        log.info("Running Quotation Expiry Scheduler...");
        List<Quotation> expiredList = quotationRepo.findExpiredQuotations();

        int expiredCount = 0;
        for (Quotation qtn : expiredList) {
            QuotationStatus current = qtn.getStatus();
            // Safety: never expire a quotation already finalized downstream.
            if (current == QuotationStatus.DRAFT
                    || current == QuotationStatus.PENDING_APPROVAL
                    || current == QuotationStatus.APPROVED) {
                qtn.setStatus(QuotationStatus.EXPIRED);
                quotationRepo.save(qtn);
                log.info("Quotation {} expired automatically (Valid Till: {}, Prev Status: {})",
                        qtn.getQtnNo(), qtn.getValidTill(), current);
                expiredCount++;
            }
        }
        log.info("Quotation Expiry Scheduler finished. {} quotations expired.", expiredCount);
    }

    // -------------------------------------------------
    // 🟡 READ-ONLY STOCK CHECK (FOR UI)
    // -------------------------------------------------
    @Transactional(readOnly = true)
    public List<QuotationStockCheckDTO> checkStockForApproval(Long quotationId) {

        Quotation quotation = getQuotationById(quotationId);
        List<QuotationStockCheckDTO> result = new ArrayList<>();

        for (QuotationItem item : quotation.getItems()) {
            String itemCode = item.getItemCode();

            if (itemCode == null || itemCode.trim().isEmpty()) {
                QuotationStockCheckDTO dto = new QuotationStockCheckDTO();
                dto.setItemCode("N/A");
                dto.setItemName(item.getDescription());
                dto.setRequestedQty(item.getQuantity() != null ? item.getQuantity().intValue() : 0);
                dto.setAvailableQty(0);
                dto.setSufficient(true); // Treat free-text as sufficient
                result.add(dto);
                continue;
            }

            // QA-001: SERVICE products carry no inventory — always report as sufficient.
            com.billbull.backend.inventory.product.Product product =
                    productRepo.findByCodeAndIsActiveTrue(itemCode).orElse(null);
            if (product != null && product.isService()) {
                QuotationStockCheckDTO dto = new QuotationStockCheckDTO();
                dto.setItemCode(itemCode);
                dto.setItemName(item.getDescription());
                dto.setRequestedQty(item.getQuantity() != null ? item.getQuantity().intValue() : 0);
                dto.setAvailableQty(Integer.MAX_VALUE);
                dto.setSufficient(true);
                result.add(dto);
                continue;
            }

            Long productId = resolveProductId(item);

            BigDecimal onHand = stockMovementRepo.getTotalAvailableStock(productId);
            BigDecimal qtnReserved = quotationRepo.sumReservedQuantity(itemCode);
            BigDecimal soReserved = salesOrderRepo.sumReservedQuantity(itemCode);
            BigDecimal invReserved = salesInvoiceRepo.sumDraftDirectSaleQuantity(itemCode);

            int totalReserved = (qtnReserved != null ? qtnReserved.intValue() : 0) +
                    (soReserved != null ? soReserved.intValue() : 0) +
                    (invReserved != null ? invReserved.intValue() : 0);

            int availableQty = (onHand != null ? onHand.intValue() : 0) - totalReserved;

            BigDecimal requested = item.getQuantity();
            int requestedQty = requested != null ? requested.intValueExact() : 0;

            QuotationStockCheckDTO dto = new QuotationStockCheckDTO();
            dto.setItemCode(itemCode);
            dto.setItemName(item.getDescription());
            dto.setRequestedQty(requestedQty);
            dto.setAvailableQty(availableQty);
            dto.setSufficient(availableQty >= requestedQty);

            result.add(dto);
        }

        return result;
    }

    // -------------------------------------------------
    // HELPERS
    // -------------------------------------------------

    /**
     * Converted, invoiced and expired quotations keep their stored line values; every other
     * save allocates the footer discount server-side.
     */
    static boolean shouldAllocateFooterDiscount(Quotation existing) {
        if (existing == null || existing.getStatus() == null) {
            return true;
        }
        return existing.getStatus() != QuotationStatus.CONVERTED
                && existing.getStatus() != QuotationStatus.INVOICED
                && existing.getStatus() != QuotationStatus.EXPIRED;
    }

    /**
     * Recomputes subTotal, taxAmount, and totalAmount on the Quotation header. With
     * {@code allocate} the shared {@link FooterDiscountAllocator} first rewrites every line's
     * footer share, VAT and line total; otherwise the stored line values are summed as-is.
     * Either way the header identity is {@code total = Σ(lineTotal − tax + footer) − footer + Σtax}.
     * Package-private for tests.
     */
    void recalculateTotals(Quotation quotation, boolean allocate) {
        if (allocate && quotation.getItems() != null) {
            applyFooterDiscountAllocation(quotation);
        }

        BigDecimal subTotal = BigDecimal.ZERO;
        BigDecimal taxTotal = BigDecimal.ZERO;
        if (quotation.getItems() != null) {
            for (QuotationItem item : quotation.getItems()) {
                BigDecimal taxAmt = nzMoney(item.getTaxAmount());
                subTotal = subTotal.add(nzMoney(item.getLineTotal())).subtract(taxAmt)
                        .add(nzMoney(item.getFooterDiscount()));
                taxTotal = taxTotal.add(taxAmt);
            }
        }
        subTotal = subTotal.setScale(2, RoundingMode.HALF_UP);
        taxTotal = taxTotal.setScale(2, RoundingMode.HALF_UP);

        BigDecimal billDiscAmt = nzMoney(quotation.getBillDiscountAmount());
        BigDecimal billDiscPct = nzMoney(quotation.getBillDiscount());
        if (billDiscAmt.signum() == 0 && billDiscPct.signum() > 0) {
            billDiscAmt = subTotal.multiply(billDiscPct).divide(BigDecimal.valueOf(100))
                    .setScale(2, RoundingMode.HALF_UP);
        }

        quotation.setSubTotal(subTotal);
        quotation.setTaxAmount(taxTotal);
        quotation.setTotalAmount(subTotal.subtract(billDiscAmt).add(taxTotal).setScale(2, RoundingMode.HALF_UP));
    }

    private void applyFooterDiscountAllocation(Quotation quotation) {
        BigDecimal percent = quotation.getBillDiscount();
        FooterDiscountAllocator.DiscountType type = FooterDiscountAllocator.DiscountType.resolve(
                quotation.getBillDiscountType(), percent, quotation.getBillDiscountAmount());
        BigDecimal value = FooterDiscountAllocator.requestedValue(
                type, percent, quotation.getBillDiscountFixed(), quotation.getBillDiscountAmount());
        VatMode vatMode = quotation.getVatMode() == VatMode.INCLUSIVE ? VatMode.INCLUSIVE : VatMode.EXCLUSIVE;

        Map<String, Long> productIdByCode = new HashMap<>();
        FooterDiscountAllocator.Result result = FooterDiscountAllocator.allocateLines(
                quotation.getItems(),
                item -> new FooterDiscountAllocator.LineSpec(
                        item.getQuantity(),
                        item.getPrice(),
                        FooterDiscountAllocator.focInSellingUnit(item.getFoc(), item.getUnit(), item.getFocUnit(),
                                unit -> packingConversion(item.getItemCode(), unit, productIdByCode)),
                        item.getDiscount(),
                        item.getTaxRate(),
                        true),
                type, value, vatMode,
                (item, base, line) -> {
                    item.setFooterDiscount(line.footerShare());
                    item.setTaxAmount(line.taxAmount());
                    item.setLineTotal(line.lineTotal());
                });

        quotation.setVatMode(vatMode);
        quotation.setBillDiscountType(type.wireValue());
        quotation.setBillDiscount(type == FooterDiscountAllocator.DiscountType.PERCENT && percent != null
                ? percent.max(BigDecimal.ZERO).min(BigDecimal.valueOf(100))
                : BigDecimal.ZERO);
        quotation.setBillDiscountAmount(result.footerAmount());
    }

    private BigDecimal packingConversion(String itemCode, String unitName, Map<String, Long> productIdByCode) {
        if (!hasText(itemCode) || !hasText(unitName)) return null;
        Long productId = productIdByCode.computeIfAbsent(itemCode, code -> productRepo.findByCodeAndIsActiveTrue(code)
                .map(com.billbull.backend.inventory.product.Product::getId)
                .orElse(null));
        if (productId == null) return null;
        return packingRepo.findByProductId(productId).stream()
                .filter(p -> p.getUnit() != null && unitName.equalsIgnoreCase(p.getUnit().getName()))
                .findFirst()
                .map(ProductPacking::getConversion)
                .orElse(null);
    }

    private static BigDecimal nzMoney(BigDecimal v) {
        return v != null ? v : BigDecimal.ZERO;
    }

    private Long resolveProductId(QuotationItem item) {

        return productRepo.findByCodeAndIsActiveTrue(item.getItemCode())
                .orElseThrow(() -> new IllegalStateException(
                        "Active product not found for item code: " + item.getItemCode()))
                .getId();
    }

    // -------------------------------------------------
    // ATTACHMENTS
    // -------------------------------------------------
    public Quotation uploadAttachment(Long quotationId, MultipartFile file) throws IOException {

        Quotation quotation = getQuotationById(quotationId);

        QuotationAttachment attachment = new QuotationAttachment();
        attachment.setFileName(file.getOriginalFilename());
        attachment.setFileType(file.getContentType());
        attachment.setFileSize(file.getSize());
        attachment.setData(file.getBytes());
        attachment.setQuotation(quotation);

        quotation.getAttachments().add(attachment);

        Quotation saved = quotationRepo.save(quotation);
        initialize(saved);
        return saved;
    }

    // -------------------------------------------------
    // REVISIONS
    // -------------------------------------------------
    public Quotation createRevision(Long quotationId, String note)
            throws JsonProcessingException {

        Quotation current = getQuotationById(quotationId);

        QuotationRevision revision = new QuotationRevision();
        revision.setRevisionNumber(current.getRevisions().size() + 1);

        // The snapshot keeps the number the superseded version carried; the live
        // quotation moves on to "<base> Rev NN", so the newest version owns the
        // revised number (print, email and downstream SO/invoice links follow it).
        revision.setQtnNoDisplay(current.getQtnNo());
        current.setQtnNo(revisedQtnNo(current.getQtnNo(), revision.getRevisionNumber()));

        revision.setRevisionDate(LocalDate.now());
        revision.setFollowUpNote(note);
        revision.setStatusAtTime(current.getStatus());
        revision.setTotalAmountSnapshot(current.getTotalAmount());
        revision.setItemsSnapshotJson(objectMapper.writeValueAsString(current.getItems()));
        revision.setQuotation(current);

        current.getRevisions().add(0, revision);
        current.setStatus(QuotationStatus.DRAFT);
        // A revision is a new version: it needs its own submission and approval.
        current.copyWorkflowStampsFrom(null);

        Quotation saved = quotationRepo.save(current);
        initialize(saved);
        return saved;
    }

    static String revisedQtnNo(String qtnNo, int revisionNumber) {
        String base = SalesDocumentNumberingService.stripRevisionSuffix(qtnNo);
        return base + " Rev " + String.format("%02d", revisionNumber);
    }

    // -------------------------------------------------
    // PRODUCT LOOKUP
    // -------------------------------------------------
    @Transactional(readOnly = true)
    public List<SalesProductDTO> getProductsForSales() {
        return productRepo.findAllByIsActiveTrue()
                .stream()
                .map(this::mapToSalesProductDTO)
                .toList();
    }

    private SalesProductDTO mapToSalesProductDTO(Product product) {

        SalesProductDTO dto = new SalesProductDTO();
        dto.setId(product.getId());
        dto.setCode(product.getCode());
        dto.setName(product.getName());
        dto.setMaxDiscount(product.getMaxDiscount());
        dto.setSku(product.getSku());

        // ✅ Map barcode
        List<ProductBarcode> barcodes = barcodeRepo.findByProductId(product.getId());
        String barcodeStr = barcodes.stream()
                .map(ProductBarcode::getBarcode)
                .findFirst()
                .orElse("");
        dto.setBarcode(barcodeStr);

        // ✅ Map stock
        dto.setStock(stockMovementRepo.getTotalAvailableStock(product.getId()));
        // ✅ Map product image
        List<ProductMedia> mediaList = mediaRepo.findByProductId(product.getId());
        String primaryImage = mediaList.stream()
                .filter(ProductMedia::isPrimary)
                .map(ProductMedia::getImageUrl)
                .findFirst()
                .orElse(mediaList.stream().map(ProductMedia::getImageUrl).findFirst().orElse(null));

        dto.setPrimaryImage(primaryImage);

        SalesItemPricePolicy policy = activePricePolicy();
        pricingRepo.findByProductId(product.getId())
                .ifPresent(p -> dto.setPrice(SalesPriceResolver.resolve(p, policy)));

        taxRepo.findByProductId(product.getId())
                .ifPresent(t -> dto.setTaxRate(t.getSalesTax()));

        inventoryRepo.findByProductId(product.getId())
                .ifPresent(inv -> {
                    if (inv.getDefaultUnit() != null) {
                        dto.setUnit(inv.getDefaultUnit().getName());
                    }
                });

        // ✅ Fetch and map packing levels
        List<ProductPacking> packings = packingRepo.findByProductId(product.getId());
        List<PackingDTO> packingDTOs = packings.stream()
                .map(packing -> {
                    PackingDTO packingDTO = new PackingDTO();
                    packingDTO.setUnit(packing.getUnit() != null ? packing.getUnit().getName() : null);
                    packingDTO.setConversion(packing.getConversion());
                    packingDTO.setCost(packing.getCost());
                    packingDTO.setPrice(packing.getPrice());
                    return packingDTO;
                })
                .toList();
        dto.setPackings(packingDTOs);

        return dto;
    }

    // -------------------------------------------------
    // PRICE HISTORY
    // -------------------------------------------------
    @Transactional(readOnly = true)
    public List<QuotationHistoryDTO> getItemPriceHistory(String itemCode) {
        List<Quotation> recentQuotations = quotationRepo.findTopByItemCodeOrderByIdDesc(
                itemCode, org.springframework.data.domain.PageRequest.of(0, 3));

        return recentQuotations.stream().map(qtn -> {
            QuotationItem matchedItem = qtn.getItems().stream()
                    .filter(i -> itemCode.equals(i.getItemCode()))
                    .findFirst()
                    .orElse(null);

            BigDecimal price = matchedItem != null ? matchedItem.getPrice() : BigDecimal.ZERO;
            BigDecimal qty = matchedItem != null ? matchedItem.getQuantity() : BigDecimal.ZERO;

            return new QuotationHistoryDTO(
                    qtn.getQtnNo(),
                    qtn.getDate() != null ? qtn.getDate() : java.time.LocalDate.now(),
                    qty,
                    price);
        }).collect(java.util.stream.Collectors.toList());
    }

    // -------------------------------------------------
    // LAZY INIT
    // -------------------------------------------------
    private void enrichQuotationImages(List<Quotation> quotations) {
        List<String> codes = quotations.stream()
                .flatMap(q -> q.getItems().stream())
                .filter(i -> (i.getImage() == null || i.getImage().isBlank()) && i.getItemCode() != null && !i.getItemCode().isBlank())
                .map(QuotationItem::getItemCode)
                .distinct()
                .toList();

        if (codes.isEmpty()) return;

        Map<String, String> imageMap = new HashMap<>();
        mediaRepo.findPrimaryByProductCodesIn(codes)
                .forEach(m -> imageMap.put(m.getProduct().getCode(), m.getImageUrl()));

        quotations.forEach(q -> q.getItems().forEach(i -> {
            if ((i.getImage() == null || i.getImage().isBlank()) && i.getItemCode() != null) {
                String url = imageMap.get(i.getItemCode());
                if (url != null) i.setImage(url);
            }
        }));
    }

    private void initialize(Quotation quotation) {
        quotation.getItems().size();
        quotation.getAttachments().size();
        quotation.getRevisions().size();
        // QA-001: enrich each line with its product's type so the frontend can
        // short-circuit stock validation for SERVICE items on reload.
        enrichProductTypes(quotation);
    }

    private void enrichProductTypes(Quotation quotation) {
        if (quotation == null || quotation.getItems() == null) return;
        java.util.List<String> codes = quotation.getItems().stream()
                .map(QuotationItem::getItemCode)
                .filter(c -> c != null && !c.isBlank())
                .distinct()
                .toList();
        if (codes.isEmpty()) return;
        java.util.Map<String, com.billbull.backend.inventory.product.Product> productByCode = new java.util.HashMap<>();
        for (String code : codes) {
            productRepo.findByCodeAndIsActiveTrue(code)
                    .ifPresent(p -> productByCode.put(code, p));
        }
        quotation.getItems().forEach(i -> {
            com.billbull.backend.inventory.product.Product p = productByCode.get(i.getItemCode());
            if (p == null) return;
            if (p.getProductType() != null) i.setProductType(p.getProductType().name());
            // Service products are never batch-controlled (no inventory). For
            // stock products, mirror the master's batch/FEFO/min-expiry flags so
            // the SO conversion preserves batch-selection requirements.
            boolean isService = p.isService();
            i.setBatchControlled(!isService && p.isBatch());
            i.setFefoEnabled(p.isFefoEnabled());
            i.setMinExpiryDaysForSale(p.getMinExpiryDaysForSale());
            // Hydrate transient product identity fields so print templates can
            // render Brand, SKU, Product Name, Short Desc, Detailed Desc, and
            // Arabic Name without requiring an extra client-side fetch.
            if (i.getBrandName() == null && p.getBrand() != null) {
                i.setBrandName(p.getBrand().getName());
            }
            if (i.getProductName() == null) {
                i.setProductName(p.getName());
            }
            if (i.getSku() == null) {
                i.setSku(p.getSku());
            }
            if (i.getShortDesc() == null) {
                i.setShortDesc(p.getShortDesc());
            }
            if (i.getDetailedDesc() == null && p.getDetailedDesc() != null) {
                i.setDetailedDesc(p.getDetailedDesc());
            }
            if (i.getLocalName() == null) {
                i.setLocalName(p.getLocalName());
            }
        });
    }
}
