package com.billbull.backend.sales.invoice;

import com.billbull.backend.sales.common.FooterDiscountAllocator;
import com.billbull.backend.sales.common.VatMode;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import org.hibernate.Hibernate;
import org.springframework.http.HttpStatus;
import com.billbull.backend.sales.settings.CreditLimitPolicy;
import com.billbull.backend.sales.settings.SalesDocumentNumberingService;
import com.billbull.backend.sales.settings.SalesDocumentType;
import com.billbull.backend.sales.settings.SalesMode;
import com.billbull.backend.sales.settings.SalesSettings;
import com.billbull.backend.sales.settings.SalesSettingsService;
import jakarta.annotation.PostConstruct;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import com.billbull.backend.financials.generalledger.postingengine.PostingEngineService;
import com.billbull.backend.financials.receiptvoucher.ReceiptPurpose;
import com.billbull.backend.financials.receiptvoucher.ReceiptVoucher;
import com.billbull.backend.financials.receiptvoucher.ReceiptVoucherService;
import com.billbull.backend.sales.payment.Payment;
import com.billbull.backend.sales.payment.PaymentService;
import com.billbull.backend.sales.payment.PaymentStatus;
import com.billbull.backend.sales.payment.PaymentType;
import com.billbull.backend.financials.receiptvoucher.ReceiptVoucherService;
import com.billbull.backend.inventory.product.ProductBarcodeRepository;
import com.billbull.backend.sales.customerledger.CustomerRepository;
import com.billbull.backend.sales.customerledger.OpeningInvoice;
import com.billbull.backend.sales.customerledger.OpeningInvoiceRepository;
import com.billbull.backend.inventory.product.ProductMediaRepository;
import com.billbull.backend.inventory.batch.BatchAllocationStatus;
import com.billbull.backend.inventory.batch.BatchSelectionRequest;
import com.billbull.backend.inventory.batch.BatchSelectionService;
import com.billbull.backend.inventory.product.Product;
import com.billbull.backend.inventory.product.ProductPackingRepository;
import com.billbull.backend.inventory.product.ProductRepository;
import com.billbull.backend.inventory.stockavailability.StockAvailabilityResponse;
import com.billbull.backend.inventory.stockavailability.StockAvailabilityService;
import com.billbull.backend.inventory.warehouse.Bin;
import com.billbull.backend.inventory.warehouse.BinRepository;
import com.billbull.backend.inventory.warehouse.Warehouse;
import com.billbull.backend.inventory.warehouse.WarehouseRepository;
import com.billbull.backend.purchase.stockmovement.StockMovementRepository;
import com.billbull.backend.sales.delivery.DeliveryBatchSelectionResponse;
import com.billbull.backend.sales.delivery.DeliveryNote;
import com.billbull.backend.sales.delivery.DeliveryNoteItem;
import com.billbull.backend.sales.delivery.DeliveryNoteRepository;
import com.billbull.backend.sales.delivery.DeliveryNoteItemRequest;
import com.billbull.backend.sales.delivery.DeliveryNoteRequest;
import com.billbull.backend.sales.delivery.DeliveryNoteService;
import com.billbull.backend.settings.branch.Branch;
import com.billbull.backend.settings.branch.BranchAccessService;
import com.billbull.backend.settings.branch.BranchRepository;
import com.billbull.backend.util.DocumentOrderingUtil;
import com.billbull.backend.util.SearchLimit;
import com.billbull.backend.pos.dayclose.PosDayCloseRepository;

@Service
public class SalesInvoiceService {

    /** SLF4J, as in the sibling SalesInvoiceHistoryService. Currently used only by the finalized
     *  salesperson-attribution guard; the older System.out diagnostics in this class are untouched. */
    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(SalesInvoiceService.class);

    private final SalesInvoiceRepository invoiceRepo;
    private final PostingEngineService postingEngineService;
    private final DeliveryNoteService deliveryNoteService;
    private final SalesSettingsService settingsService;
    private final SalesDocumentNumberingService numberingService;
    private final StockAvailabilityService stockAvailabilityService;
    private final ReceiptVoucherService receiptVoucherService;
    private final com.billbull.backend.financials.receiptvoucher.ReceiptVoucherRepository receiptVoucherRepo;
    private final ProductRepository productRepo;
    private final ProductBarcodeRepository barcodeRepo;
    private final ProductMediaRepository productMediaRepository;
    private final ProductPackingRepository packingRepo;
    private final com.billbull.backend.sales.salesorder.SalesOrderRepository salesOrderRepository;
    private final com.billbull.backend.sales.quotation.QuotationRepository quotationRepository;
    private final DeliveryNoteRepository deliveryNoteRepository;
    private final CustomerRepository customerRepository;
    private final OpeningInvoiceRepository openingInvoiceRepository;
    private final WarehouseRepository warehouseRepository;
    private final BranchRepository branchRepository;
    private final BranchAccessService branchAccessService;
    private final com.billbull.backend.common.ownership.OwnershipAccessService ownershipAccessService;
    private final StockMovementRepository stockMovementRepo;
    private final BinRepository binRepo;
    private final BatchSelectionService batchSelectionService;
    private final PaymentService paymentService;
    private final com.billbull.backend.notification.NotificationEventPublisher notifPublisher;
    private final PosDayCloseRepository dayCloseRepository;
    private final com.billbull.backend.sales.advance.AdvanceApplicationService advanceApplicationService;
    private final com.billbull.backend.sales.invoice.history.SalesInvoiceHistoryService historyService;
    private final com.billbull.backend.inventory.warehouse.WarehouseSourceResolutionService warehouseSourceResolutionService;
    /**
     * Read-time merge of applied POS Administration corrections. Deliberately the low-level
     * {@code OverlayResolutionService} rather than {@code EffectiveCorrectionViewService}: it
     * depends on nothing but the overlay table, so wiring it here cannot introduce a bean cycle
     * through the POS session/correction services.
     */
    private final com.billbull.backend.pos.admin.OverlayResolutionService overlayResolutionService;
    private final jakarta.persistence.EntityManager entityManager;
    /** THE salesperson resolver, shared with POS checkout — see resolveBackOfficeSalesperson. */
    private final com.billbull.backend.hr.employees.SalespersonService salespersonService;

    /**
     * Price-level resolution (Pricing Phase 1). Setter-injected so the many hand-built test
     * instances keep compiling; null there means "don't stamp", exactly the pre-price-level save.
     */
    private com.billbull.backend.sales.pricing.PricingResolutionService pricingResolutionService;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    public void setPricingResolutionService(
            com.billbull.backend.sales.pricing.PricingResolutionService pricingResolutionService) {
        this.pricingResolutionService = pricingResolutionService;
    }

    /** The lines of the order / quotation / pro-forma an invoice was converted from (Pricing Phase 2.1). */
    private com.billbull.backend.sales.pricing.SourceDocumentPrices sourceDocumentPrices;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    public void setSourceDocumentPrices(com.billbull.backend.sales.pricing.SourceDocumentPrices sourceDocumentPrices) {
        this.sourceDocumentPrices = sourceDocumentPrices;
    }

    public SalesInvoiceService(SalesInvoiceRepository invoiceRepo,
            PostingEngineService postingEngineService,
            DeliveryNoteService deliveryNoteService,
            SalesSettingsService settingsService,
            com.billbull.backend.hr.employees.SalespersonService salespersonService,
            SalesDocumentNumberingService numberingService,
            StockAvailabilityService stockAvailabilityService,
            ReceiptVoucherService receiptVoucherService,
            com.billbull.backend.financials.receiptvoucher.ReceiptVoucherRepository receiptVoucherRepo,
            ProductRepository productRepo,
            ProductBarcodeRepository barcodeRepo,
            ProductMediaRepository productMediaRepository,
            ProductPackingRepository packingRepo,
            com.billbull.backend.sales.salesorder.SalesOrderRepository salesOrderRepository,
            com.billbull.backend.sales.quotation.QuotationRepository quotationRepository,
            DeliveryNoteRepository deliveryNoteRepository,
            CustomerRepository customerRepository,
            OpeningInvoiceRepository openingInvoiceRepository,
            WarehouseRepository warehouseRepository,
            BranchRepository branchRepository,
            BranchAccessService branchAccessService,
            com.billbull.backend.common.ownership.OwnershipAccessService ownershipAccessService,
            StockMovementRepository stockMovementRepo,
            BinRepository binRepo,
            BatchSelectionService batchSelectionService,
            PaymentService paymentService,
            com.billbull.backend.notification.NotificationEventPublisher notifPublisher,
            PosDayCloseRepository dayCloseRepository,
            com.billbull.backend.sales.advance.AdvanceApplicationService advanceApplicationService,
            com.billbull.backend.sales.invoice.history.SalesInvoiceHistoryService historyService,
            com.billbull.backend.inventory.warehouse.WarehouseSourceResolutionService warehouseSourceResolutionService,
            com.billbull.backend.pos.admin.OverlayResolutionService overlayResolutionService,
            jakarta.persistence.EntityManager entityManager) {
        this.warehouseSourceResolutionService = warehouseSourceResolutionService;
        this.historyService = historyService;
        this.invoiceRepo = invoiceRepo;
        this.postingEngineService = postingEngineService;
        this.deliveryNoteService = deliveryNoteService;
        this.settingsService = settingsService;
        this.salespersonService = salespersonService;
        this.numberingService = numberingService;
        this.stockAvailabilityService = stockAvailabilityService;
        this.receiptVoucherService = receiptVoucherService;
        this.receiptVoucherRepo = receiptVoucherRepo;
        this.productRepo = productRepo;
        this.barcodeRepo = barcodeRepo;
        this.productMediaRepository = productMediaRepository;
        this.packingRepo = packingRepo;
        this.salesOrderRepository = salesOrderRepository;
        this.quotationRepository = quotationRepository;
        this.deliveryNoteRepository = deliveryNoteRepository;
        this.customerRepository = customerRepository;
        this.openingInvoiceRepository = openingInvoiceRepository;
        this.warehouseRepository = warehouseRepository;
        this.branchRepository = branchRepository;
        this.branchAccessService = branchAccessService;
        this.ownershipAccessService = ownershipAccessService;
        this.stockMovementRepo = stockMovementRepo;
        this.binRepo = binRepo;
        this.batchSelectionService = batchSelectionService;
        this.paymentService = paymentService;
        this.notifPublisher = notifPublisher;
        this.dayCloseRepository = dayCloseRepository;
        this.advanceApplicationService = advanceApplicationService;
        this.overlayResolutionService = overlayResolutionService;
        this.entityManager = entityManager;
    }

    /**
     * Merges any applied {@code SALES_INVOICE} correction overlay over a detached copy of the
     * invoice, so a POS Administration customer/payment-mode correction shows up on the Sales
     * Invoice screens without the stored row ever being rewritten. Detaching first is what makes
     * that safe — the merged values can never be dirty-checked back into the database.
     *
     * <p>Public and called from the read endpoint rather than from {@link #getById(Long)}, because
     * {@code getById} is also used mid-transaction by POS checkout and delivery settlement:
     * evicting the invoice there drops the settlement's own pending update and lets two
     * concurrent settlements both post (caught by {@code PosDeliverySettlementConcurrencyIT}).
     * Write flows therefore keep the managed entity; only the API read path merges the overlay.
     */
    public SalesInvoice withCorrections(SalesInvoice invoice) {
        if (invoice == null) return null;
        entityManager.detach(invoice);
        return overlayResolutionService.resolveOverlay(
                com.billbull.backend.pos.admin.CorrectionTargetType.SALES_INVOICE, invoice.getId(), invoice);
    }

    /** Bulk variant of {@link #withCorrections(SalesInvoice)} — one overlay query for the page. */
    private List<SalesInvoice> withCorrections(List<SalesInvoice> invoices) {
        if (invoices == null || invoices.isEmpty()) return invoices;
        invoices.forEach(entityManager::detach);
        return overlayResolutionService.resolveOverlays(
                com.billbull.backend.pos.admin.CorrectionTargetType.SALES_INVOICE, invoices, SalesInvoice::getId);
    }

    // ----------------------------
    // STARTUP MIGRATION
    // ----------------------------
    @PostConstruct
    @Transactional
    public void fixSplitPaymentModesOnStartup() {
        java.util.List<com.billbull.backend.sales.payment.Payment> splitPayments =
                paymentService.getAllWithSplitGroupId();
        java.util.Map<String, java.util.List<com.billbull.backend.sales.payment.Payment>> byGroup =
                splitPayments.stream()
                        .collect(java.util.stream.Collectors.groupingBy(
                                com.billbull.backend.sales.payment.Payment::getSplitGroupId));
        for (java.util.Map.Entry<String, java.util.List<com.billbull.backend.sales.payment.Payment>> entry : byGroup.entrySet()) {
            java.util.List<com.billbull.backend.sales.payment.Payment> group = entry.getValue();
            java.util.List<String> modes = group.stream()
                    .map(com.billbull.backend.sales.payment.Payment::getPaymentMode)
                    .filter(m -> m != null && !m.isBlank() && !m.equalsIgnoreCase("Credit"))
                    .distinct()
                    .collect(java.util.stream.Collectors.toList());
            if (modes.size() <= 1) continue;
            String combinedMode = String.join(" + ", modes);
            String linkedInvoice = group.stream()
                    .map(com.billbull.backend.sales.payment.Payment::getLinkedInvoice)
                    .filter(s -> s != null && !s.isBlank())
                    .findFirst().orElse(null);
            if (linkedInvoice == null) continue;
            invoiceRepo.findByInvoiceNumber(linkedInvoice).ifPresent(invoice -> {
                if (!combinedMode.equals(invoice.getPaymentMode())) {
                    invoice.setPaymentMode(combinedMode);
                    invoiceRepo.save(invoice);
                }
            });
        }
    }

    // ----------------------------
    // CUSTOMER OUTSTANDING BALANCE
    // ----------------------------
    /**
     * Returns the total outstanding balance for a customer:
     * - sum of unpaid/non-cancelled SalesInvoice.balance records
     * - plus any remaining opening balance from migrated AR (Customer.balance)
     *
     * Used by the sales screen to show "Previous Outstanding" before a new invoice.
     */
    public Map<String, Object> getCustomerOutstanding(String customerCode) {
        // A customer outside the caller's branch scope (the customer search rule) reads as a
        // customer with nothing owing, the same answer an unknown code gets.
        if (customerRepository.codesInScope(java.util.Collections.singletonList(customerCode),
                branchAccessService.currentSearchScope()).isEmpty()) {
            Map<String, Object> none = new java.util.HashMap<>();
            none.put("outstanding", 0.0);
            none.put("invoiceOutstanding", 0.0);
            none.put("openingBalance", 0.0);
            none.put("lastPurchaseDate", null);
            return none;
        }
        Double invoiceOutstanding = invoiceRepo.findOutstandingBalanceByCustomerCode(customerCode);
        double invoiceAmt = invoiceOutstanding != null ? invoiceOutstanding : 0.0;

        // QA-035: unpaid amounts live in OpeningInvoice rows (one per migrated AR bill).
        // Customer.balance is only the seeded total at creation and does not decrement
        // as opening invoices get settled, so it cannot be used as the live opening
        // outstanding. Sum each opening invoice's current outstanding instead — this
        // mirrors what the Customer Ledger screen displays.
        double openingBalance = openingInvoiceRepository.findByCustomer_Code(customerCode).stream()
                .mapToDouble(this::resolveOpeningInvoiceOutstanding)
                .sum();

        double total = BigDecimal.valueOf(invoiceAmt + openingBalance)
                .setScale(2, RoundingMode.HALF_UP).doubleValue();

        java.time.LocalDate lastPurchaseDate = invoiceRepo.findLastPurchaseDateByCustomerCode(customerCode);

        Map<String, Object> result = new java.util.HashMap<>();
        result.put("outstanding", total);
        result.put("invoiceOutstanding", BigDecimal.valueOf(invoiceAmt).setScale(2, RoundingMode.HALF_UP).doubleValue());
        result.put("openingBalance", BigDecimal.valueOf(openingBalance).setScale(2, RoundingMode.HALF_UP).doubleValue());
        result.put("lastPurchaseDate", lastPurchaseDate);
        return result;
    }

    /** Open (balance > 0, non-cancelled) invoices for a customer, oldest first — for payment allocation pickers. */
    public List<SalesInvoice> getOpenInvoicesForCustomer(String customerCode) {
        return invoiceRepo.findOutstandingByCustomerCodeOrderByInvoiceDateAsc(customerCode);
    }

    private double resolveOpeningInvoiceOutstanding(OpeningInvoice invoice) {
        BigDecimal outstanding = invoice.getOutstanding();
        if (outstanding == null) {
            outstanding = invoice.getAmount();
        }
        if (outstanding == null || outstanding.compareTo(BigDecimal.ZERO) <= 0) {
            return 0.0;
        }
        return outstanding.doubleValue();
    }

    // ----------------------------
    // GENERATE INVOICE NUMBER
    // ----------------------------
    public String generateInvoiceNumber() {
        return numberingService.preview(SalesDocumentType.SALES_INVOICE);
    }

    // ----------------------------
    // CREATE / UPDATE
    // ----------------------------
    @Transactional
    public SalesInvoice save(SalesInvoice invoice) {
        SalesInvoice existing = invoice.getId() != null ? invoiceRepo.findById(invoice.getId()).orElse(null) : null;

        // Return credit applied to this invoice is owned by the allocation ledger, not by the
        // client. An editor round-trip that omits the field would otherwise null it and hand
        // finalizeInvoiceTotals a zero credit, restoring a balance a return had already cleared
        // until the next recompute happened to run. Restored from the persisted row, like the
        // salesperson attribution below.
        if (existing != null) {
            invoice.setReturnCredited(existing.getReturnCredited());
        }

        // Workflow stamps (who confirmed / cancelled, and why) are server-owned: restored from the
        // stored row, never taken from the payload. Cancelling goes through cancel(), which
        // reverses the ledger and delivery note; a cancelled invoice is final.
        if (existing != null && existing.getStatus() == SalesInvoiceStatus.CANCELLED) {
            throw new IllegalStateException("Cancelled invoice " + existing.getInvoiceNumber() + " cannot be edited.");
        }
        if (invoice.getStatus() == SalesInvoiceStatus.CANCELLED) {
            throw new IllegalArgumentException("Cancel an invoice with the Cancel action, not by saving it as cancelled.");
        }
        invoice.copyWorkflowStampsFrom(existing);

        // A POS Pro-forma Invoice out for delivery is finalized only by Delivery Settlement, which
        // converts it on the settlement date and session and releases its stock hold. Editing or
        // confirming it here would post a sale behind that workflow's back. The PI markers
        // themselves belong to the POS workflow, never to a save payload.
        assertNotPendingProforma(existing);
        invoice.setPosProformaPending(existing != null ? existing.getPosProformaPending() : null);
        invoice.setPosProformaIssuedAt(existing != null ? existing.getPosProformaIssuedAt() : null);
        invoice.setPosProformaConvertedAt(existing != null ? existing.getPosProformaConvertedAt() : null);

        // History: snapshot the diff BEFORE the mutations below (branch snapshot, totals
        // recalculation, numbering) rewrite `invoice`. `existing` is a separately-loaded
        // instance, so it still holds the persisted values at this point. The events
        // themselves are emitted after the save succeeds.
        final boolean historyIsCreate = existing == null;
        final java.util.List<String> historyChanges = historyIsCreate
                ? java.util.List.of()
                : historyService.diff(existing, invoice);
        final String priorLinkedQuotation = existing == null ? null : existing.getLinkedQuotation();
        final String priorLinkedProforma = existing == null ? null : existing.getLinkedProforma();
        final String priorLinkedSalesOrder = existing == null ? null : existing.getLinkedSalesOrder();
        final String priorLinkedDeliveryNote = existing == null ? null : existing.getLinkedDeliveryNote();

        if (invoice.getInvoiceDate() != null) {
            Long checkBranchId = existing != null ? existing.getBranchId() : (invoice.getBranchId() != null ? invoice.getBranchId() : branchAccessService.getRequiredCurrentUserBranch().getId());
            if (dayCloseRepository.existsByBranchIdAndCloseDate(checkBranchId, invoice.getInvoiceDate())) {
                throw new org.springframework.web.server.ResponseStatusException(
                        org.springframework.http.HttpStatus.FORBIDDEN,
                        "Cannot create or modify invoices for a closed business day.");
            }
        }

        if (existing != null) {
            branchAccessService.assertTransactionBranchAccessible(existing.getBranchId(), "Sales Invoice");
            if (existing.getStatus() == SalesInvoiceStatus.POSTED) {
                throw new org.springframework.web.server.ResponseStatusException(
                        org.springframework.http.HttpStatus.BAD_REQUEST,
                        "Posted invoices cannot be modified. Create a reversal instead.");
            }
        }

        rejectItemCodesSharedByProducts(invoice);

        Branch resolvedBranch = resolveBranchForSave(existing);
        applyBranchSnapshot(invoice, existing, resolvedBranch);
        validateInvoiceWarehouses(invoice, resolvedBranch != null ? resolvedBranch.getId() : null);

        SalesSettings settings = settingsService.getSettings();

        // Price levels: resolve the transaction's level (explicit → customer default → default) on
        // the trusted branch, fill lines that arrive without a price and record how every line was
        // priced. Charged prices the client sent are kept (manual overrides stay subject to the
        // existing minimum-price controls). Before the totals loop so a filled price is totalled.
        // A line unchanged since the last save keeps its pricing record, and one carrying the price
        // of the order / quotation / pro-forma it came from is priced by that document.
        if (pricingResolutionService != null) {
            pricingResolutionService.applyToInvoice(invoice,
                    resolvedBranch != null ? resolvedBranch.getId() : invoice.getBranchId(),
                    settings != null ? settings.getSalesItemPricePolicy() : null,
                    existing != null ? existing.getPriceLevelId() : null,
                    existing != null
                            ? com.billbull.backend.sales.pricing.PricingModels.CarriedPrice.of(existing.getItems())
                            : java.util.List.of(),
                    sourceDocumentPrices != null
                            ? sourceDocumentPrices.forDocuments(invoice.getLinkedQuotation(),
                                    invoice.getLinkedSalesOrder(), invoice.getLinkedProforma())
                            : java.util.List.of());
        }

        if (invoice.getId() == null) {
            invoice.setInvoiceNumber(numberingService.resolveNumberForCreate(
                    SalesDocumentType.SALES_INVOICE,
                    invoice.getInvoiceNumber()));
            invoice.setFastSale(settings.getSalesMode() == SalesMode.FAST_SALE);
        } else if (existing != null) {
            invoice.setInvoiceNumber(numberingService.resolveNumberForUpdate(
                    SalesDocumentType.SALES_INVOICE,
                    existing.getInvoiceNumber(),
                    invoice.getInvoiceNumber()));
            invoice.setFastSale(existing.isFastSale());
        }

        // Calculate totals from items
        BigDecimal subTotal = BigDecimal.ZERO;
        BigDecimal taxTotal = BigDecimal.ZERO;
        List<DeliveryNoteItem> linkedDeliveryItems = loadLinkedDeliveryItems(invoice);

        // POS / Fast-Sale checkout never sends a per-line warehouse (the cashier
        // picks neither warehouse nor bin). Without one, auto-delivery later fails
        // hard with "Auto-delivery requires a warehouse on every item", the
        // updateStatus transaction rolls back, payment never records, and the
        // invoice is left stranded as DRAFT with Paid=0. Resolve the branch's
        // default warehouse once and stamp it onto every stock line that lacks
        // one, so downstream batch/bin assignment and auto-DN have a location.
        Long branchDefaultWarehouseId = resolveBranchDefaultWarehouseId(
                resolvedBranch != null ? resolvedBranch.getId() : invoice.getBranchId());

        Long resolvedSourceWarehouseId = branchDefaultWarehouseId;
        // FOC quantity converted into the selling unit, captured while each line's product is
        // already loaded below, so the footer-discount allocation can value FOC server-side.
        java.util.Map<SalesInvoiceItem, BigDecimal> focInSellingUnit = new java.util.IdentityHashMap<>();
        if (invoice.getItems() != null) {
            java.util.List<com.billbull.backend.inventory.warehouse.WarehouseResolutionItem> resolutionItems = new java.util.ArrayList<>();
            for (SalesInvoiceItem item : invoice.getItems()) {
                if (item.isVoided()) {
                    continue;
                }
                Product product = item.getItemCode() != null
                        ? productRepo.findByCodeAndIsActiveTrue(item.getItemCode()).orElse(null)
                        : null;
                if (item.getWarehouseId() == null && product != null && !product.isService()) {
                    int requiredQty = resolveBaseQty(product.getId(), item.getUnit(), item.getQuantity() != null ? item.getQuantity() : 0)
                            + resolveBaseQty(product.getId(), item.getUnit(), item.getFoc() != null ? item.getFoc() : 0);
                    if (requiredQty > 0) {
                        resolutionItems.add(new com.billbull.backend.inventory.warehouse.WarehouseResolutionItem(product.getId(), requiredQty));
                    }
                }
            }

            if (!resolutionItems.isEmpty()) {
                // POS sells only from the branch's default warehouse — it never switches to another
                // warehouse behind the cashier's back. Every other sales type keeps the existing
                // automatic resolution across the branch's active warehouses.
                boolean posSale = com.billbull.backend.sales.invoice.SalesType.POS_SALE.equals(invoice.getSalesType());
                com.billbull.backend.inventory.warehouse.WarehouseResolutionResult resolutionResult = 
                        warehouseSourceResolutionService.resolveSourceWarehouseForTransaction(
                                resolvedBranch != null ? resolvedBranch.getId() : invoice.getBranchId(),
                                resolutionItems,
                                branchDefaultWarehouseId,
                                settings.isStockCheckRequired(),
                                !posSale
                        );
                if (resolutionResult == null) {
                    if (posSale) {
                        throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                                "Insufficient available stock in the branch default warehouse for the requested items.");
                    }
                    throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                            "Insufficient available stock for the requested items in any single eligible warehouse for this branch.");
                }
                resolvedSourceWarehouseId = resolutionResult.getWarehouseId();
            }

            for (SalesInvoiceItem item : invoice.getItems()) {
                item.setSalesInvoice(invoice);

                // Voided POS lines are retained for the receipt/audit/reports only —
                // they add nothing to totals and reserve no batch/stock.
                if (item.isVoided()) {
                    continue;
                }

                DeliveryNoteItem linkedDeliveryItem = findMatchingDeliveryItem(item, linkedDeliveryItems);
                if (linkedDeliveryItem != null) {
                    linkedDeliveryItems.remove(linkedDeliveryItem);
                    hydrateInvoiceItemFromDeliveryNote(item, linkedDeliveryItem);
                }
                normalizeInvoiceItemFinancials(item, linkedDeliveryItem != null,
                        Boolean.TRUE.equals(invoice.getTaxInclusive()));

                Product product = item.getItemCode() != null
                        ? productRepo.findByCodeAndIsActiveTrue(item.getItemCode()).orElse(null)
                        : null;

                // Default warehouse from the branch when the line carries none.
                // Service products own no stock, so they don't need a location.
                if (item.getWarehouseId() == null && resolvedSourceWarehouseId != null
                        && (product == null || !product.isService())) {
                    item.setWarehouseId(resolvedSourceWarehouseId);
                }
                if (product != null && product.isBatch()) {
                    int requiredQty = resolveBaseQty(product.getId(), item.getUnit(),
                            item.getQuantity() != null ? item.getQuantity() : 0)
                            + resolveBaseQty(product.getId(), item.getUnit(), item.getFoc() != null ? item.getFoc() : 0);
                    assignBatchBinIfNeeded(item, product, requiredQty);
                }
                focInSellingUnit.put(item, resolveFocInSellingUnit(product, item));

                BigDecimal netAmount = nz(item.getNetAmount());
                BigDecimal taxAmount = nz(item.getTaxAmount());
                BigDecimal footerDisc = nz(item.getFooterDiscount());

                subTotal = subTotal.add(netAmount).subtract(taxAmount).add(footerDisc);
                taxTotal = taxTotal.add(taxAmount);
            }
        }

        // Footer discount: the server allocates it across the lines and the line money it
        // writes replaces whatever the client sent (docs/footer-discount-audit-2026-10-01.md).
        // Finalized documents and POS sales keep the legacy path - see shouldAllocateFooterDiscount.
        if (invoice.getItems() != null && shouldAllocateFooterDiscount(invoice, existing)) {
            FooterDiscountAllocator.Result allocation = applyFooterDiscountAllocation(invoice, focInSellingUnit);
            subTotal = allocation.subTotal();
            taxTotal = allocation.taxTotal();
        }

        // Finalize header money (subtotal/tax/discount/total/balance) + paid guard.
        // Pure arithmetic, extracted for characterization testing.
        finalizeInvoiceTotals(invoice, subTotal, taxTotal);
        BigDecimal total = nz(invoice.getInvoiceTotal());
        BigDecimal paid = nz(invoice.getAmountPaid());

        // Fetch settings ONCE for this entire request — passed through the call chain
        // to avoid redundant DB hits. (Already fetched at the top of the method)

        // Status logic
        if (invoice.getStatus() == null) {
            invoice.setStatus(SalesInvoiceStatus.DRAFT);
        }

        SalesInvoiceStatus intendedStatus = invoice.getStatus();

        // Update status based on payment
        if (paid.compareTo(total) >= 0 && total.signum() > 0) {
            intendedStatus = SalesInvoiceStatus.PAID;
        } else if (paid.signum() > 0 && paid.compareTo(total) < 0) {
            intendedStatus = SalesInvoiceStatus.PARTIALLY_PAID;
        }

        boolean isAlreadyFinalized = (invoice.getId() != null) && invoiceRepo.findById(invoice.getId())
                .map(inv -> inv.getStatus() != SalesInvoiceStatus.DRAFT
                        && inv.getStatus() != SalesInvoiceStatus.CANCELLED)
                .orElse(false);

        boolean isNewlyFinalized = intendedStatus != SalesInvoiceStatus.DRAFT
                && intendedStatus != SalesInvoiceStatus.CANCELLED && !isAlreadyFinalized;

        if (isNewlyFinalized) {
            // To ensure updateStatus handles the logic, we temporarily save it as DRAFT
            invoice.setStatus(SalesInvoiceStatus.DRAFT);
        } else {
            invoice.setStatus(intendedStatus);
        }

        // ENFORCE INTEGRITY: Invoices never deduct stock directly; we defer to Delivery
        // Notes

        // Capture salesperson from audit createdBy when not explicitly set
        if (invoice.getId() == null && (invoice.getSalesperson() == null || invoice.getSalesperson().isBlank())) {
            String principal = org.springframework.security.core.context.SecurityContextHolder
                    .getContext().getAuthentication() != null
                    ? org.springframework.security.core.context.SecurityContextHolder
                            .getContext().getAuthentication().getName()
                    : null;
            if (principal != null && !principal.isBlank()) {
                invoice.setSalesperson(principal);
            }
        }

        // Back-office salesperson attribution. The client names a candidate by id (or code); the
        // identity actually written is re-read from the employee row by the SAME resolver the POS
        // checkout uses, so a back-office caller cannot attribute a sale to an inactive or
        // ineligible employee through a laxer door. A null id means "not attributed", which is the
        // pre-Phase-2 shape and stays legal — back-office attribution is opt-in per tenant.
        //
        // Deliberately BEFORE preserveFinalizedSalespersonAttribution: on a finalized invoice that
        // guard then restores the persisted values over whatever was just resolved, keeping
        // commission history immutable exactly as it is today.
        inheritSalesOrderSalesperson(invoice);
        resolveBackOfficeSalesperson(invoice);

        preserveFinalizedSalespersonAttribution(invoice, existing);

        SalesInvoice saved = invoiceRepo.save(invoice);

        // History (best-effort; the service swallows its own failures so the trail can
        // never roll back the invoice).
        if (historyIsCreate) {
            historyService.recordCreated(saved);
        } else {
            historyService.recordUpdated(saved, historyChanges);
        }
        recordNewLinkEvents(saved, priorLinkedQuotation, priorLinkedProforma,
                priorLinkedSalesOrder, priorLinkedDeliveryNote);

        if (shouldCreateDraftPickingNote(saved, settings)) {
            autoGenerateDeliveryNote(saved, settings);
        }

        if (isNewlyFinalized) {
            // Trigger doUpdateStatus with the already-fetched settings (single DB fetch
            // per request — avoids a redundant getSettings() call inside updateStatus).
            doUpdateStatus(saved.getId(), intendedStatus, settings);

            // Auto-update linked Sales Order to INVOICED
            String linkedQtnNo = saved.getLinkedQuotation();
            if (saved.getLinkedSalesOrder() != null && !saved.getLinkedSalesOrder().isBlank()) {
                java.util.Optional<com.billbull.backend.sales.salesorder.SalesOrder> linkedSO =
                        salesOrderRepository.findBySoNumber(saved.getLinkedSalesOrder());
                linkedSO.ifPresent(so -> {
                    if (so.getStatus() == com.billbull.backend.sales.salesorder.SalesOrderStatus.CANCELLED) {
                        throw new IllegalStateException("Sales order " + so.getSoNumber() + " is cancelled and cannot be invoiced.");
                    }
                    so.setStatus(com.billbull.backend.sales.salesorder.SalesOrderStatus.INVOICED);
                    salesOrderRepository.save(so);
                    // Release any RESERVED batch allocations that were held against the SO.
                    // The invoice's own DN has already consumed (or will consume) the actual
                    // batches, so the SO-level reservations are orphaned at this point.
                    batchSelectionService.releaseSalesOrder(so.getId());
                });
                // If the invoice was reached via SO and the SO came from a quotation,
                // surface that quotation here so it gets stamped Invoiced too.
                if ((linkedQtnNo == null || linkedQtnNo.isBlank()) && linkedSO.isPresent()) {
                    String soQtn = linkedSO.get().getLinkedQuotation();
                    if (soQtn != null && !soQtn.isBlank()) {
                        linkedQtnNo = soQtn;
                    }
                }
            }

            // Auto-update linked Quotation to INVOICED (covers both direct
            // Quotation→Invoice and Quotation→SO→Invoice flows). This is what
            // surfaces 'Invoiced' instead of 'Converted' on the quotation list.
            if (linkedQtnNo != null && !linkedQtnNo.isBlank()) {
                quotationRepository.updateStatusByQtnNo(
                        linkedQtnNo,
                        com.billbull.backend.sales.quotation.QuotationStatus.INVOICED);
            }

            // Publish Notification
            notifPublisher.newSalesInvoice(
                    saved.getInvoiceNumber(),
                    saved.getCustomerName(),
                    String.format("AED %,.2f", saved.getInvoiceTotal() != null ? saved.getInvoiceTotal() : 0.0),
                    saved.getSalesperson() != null ? saved.getSalesperson() : "System"
            );
        }

        if (isNewlyFinalized && paid.signum() > 0) {
            SalesInvoice refreshed = getById(saved.getId());

            // QA-032: when this invoice originates from a Sales Order that
            // already collected an advance, the advance was posted via a
            // ReceiptVoucher at the time the SO was confirmed. Re-link those
            // advance vouchers to this invoice (rather than creating a new
            // receipt) so the cash isn't double-counted. The "new payment"
            // RV is only created for whatever the user collected on top of
            // the carried advance.
            BigDecimal remainingPaidToReceipt = paid;

            // QA-032 (SO-carried advance): re-link ReceiptVouchers already posted
            // against this invoice's Sales Order, so the cash isn't double-counted.
            if (refreshed.getLinkedSalesOrder() != null && !refreshed.getLinkedSalesOrder().isBlank()) {
                com.billbull.backend.sales.salesorder.SalesOrder linkedSo =
                        salesOrderRepository.findBySoNumber(refreshed.getLinkedSalesOrder()).orElse(null);
                if (linkedSo != null) {
                    java.util.List<com.billbull.backend.financials.receiptvoucher.ReceiptVoucher> soAdvances =
                            receiptVoucherRepo.findBySalesOrderIdOrderByDateDesc(linkedSo.getId());
                    remainingPaidToReceipt = applyCustomerAdvances(refreshed, soAdvances, remainingPaidToReceipt);
                }
            }

            // General advances (no Sales Order link) — e.g. collected via the
            // "Receive Advance" tab. Applied FIFO (oldest first) against whatever
            // of this invoice's paid amount the SO-advance step above didn't cover.
            if (remainingPaidToReceipt.compareTo(new BigDecimal("0.01")) > 0
                    && refreshed.getCustomerCode() != null && !refreshed.getCustomerCode().isBlank()) {
                java.util.List<com.billbull.backend.financials.receiptvoucher.ReceiptVoucher> generalAdvances =
                        receiptVoucherRepo.findByCustomerCodeAndPurposeOrderByDateAsc(
                                refreshed.getCustomerCode(),
                                com.billbull.backend.financials.receiptvoucher.ReceiptPurpose.ADVANCE_RECEIVED);
                remainingPaidToReceipt = applyCustomerAdvances(refreshed, generalAdvances, remainingPaidToReceipt);
            }

            if (remainingPaidToReceipt.compareTo(new BigDecimal("0.01")) > 0) {
                createSalesPaymentForInvoice(
                        refreshed,
                        remainingPaidToReceipt,
                        refreshed.getPaymentMode(),
                        "Initial receipt for INV: " + refreshed.getInvoiceNumber(),
                        refreshed.getInvoiceDate(),
                        null,   // bankAccount — not applicable for initial receipt
                        null);  // chequeDate  — not applicable for initial receipt
            }
        }

        // Settle the invoice's remaining OUTSTANDING BALANCE (not just cash
        // collected at sale time) against the customer's open advances. Covers
        // invoices posted on credit (Paid = 0) for a customer who already has
        // an advance sitting on account — the block above only reconciles cash
        // handed over *at this invoice's own creation*, so an unpaid invoice
        // never reached it and the customer's advance sat unused forever.
        if (isNewlyFinalized) {
            SalesInvoice withBalance = getById(saved.getId());
            BigDecimal outstandingBalance = withBalance.getBalance() != null ? withBalance.getBalance() : BigDecimal.ZERO;
            if (outstandingBalance.compareTo(new BigDecimal("0.01")) > 0
                    && withBalance.getCustomerCode() != null && !withBalance.getCustomerCode().isBlank()) {
                java.util.List<com.billbull.backend.financials.receiptvoucher.ReceiptVoucher> generalAdvances =
                        receiptVoucherRepo.findByCustomerCodeAndPurposeOrderByDateAsc(
                                withBalance.getCustomerCode(),
                                com.billbull.backend.financials.receiptvoucher.ReceiptPurpose.ADVANCE_RECEIVED);
                applyCustomerAdvances(withBalance, generalAdvances, outstandingBalance);
            }
        }

        // Handle Linking "Before Sale" Delivery Notes
        if (invoice.getLinkedDeliveryNote() != null && !invoice.getLinkedDeliveryNote().isBlank() &&
                (invoice.getSalesType() != SalesType.DIRECT_SALE)) {
            String[] dnNumbersArray = invoice.getLinkedDeliveryNote().split(",");
            List<String> dnNumbers = new ArrayList<>();
            for (String dnNo : dnNumbersArray) {
                dnNumbers.add(dnNo.trim());
            }
            deliveryNoteService.linkDeliveryNotesToInvoice(dnNumbers, saved);
        }

        return getById(saved.getId());
    }

    /**
     * The advance still open (received, not yet applied to any invoice) on a Sales Order —
     * what a POS checkout of that order must not collect a second time.
     */
    @Transactional(readOnly = true)
    public BigDecimal openSalesOrderAdvance(String soNumber) {
        if (soNumber == null || soNumber.isBlank()) return BigDecimal.ZERO;
        com.billbull.backend.sales.salesorder.SalesOrder so =
                salesOrderRepository.findBySoNumber(soNumber).orElse(null);
        if (so == null) return BigDecimal.ZERO;
        java.util.List<com.billbull.backend.financials.receiptvoucher.ReceiptVoucher> soAdvances =
                receiptVoucherRepo.findBySalesOrderIdOrderByDateDesc(so.getId());
        BigDecimal open = BigDecimal.ZERO;
        java.util.Map<String, java.util.List<com.billbull.backend.sales.advance.AdvanceApplicationService.AdvanceBalance>> byCustomer =
                new java.util.HashMap<>();
        for (com.billbull.backend.financials.receiptvoucher.ReceiptVoucher rv : soAdvances) {
            if (rv.getSalesInvoiceId() != null || rv.getCustomerCode() == null) continue;
            open = open.add(byCustomer
                    .computeIfAbsent(rv.getCustomerCode(), advanceApplicationService::findOpenAdvances)
                    .stream()
                    .filter(a -> a.receiptId().equals(rv.getId()))
                    .map(com.billbull.backend.sales.advance.AdvanceApplicationService.AdvanceBalance::openBalance)
                    .findFirst()
                    .orElse(BigDecimal.ZERO));
        }
        return open.setScale(2, RoundingMode.HALF_UP);
    }

    /**
     * Completes the Sales Order side of an invoice that was posted outside {@link #save} — the POS
     * checkout and the PI Flow conversion post through {@link #updateStatus}, which (unlike save)
     * knows nothing about a linked order. Mirrors what save() does for a newly finalized invoice
     * with a linked Sales Order: the order becomes INVOICED, its batch reservations are released
     * (the invoice's own delivery consumed the real batches), the order's quotation is stamped
     * INVOICED, and any advance received on the order is applied to the invoice's balance so the
     * customer is not asked for it twice.
     *
     * <p>No-op for an invoice that is not linked to a Sales Order, or is still DRAFT/CANCELLED.
     */
    @Transactional
    public void completeSalesOrderConversion(Long invoiceId) {
        SalesInvoice invoice = invoiceRepo.findById(invoiceId).orElse(null);
        if (invoice == null || invoice.getLinkedSalesOrder() == null || invoice.getLinkedSalesOrder().isBlank()) {
            return;
        }
        if (invoice.getStatus() == SalesInvoiceStatus.DRAFT || invoice.getStatus() == SalesInvoiceStatus.CANCELLED) {
            return;
        }
        com.billbull.backend.sales.salesorder.SalesOrder so =
                salesOrderRepository.findBySoNumber(invoice.getLinkedSalesOrder()).orElse(null);
        if (so == null) return;
        if (so.getStatus() == com.billbull.backend.sales.salesorder.SalesOrderStatus.CANCELLED) {
            throw new IllegalStateException("Sales order " + so.getSoNumber() + " is cancelled and cannot be invoiced.");
        }

        so.setStatus(com.billbull.backend.sales.salesorder.SalesOrderStatus.INVOICED);
        salesOrderRepository.save(so);
        batchSelectionService.releaseSalesOrder(so.getId());
        if (so.getLinkedQuotation() != null && !so.getLinkedQuotation().isBlank()) {
            quotationRepository.updateStatusByQtnNo(
                    so.getLinkedQuotation(),
                    com.billbull.backend.sales.quotation.QuotationStatus.INVOICED);
        }

        BigDecimal outstanding = invoice.getBalance() != null ? invoice.getBalance() : BigDecimal.ZERO;
        if (outstanding.compareTo(new BigDecimal("0.01")) > 0) {
            applyCustomerAdvances(invoice,
                    receiptVoucherRepo.findBySalesOrderIdOrderByDateDesc(so.getId()), outstanding);
        }
    }

    /**
     * Applies as many of the given candidate advance ReceiptVouchers (already
     * ordered FIFO by the caller) against {@code invoice} as needed to cover
     * {@code remainingToCover}, via AdvanceApplicationService.apply() — the same
     * path used by manual/user-triggered applications, so both flows produce a
     * proper AdvanceApplication audit row and the same validation/locking.
     *
     * Deliberately lets AdvanceApplicationService.apply() exceptions propagate:
     * apply() is @Transactional and joins this method's caller's (save()'s)
     * transaction, so an exception here already marks the whole invoice-save
     * transaction rollback-only regardless of whether it's caught. Swallowing it
     * would only hide the failure and risk a later confusing
     * UnexpectedRollbackException — better to fail the invoice save outright so
     * advances are never left in an inconsistent state relative to the invoice.
     *
     * @return the remaining amount still not matched to an advance (0 if fully covered)
     */
    BigDecimal applyCustomerAdvances(SalesInvoice invoice,
            List<com.billbull.backend.financials.receiptvoucher.ReceiptVoucher> candidateAdvances,
            BigDecimal remainingToCover) {
        BigDecimal remaining = remainingToCover;
        for (com.billbull.backend.financials.receiptvoucher.ReceiptVoucher rv : candidateAdvances) {
            if (remaining.compareTo(new BigDecimal("0.01")) <= 0) break;
            if (rv.getSalesInvoiceId() != null) continue; // already applied elsewhere

            var openAdvances = advanceApplicationService.findOpenAdvances(rv.getCustomerCode());
            BigDecimal openBalance = openAdvances.stream()
                    .filter(a -> a.receiptId().equals(rv.getId()))
                    .map(com.billbull.backend.sales.advance.AdvanceApplicationService.AdvanceBalance::openBalance)
                    .findFirst()
                    .orElse(BigDecimal.ZERO);
            if (openBalance.signum() <= 0) continue;

            BigDecimal toApply = openBalance.min(remaining);
            advanceApplicationService.apply(rv.getId(), invoice.getInvoiceNumber(), toApply,
                    invoice.getInvoiceDate() != null ? invoice.getInvoiceDate() : java.time.LocalDate.now());
            remaining = remaining.subtract(toApply);
        }
        return remaining;
    }

    private List<DeliveryNoteItem> loadLinkedDeliveryItems(SalesInvoice invoice) {
        if (invoice.getLinkedDeliveryNote() == null || invoice.getLinkedDeliveryNote().isBlank()) {
            return new ArrayList<>();
        }

        List<String> dnNumbers = Arrays.stream(invoice.getLinkedDeliveryNote().split(","))
                .map(String::trim)
                .filter(value -> !value.isBlank())
                .toList();

        if (dnNumbers.isEmpty()) {
            return new ArrayList<>();
        }

        List<DeliveryNoteItem> result = new ArrayList<>();
        for (DeliveryNote note : deliveryNoteRepository.findByDnNumberIn(dnNumbers)) {
            Hibernate.initialize(note.getItems());
            result.addAll(note.getItems());
        }
        return result;
    }

    private DeliveryNoteItem findMatchingDeliveryItem(SalesInvoiceItem invoiceItem, List<DeliveryNoteItem> deliveryItems) {
        if (invoiceItem == null || deliveryItems == null || deliveryItems.isEmpty()) {
            return null;
        }

        if (invoiceItem.getSalesOrderItemId() != null) {
            for (DeliveryNoteItem deliveryItem : deliveryItems) {
                if (invoiceItem.getSalesOrderItemId().equals(deliveryItem.getSalesOrderItemId())) {
                    return deliveryItem;
                }
            }
        }

        String invoiceCode = normalizeCode(invoiceItem.getItemCode());
        if (invoiceCode == null) {
            return null;
        }

        for (DeliveryNoteItem deliveryItem : deliveryItems) {
            if (invoiceCode.equals(normalizeCode(deliveryItem.getItemCode()))) {
                return deliveryItem;
            }
        }

        return null;
    }

    private void hydrateInvoiceItemFromDeliveryNote(SalesInvoiceItem invoiceItem, DeliveryNoteItem deliveryItem) {
        if (invoiceItem == null || deliveryItem == null) {
            return;
        }

        if (invoiceItem.getItemCode() == null || invoiceItem.getItemCode().isBlank()) {
            invoiceItem.setItemCode(deliveryItem.getItemCode());
        }
        if ((invoiceItem.getDescription() == null || invoiceItem.getDescription().isBlank())
                && deliveryItem.getDescription() != null && !deliveryItem.getDescription().isBlank()) {
            invoiceItem.setDescription(deliveryItem.getDescription());
        }
        if ((invoiceItem.getItemName() == null || invoiceItem.getItemName().isBlank())
                && deliveryItem.getDescription() != null && !deliveryItem.getDescription().isBlank()) {
            invoiceItem.setItemName(deliveryItem.getDescription());
        }
        if (invoiceItem.getUnit() == null || invoiceItem.getUnit().isBlank()) {
            invoiceItem.setUnit(deliveryItem.getUnit());
        }
        if (invoiceItem.getQuantity() == null || invoiceItem.getQuantity() <= 0) {
            invoiceItem.setQuantity(deliveryItem.getCurrentQty() != null
                    ? deliveryItem.getCurrentQty()
                    : deliveryItem.getOrderedQty());
        }
        if (deliveryItem.getPrice() != null) {
            invoiceItem.setPrice(deliveryItem.getPrice());
        }
        if (deliveryItem.getDisc() != null) {
            invoiceItem.setDiscount(deliveryItem.getDisc());
        }
        if (deliveryItem.getTax() != null) {
            invoiceItem.setTaxRate(deliveryItem.getTax());
        }
        if (deliveryItem.getCost() != null) {
            invoiceItem.setCost(deliveryItem.getCost());
        }
        if (invoiceItem.getBinId() == null) {
            invoiceItem.setBinId(deliveryItem.getBinId());
        }
        if (invoiceItem.getSalesOrderItemId() == null) {
            invoiceItem.setSalesOrderItemId(deliveryItem.getSalesOrderItemId());
        }
        if ((invoiceItem.getImage() == null || invoiceItem.getImage().isBlank())
                && deliveryItem.getImage() != null && !deliveryItem.getImage().isBlank()) {
            invoiceItem.setImage(deliveryItem.getImage());
        }
    }

    /**
     * Finalize the invoice header money from the already-accumulated line totals:
     * rounds subtotal/tax to 2dp, derives the bill discount (absolute, or from a
     * percentage when no absolute amount was given), computes the invoice total
     * (subtotal − discount + tax + delivery + round-off) and the outstanding
     * balance, and enforces the amount-paid guards.
     *
     * <p>Pure arithmetic over the invoice's own fields — no collaborators — so it can
     * be characterization-tested directly. Package-private for the test.
     *
     * @param subTotal raw (un-rounded) sum of line (net − tax + footerDisc)
     * @param taxTotal raw (un-rounded) sum of line tax amounts
     */
    void finalizeInvoiceTotals(SalesInvoice invoice, BigDecimal subTotal, BigDecimal taxTotal) {
        // Round to 2 dp to eliminate floating-point noise from client-side arithmetic
        subTotal = nz(subTotal).setScale(2, RoundingMode.HALF_UP);
        taxTotal = nz(taxTotal).setScale(2, RoundingMode.HALF_UP);

        BigDecimal billDiscAmt = nz(invoice.getBillDiscountAmount());
        // billDiscount is a PERCENTAGE rate; apply it only when no absolute amount was given.
        if (billDiscAmt.signum() == 0 && invoice.getBillDiscount() != null && invoice.getBillDiscount() > 0) {
            billDiscAmt = subTotal.multiply(BigDecimal.valueOf(invoice.getBillDiscount()))
                    .divide(BigDecimal.valueOf(100))
                    .setScale(2, RoundingMode.HALF_UP);
            invoice.setBillDiscountAmount(billDiscAmt);
        }

        // Delivery + shipping are flat adds (no VAT); round-off is a manual +/- adjustment.
        BigDecimal deliveryCharge = nz(invoice.getDeliveryCharge());
        BigDecimal shippingCharge = nz(invoice.getShippingCharge());
        BigDecimal roundOff = nz(invoice.getRoundOff());
        BigDecimal total = subTotal.subtract(billDiscAmt).add(taxTotal)
                .add(deliveryCharge).add(shippingCharge).add(roundOff)
                .setScale(2, RoundingMode.HALF_UP);
        BigDecimal paid = nz(invoice.getAmountPaid());

        if (paid.signum() < 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Amount paid cannot be negative.");
        }
        // Exact compare: BigDecimal has no float noise, so the old +0.0001d epsilon is unnecessary.
        if (paid.compareTo(total) > 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Amount paid cannot exceed invoice total.");
        }

        invoice.setSubTotal(subTotal);
        invoice.setTaxTotal(taxTotal);
        invoice.setInvoiceTotal(total);
        // Balance is projected by the one shared formula, never computed here. This path runs
        // pre-persist on a client-supplied instance and must stay collaborator-free, so it feeds
        // the invoice's own figures in rather than reading the ledgers; the ledger-backed
        // recompute (InvoiceBalanceService.recomputeInvoiceBalance) owns the figures themselves
        // and is what a receipt or a return approval calls. Both end in the same arithmetic, so
        // the two can no longer drift apart. returnCredited is restored from the persisted row
        // in save() before this runs, so an edit cannot silently drop an existing credit.
        InvoiceBalanceService.applyMoney(invoice, paid, invoice.getReturnCredited());
    }

    /**
     * Re-resolves {@code salespersonEmployeeId}/{@code Code} into the canonical id/code/name.
     *
     * <p>Shares {@code SalespersonService} with POS checkout, so "Active AND (Salesperson or
     * Cashier + Salesperson)" is defined once. An invalid id raises the same 400 the POS returns.
     *
     * <p>The legacy {@link SalesInvoice#getSalesperson()} String is deliberately untouched — it is
     * a separate, free-text concept that existing reports depend on.
     */
    /**
     * A NEW invoice raised against a Sales Order that names no salesperson inherits the order's,
     * so the sale is attributed to whoever took the order even where the back-office picker is
     * switched off. Only id/code are copied; {@link #resolveBackOfficeSalesperson} re-validates.
     * An order salesperson who is no longer eligible is skipped (the invoice stays unassigned)
     * rather than blocking the invoice. POS checkout does the same in its own path.
     */
    private void inheritSalesOrderSalesperson(SalesInvoice invoice) {
        if (invoice == null || invoice.getId() != null || salesOrderRepository == null) return;
        String soNumber = invoice.getLinkedSalesOrder();
        if (soNumber == null || soNumber.isBlank()) return;
        if (invoice.getSalespersonEmployeeId() != null
                || (invoice.getSalespersonEmployeeCode() != null && !invoice.getSalespersonEmployeeCode().isBlank())) {
            return;
        }
        // linkedSalesOrder may list several orders ("SO-1, SO-2") when invoicing delivery notes.
        String first = soNumber.split(",")[0].trim();
        var so = salesOrderRepository.findBySoNumber(first).orElse(null);
        if (so == null || so.getSalespersonEmployeeId() == null) return;
        try {
            var employee = salespersonService.resolveEligible(
                    so.getSalespersonEmployeeId(), so.getSalespersonEmployeeCode());
            if (employee == null) return;
            invoice.setSalespersonEmployeeId(employee.getId());
            invoice.setSalespersonEmployeeCode(employee.getEmployeeCode());
        } catch (org.springframework.web.server.ResponseStatusException ex) {
            log.info("Sales Order {} salesperson {} is no longer eligible; invoice left unassigned",
                    first, so.getSalespersonEmployeeId());
        }
    }

    private void resolveBackOfficeSalesperson(SalesInvoice invoice) {
        if (invoice == null) return;
        Long id = invoice.getSalespersonEmployeeId();
        String code = invoice.getSalespersonEmployeeCode();
        if (id == null && (code == null || code.isBlank())) {
            return;
        }
        var employee = salespersonService.resolveEligible(id, code);
        if (employee == null) return;
        invoice.setSalespersonEmployeeId(employee.getId());
        invoice.setSalespersonEmployeeCode(employee.getEmployeeCode());
        invoice.setSalespersonName(
                com.billbull.backend.hr.employees.SalespersonService.fullName(employee));
    }

    /**
     * Salesperson-employee attribution is immutable once an invoice is finalized.
     *
     * <p>It is the key commission is computed against, so an ordinary invoice edit must not be
     * able to rewrite commission history after the fact. Guarded narrowly and deliberately: the
     * persisted values are restored onto the incoming instance rather than the whole edit being
     * rejected, so every other field on a finalized invoice stays exactly as editable as it is
     * today. A DRAFT or CANCELLED invoice, or one that carries no attribution yet, stays freely
     * assignable.
     *
     * <p>The legacy {@link SalesInvoice#getSalesperson()} String is untouched here — it is a
     * separate concept with its own existing behaviour.
     *
     * <p>Pure, collaborator-free and package-private so it can be characterization-tested directly,
     * the same way {@link #finalizeInvoiceTotals} is.
     */
    static void preserveFinalizedSalespersonAttribution(SalesInvoice invoice, SalesInvoice existing) {
        if (invoice == null || existing == null) return;
        if (existing.getSalespersonEmployeeId() == null) return;
        if (existing.getStatus() == SalesInvoiceStatus.DRAFT
                || existing.getStatus() == SalesInvoiceStatus.CANCELLED) {
            return;
        }
        // Behaviour is unchanged — the persisted value always wins and the save still succeeds. The
        // only addition is a WARN when the edit actually tried to CHANGE the attribution, so a silent
        // restore leaves a trace. A whole-invoice round-trip that re-sends the same value (or omits
        // it, which the back-office screen does) is the normal case and logs nothing.
        Long attempted = invoice.getSalespersonEmployeeId();
        if (attempted != null && !attempted.equals(existing.getSalespersonEmployeeId())) {
            org.springframework.security.core.Authentication auth =
                    org.springframework.security.core.context.SecurityContextHolder.getContext().getAuthentication();
            log.warn("Salesperson change on finalized invoice ignored: invoice id={} number={} status={} "
                            + "persistedSalespersonEmployeeId={} attemptedSalespersonEmployeeId={} user={} "
                            + "- persisted attribution restored",
                    existing.getId(), existing.getInvoiceNumber(), existing.getStatus(),
                    existing.getSalespersonEmployeeId(), attempted,
                    auth != null ? auth.getName() : "system");
        }
        invoice.setSalespersonEmployeeId(existing.getSalespersonEmployeeId());
        invoice.setSalespersonEmployeeCode(existing.getSalespersonEmployeeCode());
        invoice.setSalespersonName(existing.getSalespersonName());
    }

    /** Null-safe money view: treats {@code null} as zero. */
    private static BigDecimal nz(BigDecimal v) { return v != null ? v : BigDecimal.ZERO; }

    /**
     * Whether this save allocates the footer discount server-side.
     *
     * <ul>
     *   <li>New and DRAFT invoices: yes - the server is the source of truth.</li>
     *   <li>CONFIRMED/PAID/... invoices being edited: no. Their GL is already posted; the new
     *       algorithm must never silently re-price a finalized document.</li>
     *   <li>POS sales: no. POS still applies its bill discount header-only after VAT; moving POS
     *       onto line allocation is a separate phase because it changes POS totals, receipts,
     *       tendering and X/Z reports together.</li>
     * </ul>
     */
    static boolean shouldAllocateFooterDiscount(SalesInvoice invoice, SalesInvoice existing) {
        if (SalesType.POS_SALE.equals(invoice.getSalesType())) {
            return false;
        }
        return existing == null || existing.getStatus() == null
                || existing.getStatus() == SalesInvoiceStatus.DRAFT;
    }

    /**
     * Allocates the header footer discount over the invoice lines with the shared
     * {@link FooterDiscountAllocator} and writes the authoritative line money (gross, footer
     * share, taxable, VAT, total) and header discount back onto the invoice.
     * Package-private for tests.
     */
    FooterDiscountAllocator.Result applyFooterDiscountAllocation(
            SalesInvoice invoice, java.util.Map<SalesInvoiceItem, BigDecimal> focInSellingUnit) {
        BigDecimal percent = invoice.getBillDiscount() != null ? BigDecimal.valueOf(invoice.getBillDiscount()) : null;
        FooterDiscountAllocator.DiscountType type = FooterDiscountAllocator.DiscountType.resolve(
                invoice.getBillDiscountType(), percent, invoice.getBillDiscountAmount());
        BigDecimal value = FooterDiscountAllocator.requestedValue(
                type, percent, invoice.getBillDiscountFixed(), invoice.getBillDiscountAmount());
        boolean inclusive = invoice.getVatMode() == VatMode.INCLUSIVE
                || Boolean.TRUE.equals(invoice.getTaxInclusive());
        VatMode vatMode = inclusive ? VatMode.INCLUSIVE : VatMode.EXCLUSIVE;

        FooterDiscountAllocator.Result result = FooterDiscountAllocator.allocateLines(
                invoice.getItems(),
                item -> new FooterDiscountAllocator.LineSpec(
                        BigDecimal.valueOf(item.getQuantity() != null ? item.getQuantity() : 0),
                        item.getPrice(),
                        focInSellingUnit != null && focInSellingUnit.containsKey(item)
                                ? focInSellingUnit.get(item)
                                : BigDecimal.valueOf(item.getFoc() != null ? item.getFoc() : 0),
                        BigDecimal.valueOf(item.getDiscount() != null ? item.getDiscount() : 0d),
                        BigDecimal.valueOf(item.getTaxRate() != null ? item.getTaxRate() : 0d),
                        !item.isVoided()),
                type, value, vatMode,
                (item, base, line) -> {
                    item.setGrossAmount(base.grossAmount());
                    item.setFooterDiscount(line.footerShare());
                    item.setTaxableAmount(line.taxableAmount());
                    item.setTaxAmount(line.taxAmount());
                    item.setNetAmount(line.lineTotal());
                });

        invoice.setVatMode(vatMode);
        invoice.setTaxInclusive(inclusive);
        invoice.setBillDiscountType(type.wireValue());
        invoice.setBillDiscount(type == FooterDiscountAllocator.DiscountType.PERCENT && percent != null
                ? percent.max(BigDecimal.ZERO).min(BigDecimal.valueOf(100)).doubleValue()
                : 0d);
        invoice.setBillDiscountAmount(result.footerAmount());
        return result;
    }

    /** FOC quantity expressed in the line's selling unit (same rule as the editor). */
    private BigDecimal resolveFocInSellingUnit(Product product, SalesInvoiceItem item) {
        int foc = item.getFoc() != null ? item.getFoc() : 0;
        Long productId = product != null ? product.getId() : null;
        return FooterDiscountAllocator.focInSellingUnit(
                BigDecimal.valueOf(foc), item.getUnit(), item.getFocUnit(),
                unit -> packingConversion(productId, unit));
    }

    private BigDecimal packingConversion(Long productId, String unitName) {
        if (productId == null || unitName == null || unitName.isBlank()) return null;
        return packingRepo.findByProductId(productId).stream()
                .filter(p -> p.getUnit() != null && unitName.equalsIgnoreCase(p.getUnit().getName()))
                .findFirst()
                .map(p -> p.getConversion())
                .orElse(null);
    }

    void normalizeInvoiceItemFinancials(SalesInvoiceItem item, boolean linkedToDeliveryNote, boolean taxInclusive) {
        if (item == null) {
            return;
        }

        boolean shouldCalculate = isMissingOrZero(item.getNetAmount())
                && (linkedToDeliveryNote || !isMissingOrZero(item.getPrice()));

        if (!shouldCalculate) {
            return;
        }

        // qty is a count; discount/tax are PERCENTAGE rates — kept as scalars.
        BigDecimal qty = BigDecimal.valueOf(item.getQuantity() != null ? item.getQuantity() : 0);
        BigDecimal price = nz(item.getPrice());
        BigDecimal discountPercent = BigDecimal.valueOf(item.getDiscount() != null ? item.getDiscount() : 0);
        BigDecimal taxPercent = BigDecimal.valueOf(item.getTaxRate() != null ? item.getTaxRate() : 0);
        BigDecimal footerDisc = nz(item.getFooterDiscount());

        com.billbull.backend.sales.common.VatCalculator.LineResult result =
                com.billbull.backend.sales.common.VatCalculator.compute(
                        qty, price, discountPercent, footerDisc, taxPercent, taxInclusive);

        item.setGrossAmount(roundCurrency(result.grossAmount));
        item.setTaxAmount(roundCurrency(result.taxAmount));
        item.setNetAmount(roundCurrency(result.netAmount));
    }

    private boolean isMissingOrZero(BigDecimal value) {
        return value == null || value.abs().compareTo(new BigDecimal("0.0001")) < 0;
    }

    private BigDecimal roundCurrency(BigDecimal value) {
        return nz(value).setScale(2, RoundingMode.HALF_UP);
    }

    private String normalizeCode(String value) {
        return value == null || value.isBlank() ? null : value.trim().toUpperCase();
    }

    // ----------------------------
    // GET BY ID
    // ----------------------------

    /**
     * Activity timeline for one invoice: stored events plus events derived from the
     * invoice's own columns (so invoices predating the history table aren't blank).
     * Routed through getById so it inherits the same not-found + branch-access guards.
     */
    @Transactional(readOnly = true)
    public java.util.List<com.billbull.backend.sales.invoice.history.SalesInvoiceHistoryResponse> getHistory(Long id) {
        return historyService.getHistory(getById(id));
    }

    /**
     * Branch-scoped, ownership-FREE lookup for POS receipt reprinting.
     *
     * <p>Reprinting an already-issued receipt is not a data-visibility question: any authorised
     * cashier standing at any terminal of the invoice's branch must be able to hand the customer
     * a duplicate copy, regardless of which cashier originally rang the sale up. So this path
     * deliberately skips {@code ownershipAccessService} (which 404s another user's invoice) while
     * keeping branch/tenant isolation intact. The reprint *permission* is enforced by the caller
     * (see {@code PosCheckoutController#reprintReceipt}); this method only resolves the row.
     *
     * <p>Not-found is a real 404 here (unlike {@link #getById(Long)}'s RuntimeException → 400), and
     * a foreign branch is a 403 from {@code branchAccessService} — the status contract the POS
     * reprint screen relies on to tell "no such invoice" from "not yours to print".
     */
    @Transactional(readOnly = true)
    public SalesInvoice getByIdForReceiptReprint(Long id) {
        SalesInvoice invoice = invoiceRepo.findById(id)
                .orElseThrow(() -> new org.springframework.web.server.ResponseStatusException(
                        org.springframework.http.HttpStatus.NOT_FOUND, "Sales Invoice not found: " + id));
        branchAccessService.assertTransactionBranchAccessible(invoice.getBranchId(), "Sales Invoice");

        Hibernate.initialize(invoice.getItems());
        enrichItems(invoice.getItems());
        applyBatchSelectionSummary(invoice);
        return invoice;
    }

    /**
     * Owns its own read transaction: the controller returns this entity straight to
     * Jackson, and with spring.jpa.open-in-view=false there is no session left at
     * serialization time — so the LAZY `items` collection must be initialized here,
     * inside an active session, or serialization fails with LazyInitializationException.
     */
    @Transactional(readOnly = true)
    public SalesInvoice getById(Long id) {
        SalesInvoice invoice = invoiceRepo.findById(id)
                .orElseThrow(() -> new RuntimeException("Sales Invoice not found: " + id));
        branchAccessService.assertTransactionBranchAccessible(invoice.getBranchId(), "Sales Invoice");
        // Ownership (user-based data visibility) — AND on top of branch scope. Restricted users may
        // only open their own invoices; 404 (not 403) avoids id-enumeration leakage. No-op when the
        // toggle is off or the principal holds VIEW_ALL_RECORDS.
        ownershipAccessService.assertCanAccessRecord(invoice.getCreatedByUserId(), "Sales Invoice");

        Hibernate.initialize(invoice.getItems());
        enrichItems(invoice.getItems());
        applyBatchSelectionSummary(invoice);
        return invoice;
    }

    /**
     * Internal variant exclusively for authorized Delivery Settlement, where a supervisor
     * has authenticated to bypass the strict cashier ownership rule for a single transaction.
     */
    @Transactional(readOnly = true)
    public SalesInvoice getByIdBypassingOwnership(Long id) {
        SalesInvoice invoice = invoiceRepo.findById(id)
                .orElseThrow(() -> new RuntimeException("Sales Invoice not found: " + id));
        branchAccessService.assertTransactionBranchAccessible(invoice.getBranchId(), "Sales Invoice");
        // DELIBERATELY OMITTED: ownershipAccessService.assertCanAccessRecord()

        Hibernate.initialize(invoice.getItems());
        enrichItems(invoice.getItems());
        applyBatchSelectionSummary(invoice);
        return invoice;
    }

    // ----------------------------
    // ----------------------------
    // STATS
    // ----------------------------
    @Transactional(readOnly = true)
    public Map<String, Object> getStats() {
        LocalDate today = LocalDate.now();
        java.time.YearMonth month = java.time.YearMonth.now();
        LocalDate monthStart = month.atDay(1);
        LocalDate monthEnd = month.atEndOfMonth();
        List<SalesInvoice> allInvoices = invoiceRepo.findAll();
        // Revenue/AR figures use the exact branch scope — a specific-branch view must not
        // fold legacy null-branch rows into that branch's money.
        List<SalesInvoice> scopedInvoices = ownershipAccessService.filterOwned(
                branchAccessService.filterExactBranchScoped(
                        allInvoices,
                        SalesInvoice::getBranchId),
                SalesInvoice::getCreatedByUserId);
        // The document COUNT must instead describe exactly the population the list view
        // shows (getAllByDateRange -> filterBranchScoped), which does include legacy
        // null-branch rows; otherwise the KPI disagrees with the list's pagination total.
        List<SalesInvoice> listScopedInvoices = ownershipAccessService.filterOwned(
                branchAccessService.filterBranchScoped(
                        allInvoices,
                        SalesInvoice::getBranchId),
                SalesInvoice::getCreatedByUserId);

        double todayRevenue = scopedInvoices.stream()
                .filter(invoice -> invoice.getInvoiceDate() != null && invoice.getInvoiceDate().isEqual(today))
                .filter(invoice -> invoice.getStatus() != SalesInvoiceStatus.CANCELLED
                        && invoice.getStatus() != SalesInvoiceStatus.DRAFT)
                .map(SalesInvoice::getInvoiceTotal)
                .filter(java.util.Objects::nonNull)
                .mapToDouble(BigDecimal::doubleValue)
                .sum();
        double monthRevenue = scopedInvoices.stream()
                .filter(invoice -> invoice.getInvoiceDate() != null
                        && !invoice.getInvoiceDate().isBefore(monthStart)
                        && !invoice.getInvoiceDate().isAfter(monthEnd))
                .filter(invoice -> invoice.getStatus() != SalesInvoiceStatus.CANCELLED
                        && invoice.getStatus() != SalesInvoiceStatus.DRAFT)
                .map(SalesInvoice::getInvoiceTotal)
                .filter(java.util.Objects::nonNull)
                .mapToDouble(BigDecimal::doubleValue)
                .sum();
        // monthCount/todayCount are the sub-labels under the revenue cards, so they count
        // exactly the invoices that fed those totals (CANCELLED and DRAFT excluded).
        long monthCount = scopedInvoices.stream()
                .filter(invoice -> invoice.getInvoiceDate() != null
                        && !invoice.getInvoiceDate().isBefore(monthStart)
                        && !invoice.getInvoiceDate().isAfter(monthEnd))
                .filter(invoice -> invoice.getStatus() != SalesInvoiceStatus.CANCELLED
                        && invoice.getStatus() != SalesInvoiceStatus.DRAFT)
                .count();
        long todayCount = scopedInvoices.stream()
                .filter(invoice -> invoice.getInvoiceDate() != null && invoice.getInvoiceDate().isEqual(today))
                .filter(invoice -> invoice.getStatus() != SalesInvoiceStatus.CANCELLED
                        && invoice.getStatus() != SalesInvoiceStatus.DRAFT)
                .count();
        // "Invoices This Month / Total issued" — every document the This Month list shows,
        // all statuses included (a cancelled invoice still consumed an invoice number).
        long monthInvoiceCount = listScopedInvoices.stream()
                .filter(invoice -> invoice.getInvoiceDate() != null
                        && !invoice.getInvoiceDate().isBefore(monthStart)
                        && !invoice.getInvoiceDate().isAfter(monthEnd))
                .count();
        double outstanding = scopedInvoices.stream()
                .filter(invoice -> invoice.getStatus() != SalesInvoiceStatus.CANCELLED
                        && invoice.getStatus() != SalesInvoiceStatus.PAID)
                .map(SalesInvoice::getBalance)
                .filter(balance -> balance != null && balance.compareTo(BigDecimal.ZERO) > 0)
                .mapToDouble(BigDecimal::doubleValue)
                .sum();

        Map<String, Object> stats = new HashMap<>();
        stats.put("todayRevenue", todayRevenue);
        stats.put("todayCount", todayCount);
        stats.put("thisMonthRevenue", monthRevenue);
        stats.put("thisMonthCount", monthCount);
        stats.put("thisMonthInvoiceCount", monthInvoiceCount);
        stats.put("outstandingBalance", outstanding);
        return stats;
    }

    // RECENT INVOICES FOR ONE CUSTOMER
    // ----------------------------

    /**
     * The newest invoices raised on one customer, for the global search details panel.
     *
     * <p>Keeps the DRAFT/CANCELLED exclusions and the newest-first ordering of
     * {@code findRecentByCustomerCode} — the query the POS History tab runs — but adds the
     * branch predicate every list read of this entity already applies
     * ({@code filterBranchScoped}). Global search is reachable from any branch, so without
     * it this section would be the one place a branch-restricted caller reads another
     * branch's invoices. {@code size} is clamped by {@link SearchLimit}, so this can never
     * become {@link #getAll()} for a busy customer.
     */
    @Transactional(readOnly = true)
    public List<CustomerRecentInvoiceResponse> getRecentInvoicesForCustomer(String customerCode, int size) {
        if (customerCode == null || customerCode.isBlank()) return List.of();
        BranchAccessService.ListScope scope = branchAccessService.currentSearchScope();
        return invoiceRepo.findRecentByCustomerCodeScoped(customerCode.trim(),
                        scope.allBranches(), scope.branchIds(), SearchLimit.page(size))
                .stream()
                .map(CustomerRecentInvoiceResponse::from)
                .collect(java.util.stream.Collectors.toList());
    }

    // GET ALL
    // ----------------------------
    @Transactional(readOnly = true)
    public List<SalesInvoice> getAll() {
        List<SalesInvoice> invoices = listScoped(null, null);
        invoices.forEach(this::hydrateForList);
        return withCorrections(invoices);
    }

    @Transactional(readOnly = true)
    public List<SalesInvoice> getAllByDateRange(java.time.LocalDate from, java.time.LocalDate to) {
        List<SalesInvoice> invoices = listScoped(from, to);
        invoices.forEach(this::hydrateForList);
        return withCorrections(invoices);
    }

    /**
     * The list tab's page. Scopes, sorts, searches and pages the bare rows, then enriches only
     * the visible page — enriching the whole range first cost a product lookup per line and a
     * batch-selection read per invoice for rows that were then thrown away.
     * A null range means every invoice (sorted by number, as {@link #getAll()}).
     */
    @Transactional(readOnly = true)
    public com.billbull.backend.util.PageResponse<SalesInvoice> getPage(
            java.time.LocalDate from, java.time.LocalDate to, int page, int size, String search, String status) {
        List<SalesInvoice> invoices = listScoped(from, to);
        boolean filtering = (search != null && !search.isBlank()) || (status != null && !status.isBlank());
        // POS corrections rewrite header fields (customer, payment mode) that search matches on.
        List<SalesInvoice> candidates = filtering ? withCorrections(invoices) : invoices;
        return com.billbull.backend.util.PaginationUtil.paginate(candidates, page, size, search, status, rows -> {
            // Corrected rows are detached, so reload the page managed to reach its LAZY items.
            List<Long> ids = rows.stream().map(SalesInvoice::getId).toList();
            Map<Long, SalesInvoice> loaded = new HashMap<>();
            invoiceRepo.findAllById(ids).forEach(inv -> loaded.put(inv.getId(), inv));
            List<SalesInvoice> pageRows = ids.stream()
                    .map(loaded::get)
                    .filter(java.util.Objects::nonNull)
                    .collect(java.util.stream.Collectors.toCollection(ArrayList::new));
            pageRows.forEach(this::hydrateForList);
            return withCorrections(pageRows);
        });
    }

    /** Branch/ownership-scoped, sorted, un-enriched invoices; a null range means all of them. */
    private List<SalesInvoice> listScoped(java.time.LocalDate from, java.time.LocalDate to) {
        boolean ranged = from != null && to != null;
        List<SalesInvoice> invoices = new ArrayList<>(
                ownershipAccessService.filterOwned(
                        branchAccessService.filterBranchScoped(
                                ranged ? invoiceRepo.findByInvoiceDateBetween(from, to) : invoiceRepo.findAll(),
                                SalesInvoice::getBranchId),
                        SalesInvoice::getCreatedByUserId));
        if (ranged) {
            DocumentOrderingUtil.sortByDocumentDateAndNumberDesc(
                    invoices, SalesInvoice::getInvoiceDate, SalesInvoice::getInvoiceNumber, SalesInvoice::getId);
        } else {
            DocumentOrderingUtil.sortByDocumentNumberAndDateDesc(
                    invoices, SalesInvoice::getInvoiceDate, SalesInvoice::getInvoiceNumber, SalesInvoice::getId);
        }
        return invoices;
    }

    private void hydrateForList(SalesInvoice inv) {
        Hibernate.initialize(inv.getItems());
        enrichItems(inv.getItems());
        applyBatchSelectionSummary(inv);
    }

    // ----------------------------
    // ENRICH ITEMS FROM PRODUCT
    // ----------------------------
    private void enrichItems(java.util.List<SalesInvoiceItem> items) {
        if (items == null || items.isEmpty()) return;
        Map<Long, String> barcodeMap = new HashMap<>();
        for (SalesInvoiceItem item : items) {
            if (item.getItemCode() == null || item.getItemCode().isBlank()) continue;
            productRepo.findByCodeAndIsActiveTrue(item.getItemCode()).ifPresent(p -> {
                item.setBatchControlled(p.isBatch());
                item.setFefoEnabled(p.isFefoEnabled());
                item.setMinExpiryDaysForSale(p.getMinExpiryDaysForSale() != null ? p.getMinExpiryDaysForSale() : 0);
                item.setBaseRequiredQuantity(
                        resolveBaseQty(p.getId(), item.getUnit(), item.getQuantity() != null ? item.getQuantity() : 0)
                                + resolveBaseQty(p.getId(), item.getUnit(), item.getFoc() != null ? item.getFoc() : 0));
                item.setBinCode(resolveBinCode(item.getBinId()));
                if (item.getSku() == null || item.getSku().isBlank()) item.setSku(p.getSku());
                if (item.getLocalName() == null || item.getLocalName().isBlank()) item.setLocalName(p.getLocalName());
                if (item.getDescription() == null || item.getDescription().isBlank()) item.setDescription(p.getShortDesc());
                if (item.getItemName() == null || item.getItemName().isBlank()) item.setItemName(p.getName());
                if (item.getBrandName() == null && p.getBrand() != null) {
                    item.setBrandName(p.getBrand().getName());
                }
                if (item.getDetailedDesc() == null && p.getDetailedDesc() != null) {
                    item.setDetailedDesc(p.getDetailedDesc());
                }
                if (item.getShortDesc() == null && p.getShortDesc() != null) {
                    item.setShortDesc(p.getShortDesc());
                }
                if (item.getProductName() == null && p.getName() != null) {
                    item.setProductName(p.getName());
                }
                if (item.getBarcode() == null || item.getBarcode().isBlank()) {
                    String barcode = barcodeMap.computeIfAbsent(
                            p.getId(),
                            productId -> barcodeRepo.findByProductId(productId).stream()
                                    .map(com.billbull.backend.inventory.product.ProductBarcode::getBarcode)
                                    .filter(value -> value != null && !value.isBlank())
                                    .findFirst()
                                    .orElse(null));
                    item.setBarcode(barcode);
                }
            });
        }

        List<String> codesNeedingImage = items.stream()
                .filter(i -> (i.getImage() == null || i.getImage().isBlank()) && i.getItemCode() != null && !i.getItemCode().isBlank())
                .map(SalesInvoiceItem::getItemCode)
                .distinct()
                .toList();

        if (!codesNeedingImage.isEmpty()) {
            Map<String, String> imageMap = new HashMap<>();
            productMediaRepository.findPrimaryByProductCodesIn(codesNeedingImage)
                    .forEach(m -> imageMap.put(m.getProduct().getCode(), m.getImageUrl()));
            items.forEach(i -> {
                if ((i.getImage() == null || i.getImage().isBlank()) && i.getItemCode() != null) {
                    String url = imageMap.get(i.getItemCode());
                    if (url != null) i.setImage(url);
                }
            });
        }
    }

    @Transactional
    public SalesInvoice saveBatchSelection(Long invoiceId, Long itemId, BatchSelectionRequest request) {
        SalesInvoice invoice = getEditableDirectInvoice(invoiceId);
        SalesInvoiceItem item = findItem(invoice, itemId);
        Product product = productRepo.findByCodeAndIsActiveTrue(item.getItemCode())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND,
                        "Product not found: " + item.getItemCode()));
        int requiredQty = resolveBaseQty(product.getId(), item.getUnit(), item.getQuantity() != null ? item.getQuantity() : 0)
                + resolveBaseQty(product.getId(), item.getUnit(), item.getFoc() != null ? item.getFoc() : 0);
        batchSelectionService.saveSalesInvoiceLineSelection(invoice, item, request, requiredQty);
        invoiceRepo.save(invoice);
        return getById(invoiceId);
    }

    @Transactional
    public SalesInvoice deleteBatchSelection(Long invoiceId, Long itemId) {
        SalesInvoice invoice = getEditableDirectInvoice(invoiceId);
        SalesInvoiceItem item = findItem(invoice, itemId);
        batchSelectionService.releaseSourceLine(
                BatchSelectionService.DOC_TYPE_SALES_INVOICE,
                invoice.getId(),
                item.getId());
        return getById(invoiceId);
    }

    // ----------------------------
    // DELETE
    // ----------------------------
    /**
     * Refuses a back-office change to a POS Pro-forma Invoice still out for delivery — see
     * {@link #save}. Public so the controller can apply the same rule to its status and payment
     * endpoints; the POS conversion itself posts through {@link #updateStatus} directly.
     */
    public void assertNotPendingProforma(SalesInvoice existing) {
        if (existing != null && Boolean.TRUE.equals(existing.getPosProformaPending())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    existing.getInvoiceNumber() + " is a POS Pro-forma Invoice out for delivery. It becomes the"
                            + " sales invoice when it is settled or returned in POS → Delivery Settlement.");
        }
    }

    @Transactional(readOnly = true)
    public void assertNotPendingProforma(Long id) {
        if (id != null) assertNotPendingProforma(invoiceRepo.findById(id).orElse(null));
    }

    @Transactional
    public void delete(Long id) {
        SalesInvoice existing = getById(id);
        assertNotPendingProforma(existing);
        if (existing != null && dayCloseRepository.existsByBranchIdAndCloseDate(existing.getBranchId(), existing.getInvoiceDate())) {
            throw new org.springframework.web.server.ResponseStatusException(
                    org.springframework.http.HttpStatus.FORBIDDEN,
                    "Cannot delete an invoice for a closed business day.");
        }
        if (existing != null && existing.getStatus() == SalesInvoiceStatus.POSTED) {
            throw new org.springframework.web.server.ResponseStatusException(
                    org.springframework.http.HttpStatus.BAD_REQUEST, "Posted invoices cannot be deleted.");
        }
        batchSelectionService.releaseSalesInvoice(id);
        invoiceRepo.deleteById(id);
    }

    // ----------------------------
    // UPDATE STATUS
    // ----------------------------

    /** Null in hand-built tests = the sales-return check is skipped (return credit still counts). */
    private com.billbull.backend.sales.returns.SalesReturnRepository salesReturnRepository;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    public void setSalesReturnRepository(com.billbull.backend.sales.returns.SalesReturnRepository salesReturnRepository) {
        this.salesReturnRepository = salesReturnRepository;
    }

    /**
     * Cancels an invoice from the preview, with a required reason. A draft is simply withdrawn
     * (its picking note and batch picks are released). A confirmed invoice is reversed the way
     * {@link #doUpdateStatus} always has: its delivery note is cancelled (restoring stock and
     * revenue) and the invoice journal is reversed. Refused when that reversal would not be the
     * whole story — see {@link #cancelBlocker}. Cancelling is final.
     */
    @Transactional(rollbackFor = Exception.class)
    public SalesInvoice cancel(Long id, String reason) {
        String why = reason != null ? reason.trim() : "";
        if (why.isEmpty()) {
            throw new IllegalArgumentException("A reason is required to cancel an invoice.");
        }
        if (why.length() > 1000) why = why.substring(0, 1000);

        SalesInvoice invoice = getById(id);   // branch + ownership
        assertNotPendingProforma(invoice);
        boolean hasReturns = salesReturnRepository != null && invoice.getInvoiceNumber() != null
                && salesReturnRepository.findByLinkedInvoiceWithItems(invoice.getInvoiceNumber()).stream()
                        .anyMatch(r -> r.getStatus() != com.billbull.backend.sales.returns.SalesReturnStatus.CANCELLED);
        String blocker = cancelBlocker(invoice, hasReturns);
        if (blocker != null) throw new IllegalStateException(blocker);
        if (invoice.getInvoiceDate() != null
                && dayCloseRepository.existsByBranchIdAndCloseDate(invoice.getBranchId(), invoice.getInvoiceDate())) {
            throw new IllegalStateException("The business day of " + invoice.getInvoiceNumber()
                    + " is closed. Use a sales return instead.");
        }

        if (invoice.getStatus() == SalesInvoiceStatus.DRAFT || invoice.getStatus() == null) {
            // A draft can carry a picking note created on save; withdraw it with the draft.
            deliveryNoteService.cancelBySourceDocument("SALES_INVOICE", invoice.getId());
        }
        doUpdateStatus(id, SalesInvoiceStatus.CANCELLED, settingsService.getSettings(), why);
        return getById(id);
    }

    /**
     * Why an invoice cannot be cancelled, or null. Cancelling reverses only the invoice's own
     * journal and its auto delivery note, so anything else that hangs off a confirmed invoice
     * (payments, returns, a till sale, an order or a delivery note it invoiced) is refused with
     * the action that does undo it.
     */
    static String cancelBlocker(SalesInvoice invoice, boolean hasReturns) {
        SalesInvoiceStatus s = invoice.getStatus();
        String no = invoice.getInvoiceNumber();
        if (s == SalesInvoiceStatus.CANCELLED) return "Invoice " + no + " is already cancelled.";
        if (s == SalesInvoiceStatus.DRAFT || s == null) return null;
        if (invoice.getPosSessionId() != null || invoice.getSalesType() == SalesType.POS_SALE) {
            return "Invoice " + no + " was sold at the till. Use a sales return instead.";
        }
        // A fast sale posts one combined entry (FS-...) when its delivery note is delivered, and
        // that note also records the revenue it recognized. Cancelling would reverse the revenue
        // twice (the note's reversal moves it into Deferred Revenue, which a fast sale never used),
        // so the return path, which reverses it once, is the only correct one.
        if (invoice.isFastSale()) {
            return "Invoice " + no + " was posted as a fast sale. Use a sales return instead.";
        }
        if (invoice.getAmountPaid() != null && invoice.getAmountPaid().signum() > 0) {
            return "Invoice " + no + " has payments recorded against it. Reverse the receipts first, or use a sales return.";
        }
        if (hasReturns || (invoice.getReturnCredited() != null && invoice.getReturnCredited().signum() > 0)) {
            return "Invoice " + no + " has sales returns against it. Use a sales return for the rest.";
        }
        if (invoice.getLinkedSalesOrder() != null && !invoice.getLinkedSalesOrder().isBlank()) {
            return "Invoice " + no + " invoices sales order " + invoice.getLinkedSalesOrder() + ". Use a sales return instead.";
        }
        if (invoice.getLinkedDeliveryNote() != null && !invoice.getLinkedDeliveryNote().isBlank()) {
            return "Invoice " + no + " invoices delivery note " + invoice.getLinkedDeliveryNote() + ". Use a sales return instead.";
        }
        return null;
    }

    private static String currentUsername() {
        var auth = org.springframework.security.core.context.SecurityContextHolder.getContext().getAuthentication();
        return auth != null ? auth.getName() : "System";
    }

    /**
     * Public entry point — called by the controller.
     * Fetches settings itself and delegates to the internal overload.
     */
    @Transactional(rollbackFor = Exception.class)
    public void updateStatus(Long id, SalesInvoiceStatus status) {
        SalesSettings settings = settingsService.getSettings();
        doUpdateStatus(id, status, settings);
    }

    /**
     * Internal overload — called from save() with the already-fetched settings
     * to ensure a single getSettings() call per request.
     */
    private void doUpdateStatus(Long id, SalesInvoiceStatus status, SalesSettings settings) {
        doUpdateStatus(id, status, settings, null);
    }

    /** {@code cancellationReason} is recorded on a transition into CANCELLED (cancel() requires one). */
    private void doUpdateStatus(Long id, SalesInvoiceStatus status, SalesSettings settings, String cancellationReason) {
        invoiceRepo.findById(id).ifPresent(invoice -> {
            SalesInvoiceStatus previousStatus = invoice.getStatus();

            if (previousStatus == SalesInvoiceStatus.POSTED && status == SalesInvoiceStatus.DRAFT) {
                throw new org.springframework.web.server.ResponseStatusException(
                        org.springframework.http.HttpStatus.BAD_REQUEST,
                        "Cannot un-post a posted invoice. Create a reversal instead.");
            }

            // Block manual PAID status if delivery is not yet completed.
            // Exception: first-time posting from DRAFT may go directly to PAID for
            // Before-Sale invoices (where delivery precedes the invoice).
            boolean isFirstTimePosting = previousStatus == SalesInvoiceStatus.DRAFT || previousStatus == null;
            if (status == SalesInvoiceStatus.PAID
                    && !isFirstTimePosting
                    && invoice.getDeliveryStatus() != DeliveryStatus.DELIVERED) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                        "Invoice cannot be marked PAID until delivery is completed. "
                                + "Use PARTIALLY_PAID for advance payments.");
            }

            invoice.setStatus(status);

            boolean isNewlyPosted = ((status == SalesInvoiceStatus.POSTED || status == SalesInvoiceStatus.CONFIRMED
                    || status == SalesInvoiceStatus.PAID || status == SalesInvoiceStatus.PARTIALLY_PAID)
                    && (previousStatus == SalesInvoiceStatus.DRAFT || previousStatus == null));
            boolean isCancelledTransition = status == SalesInvoiceStatus.CANCELLED
                    && previousStatus != SalesInvoiceStatus.CANCELLED;
            boolean isNewlyCancelled = isCancelledTransition && previousStatus != SalesInvoiceStatus.DRAFT;

            if (isNewlyPosted) {
                // FIX: Force-initialize the lazy items collection here so that ALL downstream
                // logic
                // (stock check, delivery note generation, COGS) sees the actual items.
                Hibernate.initialize(invoice.getItems());

                // -------------------------------------------------------
                // SETTINGS ENFORCEMENT — runs only when newly posting
                // settings is passed in from the caller (single fetch per request)
                // -------------------------------------------------------

                // 1. STOCK CHECK
                enforceStockCheck(invoice, settings);

                // 2. CREDIT LIMIT CHECK
                enforceCreditLimit(invoice, settings);
                // POS unified-scan: pin scanned batch units before FEFO auto-reserve,
                // so those lines are already satisfied and FEFO skips them.
                reservePinnedBatches(invoice);
                ensureDirectInvoiceBatchSelections(invoice, settings);
                // -------------------------------------------------------

                boolean isLinkedToDn = invoice.getLinkedDeliveryNote() != null
                        && !invoice.getLinkedDeliveryNote().isBlank();

                // Generate a Delivery Note for Direct Sales / Non-Linked Invoices.
                // Pass settings so the method can check salesMode without a second DB call.
                if (!isLinkedToDn) {
                    boolean autoDelivered = autoGenerateDeliveryNote(invoice, settings);
                    invoice.setDeliveryStatus(autoDelivered ? DeliveryStatus.DELIVERED : DeliveryStatus.PENDING);
                } else {
                    // Already linked to a Before-Sale DN, therefore it's already delivered
                    invoice.setDeliveryStatus(DeliveryStatus.DELIVERED);
                }
            } else if (isNewlyCancelled) {
                // Cancel any auto-generated delivery notes to reverse their
                // reservations/deductions
                deliveryNoteService.cancelBySourceDocument("SALES_INVOICE", invoice.getId());
                batchSelectionService.releaseSalesInvoice(invoice.getId());
                invoice.setDeliveryStatus(DeliveryStatus.CANCELLED);
            } else if (isCancelledTransition) {
                batchSelectionService.releaseSalesInvoice(invoice.getId());
                invoice.setDeliveryStatus(DeliveryStatus.CANCELLED);
            }

            // Workflow stamps for the preview's Document Workflow card.
            if (isNewlyPosted && invoice.getPostedAt() == null) {
                invoice.setPostedBy(currentUsername());
                invoice.setPostedAt(java.time.LocalDateTime.now());
            }
            if (isCancelledTransition) {
                invoice.setCancelledBy(currentUsername());
                invoice.setCancelledAt(java.time.LocalDateTime.now());
                invoice.setCancellationReason(cancellationReason);
            }

            invoiceRepo.save(invoice);

            // History: record the transition (no-ops are filtered inside the service).
            historyService.recordStatusChanged(invoice,
                    previousStatus != null ? previousStatus.name() : null,
                    status != null ? status.name() : null);

            // AUTO-GENERATE JOURNAL ENTRY when status changes from Draft to Active.
            // IFRS 15: Revenue is DEFERRED at invoice posting.
            // Entry: Dr AR / Cr Deferred Revenue (2107) / Cr VAT Output
            //
            // Revenue + COGS are recognized later when Delivery Note is DELIVERED.
            // For Before-Sale invoices (DN already delivered before invoice raised),
            // recognition is triggered by linkDeliveryNotesToInvoice() called in save().
            // This unified approach ensures all revenue flows through the same DN path.
            // F-13: FAST_SALE skips the Deferred Revenue invoice journal.
            // The single combined entry (Dr Cash/AR / Cr Revenue / Cr VAT / Dr COGS / Cr Inventory)
            // is posted by PostingEngineService.createJournalFromFastSaleDelivered() inside
            // DeliveryNoteService.recognizeRevenueForDeliveredDn() when the auto-DN is delivered.
            if (isNewlyPosted && !invoice.isFastSale()) {
                postingEngineService.createJournalFromInvoicePosting(invoice);
            }

            // Reverse invoice journal on cancellation (if it was posted)
            if (isNewlyCancelled && previousStatus != SalesInvoiceStatus.DRAFT) {
                postingEngineService.reverseJournalFromInvoiceCancellation(invoice);
            }
        });
    }

    // ----------------------------
    // RECEIPT QR ARCHIVAL
    // ----------------------------
    /**
     * Persist only the archived ZATCA receipt QR for an invoice (single-column UPDATE).
     * Used by POS checkout AFTER status/payment/delivery have already been posted in
     * their own committed transactions, so a full entity save here would clobber those
     * columns with a stale snapshot. The modifying query writes nothing but posReceiptQr.
     */
    @Transactional
    public void archiveReceiptQr(Long id, String qr) {
        invoiceRepo.updatePosReceiptQr(id, qr);
    }

    // ----------------------------
    // REPRINT TRACKING
    // ----------------------------
    /**
     * Bump the reprint counter and stamp who/when (single-column UPDATE, same
     * rationale as {@link #archiveReceiptQr}).
     */
    @Transactional
    public void recordReprint(Long id, String reprintedBy) {
        invoiceRepo.recordReprint(id, reprintedBy, java.time.Instant.now());
    }

    // ----------------------------
    // CREDIT-ONLY SETTLEMENT
    // ----------------------------
    @Transactional
    public SalesInvoice markAsCreditSettled(Long id) {
        SalesInvoice invoice = getById(id);
        // No money received — keep status as CONFIRMED (outstanding on credit).
        // Stamp paymentMode so the invoice history shows "Credit".
        invoice.setPaymentMode("Credit");
        invoiceRepo.save(invoice);
        return getById(id);
    }

    // ----------------------------
    // RECORD PAYMENT
    // ----------------------------
    @Transactional
    public SalesInvoice recordPayment(Long id, Double paymentAmount, String paymentMode,
            String paymentReference, LocalDate paymentDate) {
        return recordPayment(id, paymentAmount, paymentMode, paymentReference, paymentDate, null);
    }

    @Transactional
    public SalesInvoice recordPayment(Long id, Double paymentAmount, String paymentMode,
            String paymentReference, LocalDate paymentDate, String bankAccount) {
        return recordPayment(id, paymentAmount, paymentMode, paymentReference, paymentDate, bankAccount, null);
    }

    @Transactional
    public SalesInvoice recordPayment(Long id, Double paymentAmount, String paymentMode,
            String paymentReference, LocalDate paymentDate, String bankAccount, LocalDate chequeDate) {
        return recordPayment(id, paymentAmount, paymentMode, paymentReference, paymentDate, bankAccount, chequeDate, null);
    }

    @Transactional
    public SalesInvoice recordPayment(Long id, Double paymentAmount, String paymentMode,
            String paymentReference, LocalDate paymentDate, String bankAccount, LocalDate chequeDate, String splitGroupId) {
        return recordPayment(id, paymentAmount, paymentMode, paymentReference, paymentDate, bankAccount, chequeDate, splitGroupId, null);
    }

    @Transactional
    public SalesInvoice recordPayment(Long id, Double paymentAmount, String paymentMode,
            String paymentReference, LocalDate paymentDate, String bankAccount, LocalDate chequeDate,
            String splitGroupId, String combinedPaymentMode) {
        return recordPayment(id, paymentAmount, paymentMode, paymentReference, paymentDate, bankAccount, chequeDate,
                splitGroupId, combinedPaymentMode, null);
    }

    /**
     * @param posSessionId the POS session that was actually open when this tender was
     *      collected (the COLLECTION session — see {@link Payment#getPosSessionId()}),
     *      or {@code null} for a payment with no POS session context at all (e.g. a
     *      back-office invoice collection). Never derived from {@code invoice.getPosSessionId()}
     *      — that field is the SALE session and must stay independent of who collected the cash.
     */
    @Transactional
    public SalesInvoice recordPayment(Long id, Double paymentAmount, String paymentMode,
            String paymentReference, LocalDate paymentDate, String bankAccount, LocalDate chequeDate,
            String splitGroupId, String combinedPaymentMode, Long posSessionId) {
        SalesInvoice invoice = getById(id);

        if (paymentAmount == null || paymentAmount <= 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Payment amount must be greater than zero.");
        }

        createSalesPaymentForInvoice(invoice, BigDecimal.valueOf(paymentAmount), paymentMode, paymentReference, paymentDate, bankAccount, chequeDate, splitGroupId, posSessionId);

        // syncLinkedInvoice (called inside ReceiptVoucherService.createReceipt) already
        // updated amountPaid/balance/status from the full ReceiptVoucher sum — which
        // includes both the SO advance RVs re-linked at invoice creation AND this new
        // payment RV. Re-reading from Payment rows only would exclude the SO advance RVs
        // (which are RVs, not Payment rows) and produce a wrong amountPaid.
        // We only need to stamp paymentMode if provided.
        if (paymentMode != null && !paymentMode.isBlank()) {
            SalesInvoice toUpdate = invoiceRepo.findById(id).orElseThrow();
            // Use the combined mode string sent by the frontend for split payments (e.g. "Cash + Card").
            // This avoids any mid-transaction DB query timing issues.
            String stampMode = (combinedPaymentMode != null && !combinedPaymentMode.isBlank())
                    ? combinedPaymentMode
                    : paymentMode;
            toUpdate.setPaymentMode(stampMode);
            invoiceRepo.save(toUpdate);
        }

        return getById(id);
    }

    /**
     * Special authorized variant for Delivery Settlement, allowing a cashier
     * to collect payment for a delivery they did not create, provided supervisor credentials were given.
     */
    @Transactional
    public SalesInvoice recordPaymentForAuthorizedDeliverySettlement(Long id, Double paymentAmount, String paymentMode,
            String paymentReference, LocalDate paymentDate, String bankAccount, LocalDate chequeDate,
            String splitGroupId, String combinedPaymentMode) {
        return recordPaymentForAuthorizedDeliverySettlement(id, paymentAmount, paymentMode, paymentReference,
                paymentDate, bankAccount, chequeDate, splitGroupId, combinedPaymentMode, null);
    }

    /**
     * @param posSessionId the COLLECTION session — see {@link #recordPayment(Long, Double,
     *      String, String, LocalDate, String, LocalDate, String, String, Long)}.
     */
    @Transactional
    public SalesInvoice recordPaymentForAuthorizedDeliverySettlement(Long id, Double paymentAmount, String paymentMode,
            String paymentReference, LocalDate paymentDate, String bankAccount, LocalDate chequeDate,
            String splitGroupId, String combinedPaymentMode, Long posSessionId) {
        SalesInvoice invoice = getByIdBypassingOwnership(id);

        if (paymentAmount == null || paymentAmount <= 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Payment amount must be greater than zero.");
        }

        createSalesPaymentForInvoice(invoice, BigDecimal.valueOf(paymentAmount), paymentMode, paymentReference, paymentDate, bankAccount, chequeDate, splitGroupId, posSessionId);

        if (paymentMode != null && !paymentMode.isBlank()) {
            SalesInvoice toUpdate = invoiceRepo.findById(id).orElseThrow();
            String stampMode = (combinedPaymentMode != null && !combinedPaymentMode.isBlank())
                    ? combinedPaymentMode
                    : paymentMode;
            toUpdate.setPaymentMode(stampMode);
            invoiceRepo.save(toUpdate);
        }

        return getByIdBypassingOwnership(id);
    }

    private void createSalesPaymentForInvoice(SalesInvoice invoice, BigDecimal paymentAmount, String paymentMode,
            String paymentReference, LocalDate paymentDate, String bankAccount, LocalDate chequeDate) {
        createSalesPaymentForInvoice(invoice, paymentAmount, paymentMode, paymentReference, paymentDate, bankAccount, chequeDate, null, null);
    }

    /**
     * @param posSessionId the COLLECTION session to stamp on the created {@link Payment}, or
     *      {@code null}. Deliberately never falls back to {@code invoice.getPosSessionId()}
     *      (the SALE session) when {@code null} — a payment collected with no known POS
     *      drawer/session must not be silently credited to the invoice's original session,
     *      which may be a different, already-closed session's cash reconciliation.
     */
    private void createSalesPaymentForInvoice(SalesInvoice invoice, BigDecimal paymentAmount, String paymentMode,
            String paymentReference, LocalDate paymentDate, String bankAccount, LocalDate chequeDate,
            String splitGroupId, Long posSessionId) {
        Payment p = new Payment();
        p.setPaymentType(PaymentType.RECEIVED);
        p.setCustomerCode(invoice.getCustomerCode());
        p.setCustomerName(invoice.getCustomerName());
        p.setLinkedInvoice(invoice.getInvoiceNumber());
        p.setInvoiceAmount(invoice.getInvoiceTotal());
        p.setInvoiceBalance(invoice.getBalance());
        p.setAmount(paymentAmount);
        p.setPaymentMode((paymentMode != null && !paymentMode.isBlank()) ? paymentMode : "Bank Transfer");
        p.setReferenceNumber(paymentReference);
        p.setBankName(bankAccount);
        p.setChequeDate(chequeDate);
        p.setPaymentDate(paymentDate != null ? paymentDate : LocalDate.now());
        p.setSplitGroupId(splitGroupId);
        p.setPosSessionId(posSessionId);

        // Auto-determine status based on amount vs balance (though PaymentService typically doesn't strictly check for Sales Invoices)
        BigDecimal compareBalance = invoice.getBalance() != null ? invoice.getBalance() : nz(invoice.getInvoiceTotal());
        if (nz(paymentAmount).compareTo(compareBalance) >= 0) {
            p.setStatus(PaymentStatus.COMPLETED);
        } else {
            p.setStatus(PaymentStatus.PARTIAL);
        }

        // Numbering is handled either by frontend passing it, or backend if left null
        // Currently PaymentController expects the client to pass the paymentNumber if manual,
        // or uses NumberingService if null. We will let PaymentService generate the number if null.

        paymentService.savePayment(p);
    }

    // ----------------------------
    // SETTINGS ENFORCEMENT HELPERS
    // ----------------------------

    /**
     * If stockCheckRequired is enabled, verifies that every item on the invoice
     * has sufficient available stock. Throws 400 if any item is short.
     */
    private void enforceStockCheck(SalesInvoice invoice, SalesSettings settings) {
        if (!settings.isStockCheckRequired())
            return;
        if (invoice.getItems() == null || invoice.getItems().isEmpty())
            return;
        if (invoice.getLinkedDeliveryNote() != null && !invoice.getLinkedDeliveryNote().isBlank())
            return;

        List<String> insufficientItems = new ArrayList<>();

        for (SalesInvoiceItem item : invoice.getItems()) {
            if (item.isVoided())
                continue;
            if (item.getItemCode() == null || item.getItemCode().isBlank())
                continue;

            Product product = productRepo.findByCodeAndIsActiveTrue(item.getItemCode()).orElse(null);
            if (product == null)
                continue;
            // QA-001: service products have no physical inventory — never validate stock.
            if (product.isService())
                continue;

            // No product-level negative-stock override; governed globally.

            int requiredQty = resolveBaseQty(product.getId(), item.getUnit(), item.getQuantity() != null ? item.getQuantity() : 0)
                    + resolveBaseQty(product.getId(), item.getUnit(), item.getFoc() != null ? item.getFoc() : 0);
            if (requiredQty <= 0)
                continue;

            try {
                Long warehouseId = item.getWarehouseId();
                StockAvailabilityResponse stock = stockAvailabilityService.getStockAvailability(item.getItemCode(), warehouseId, null, null, null);
                int available;
                if (warehouseId != null && stock.getLocations() != null) {
                    // Check only the item's specific warehouse
                    available = stock.getLocations().stream()
                            .filter(loc -> warehouseId.equals(loc.getLocationId()))
                            .mapToInt(loc -> loc.getAvailable() != null ? loc.getAvailable() : 0)
                            .sum();
                } else {
                    // No warehouse set — fall back to total across all warehouses
                    available = stock.getLocations() == null ? 0
                            : stock.getLocations().stream()
                                    .mapToInt(loc -> loc.getAvailable() != null ? loc.getAvailable() : 0)
                                    .sum();
                }
                available += resolveSourceReservationCredit(invoice, item, product, warehouseId);

                if (available < requiredQty) {
                    insufficientItems.add(String.format("'%s' (required: %d, available: %d)",
                            item.getItemCode(), requiredQty, available));
                }
            } catch (Exception e) {
                // If stock check fails (e.g. product not found), skip silently
                System.out.println("[StockCheck] Warning: could not check stock for " + item.getItemCode() + " — "
                        + e.getMessage());
            }
        }

        if (!insufficientItems.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Stock check failed. Insufficient stock for: " + String.join(", ", insufficientItems) +
                            ". Please reduce quantities or disable the stock check requirement in Sales Settings.");
        }
    }

    private void applyBatchSelectionSummary(SalesInvoice invoice) {
        if (invoice == null || invoice.getItems() == null) {
            return;
        }
        Map<Long, List<DeliveryBatchSelectionResponse>> directSelections =
                invoice.getId() != null
                        ? batchSelectionService.getSelections(BatchSelectionService.DOC_TYPE_SALES_INVOICE, invoice.getId())
                        : Map.of();
        Map<Long, List<DeliveryBatchSelectionResponse>> salesOrderSelections = Map.of();
        if (invoice.getLinkedSalesOrder() != null && !invoice.getLinkedSalesOrder().isBlank()) {
            salesOrderSelections = salesOrderRepository.findBySoNumber(invoice.getLinkedSalesOrder())
                    .map(so -> batchSelectionService.getSelections(BatchSelectionService.DOC_TYPE_SALES_ORDER, so.getId()))
                    .orElse(Map.of());
        }
        List<DeliveryNote> linkedDeliveryNotes = resolveLinkedDeliveryNotes(invoice);

        for (SalesInvoiceItem item : invoice.getItems()) {
            List<DeliveryBatchSelectionResponse> selections = List.of();
            if (invoice.getSalesType() == SalesType.DIRECT_SALE && item.getId() != null) {
                selections = directSelections.getOrDefault(item.getId(), List.of());
            } else if (item.getSalesOrderItemId() != null) {
                selections = salesOrderSelections.getOrDefault(item.getSalesOrderItemId(), List.of());
            }
            if (selections.isEmpty()) {
                selections = getLinkedDeliverySelections(item, linkedDeliveryNotes);
            }
            item.setBatchSelections(selections);
            item.setBatchSelectedQuantity(selections.stream()
                    .filter(selection -> selection.status == BatchAllocationStatus.RESERVED
                            || selection.status == BatchAllocationStatus.CONSUMED)
                    .mapToInt(selection -> selection.quantity != null ? selection.quantity : 0)
                    .sum());
            item.setBatchSelectionMode(selections.stream()
                    .findFirst()
                    .map(selection -> selection.allocationMethod != null ? selection.allocationMethod.name() : null)
                    .orElse("AUTO_FEFO"));
        }
    }

    private List<DeliveryNote> resolveLinkedDeliveryNotes(SalesInvoice invoice) {
        if (invoice == null || invoice.getLinkedDeliveryNote() == null || invoice.getLinkedDeliveryNote().isBlank()) {
            return List.of();
        }
        List<String> dnNumbers = Arrays.stream(invoice.getLinkedDeliveryNote().split(","))
                .map(String::trim)
                .filter(value -> !value.isBlank())
                .toList();
        if (dnNumbers.isEmpty()) {
            return List.of();
        }
        List<DeliveryNote> notes = deliveryNoteRepository.findByDnNumberIn(dnNumbers);
        notes.forEach(note -> Hibernate.initialize(note.getItems()));
        return notes;
    }

    private List<DeliveryBatchSelectionResponse> getLinkedDeliverySelections(
            SalesInvoiceItem invoiceItem,
            List<DeliveryNote> notes) {
        if (invoiceItem == null || notes == null || notes.isEmpty()) {
            return List.of();
        }
        for (DeliveryNote note : notes) {
            for (DeliveryNoteItem dnItem : note.getItems()) {
                boolean sameSalesOrderLine = invoiceItem.getSalesOrderItemId() != null
                        && invoiceItem.getSalesOrderItemId().equals(dnItem.getSalesOrderItemId());
                boolean sameItemCode = invoiceItem.getItemCode() != null
                        && invoiceItem.getItemCode().equals(dnItem.getItemCode());
                if (sameSalesOrderLine || sameItemCode) {
                    List<DeliveryBatchSelectionResponse> selections =
                            batchSelectionService.getSelectionsForDeliveryLine(note, dnItem);
                    if (!selections.isEmpty()) {
                        return selections;
                    }
                }
            }
        }
        return List.of();
    }

    private SalesInvoice getEditableDirectInvoice(Long invoiceId) {
        SalesInvoice invoice = getById(invoiceId);
        if (invoice.getSalesType() != SalesType.DIRECT_SALE) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Batch selection on Sales Invoice is only allowed for Direct Sale invoices.");
        }
        if (invoice.getStatus() != SalesInvoiceStatus.DRAFT) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Direct invoice batch selection can only be changed while the invoice is Draft.");
        }
        return invoice;
    }

    private SalesInvoiceItem findItem(SalesInvoice invoice, Long itemId) {
        return invoice.getItems().stream()
                .filter(item -> item.getId() != null && item.getId().equals(itemId))
                .findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND,
                        "Sales Invoice item not found: " + itemId));
    }

    /**
     * POS unified-scan: for each line carrying a scanned {@code pinnedBatchNumber},
     * reserve that exact batch unit against the Sales Invoice line so the
     * subsequent FEFO auto-reserve leaves it alone and the scanned unit is the
     * one consumed. Pinned lines are quantity 1 (one scanned physical unit).
     */
    private void reservePinnedBatches(SalesInvoice invoice) {
        if (invoice == null || invoice.getItems() == null) {
            return;
        }
        for (SalesInvoiceItem item : invoice.getItems()) {
            String pinned = item.getPinnedBatchNumber();
            if (pinned == null || pinned.isBlank()) {
                continue;
            }
            batchSelectionService.reserveScannedBatchForSalesInvoiceLine(invoice, item, pinned);
        }
    }

    private void ensureDirectInvoiceBatchSelections(SalesInvoice invoice, SalesSettings settings) {
        // Invoice-level batch selection is only required when the invoice itself
        // deducts stock at post time — i.e. Fast Sale mode. In Workflow Driven mode
        // the DRAFT Delivery Note owns batch picking, so the invoice must not demand it.
        if (settings.getSalesMode() != SalesMode.FAST_SALE || invoice.getItems() == null) {
            return;
        }
        Map<Long, List<DeliveryBatchSelectionResponse>> selectionsByLine =
                batchSelectionService.getSelections(BatchSelectionService.DOC_TYPE_SALES_INVOICE, invoice.getId());
        for (SalesInvoiceItem item : invoice.getItems()) {
            if (item.isVoided()) {
                continue;
            }
            if (item.getItemCode() == null || item.getItemCode().isBlank()) {
                continue;
            }
            Product product = productRepo.findByCodeAndIsActiveTrue(item.getItemCode()).orElse(null);
            if (product == null || !product.isBatch()) {
                continue;
            }
            int requiredQty = resolveBaseQty(product.getId(), item.getUnit(), item.getQuantity() != null ? item.getQuantity() : 0)
                    + resolveBaseQty(product.getId(), item.getUnit(), item.getFoc() != null ? item.getFoc() : 0);
            if (requiredQty <= 0) {
                continue;
            }
            int selectedQty = selectionsByLine.getOrDefault(item.getId(), List.of()).stream()
                    .filter(selection -> selection.status == BatchAllocationStatus.RESERVED)
                    .mapToInt(selection -> selection.quantity != null ? selection.quantity : 0)
                    .sum();
            if (selectedQty == requiredQty) {
                continue;
            }
            // Fast Sale posts in one step with no opportunity for manual picking,
            // so auto-reserve FEFO batches for the line. A genuine stock shortfall
            // surfaces as an "Insufficient Batch Stock" error from the reservation.
            batchSelectionService.autoReserveFefoForSalesInvoiceLine(invoice.getId(), item, requiredQty);
        }
    }

    private void assignBatchBinIfNeeded(SalesInvoiceItem item, Product product, int requiredQty) {
        if (item == null || product == null || !product.isBatch() || item.getBinId() != null) {
            return;
        }
        Long binId = findPreferredBinId(item.getWarehouseId(), product.getId(), requiredQty);
        if (binId != null) {
            item.setBinId(binId);
            item.setBinCode(resolveBinCode(binId));
        }
    }

    private Long findPreferredBinId(Long warehouseId, Long productId, int requiredQty) {
        if (warehouseId == null || productId == null || requiredQty <= 0) {
            return null;
        }
        return stockMovementRepo.findActiveBinsByWarehouseAndProduct(warehouseId, productId).stream()
                .filter(row -> ((Number) row[1]).doubleValue() >= requiredQty)
                .map(row -> (Long) row[0])
                .findFirst()
                .orElse(null);
    }

    private String resolveBinCode(Long binId) {
        if (binId == null) {
            return null;
        }
        return binRepo.findById(binId)
                .map(Bin::getCode)
                .orElse(null);
    }

    private int resolveSourceReservationCredit(SalesInvoice invoice, SalesInvoiceItem item, Product product,
            Long warehouseId) {
        int deliveryNoteCredit = 0;
        if (invoice.getId() != null) {
            deliveryNoteCredit = safeDecimal(deliveryNoteRepository.sumReservedQtyForSourceDocument(
                    "SALES_INVOICE",
                    invoice.getId(),
                    product.getId(),
                    warehouseId)).intValue();
        }

        if (deliveryNoteCredit > 0) {
            return deliveryNoteCredit;
        }

        if (product.isBatch()
                && invoice.getSalesType() == SalesType.DIRECT_SALE
                && invoice.getId() != null
                && item.getId() != null) {
            return sumActiveBatchSelections(batchSelectionService
                    .getSelections(BatchSelectionService.DOC_TYPE_SALES_INVOICE, invoice.getId())
                    .getOrDefault(item.getId(), List.of()));
        }

        if (invoice.getLinkedSalesOrder() == null || invoice.getLinkedSalesOrder().isBlank()) {
            return 0;
        }

        return salesOrderRepository.findBySoNumber(invoice.getLinkedSalesOrder())
                .map(so -> {
                    if (so.getStatus() != com.billbull.backend.sales.salesorder.SalesOrderStatus.CONFIRMED
                            && so.getStatus() != com.billbull.backend.sales.salesorder.SalesOrderStatus.PARTIALLY_PAID
                            && so.getStatus() != com.billbull.backend.sales.salesorder.SalesOrderStatus.FULLY_PAID) {
                        return 0;
                    }
                    if (warehouseId != null && so.getWarehouse() != null
                            && !warehouseId.equals(so.getWarehouse().getId())) {
                        return 0;
                    }
                    if (so.getItems() == null) {
                        return 0;
                    }

                    return so.getItems().stream()
                            .filter(soItem -> item.getItemCode().equals(soItem.getItemCode()))
                            .mapToInt(soItem -> resolveBaseQty(
                                    product.getId(),
                                    soItem.getUnit(),
                                    soItem.getQuantity() != null ? soItem.getQuantity() : 0))
                            .sum();
                })
                .orElse(0);
    }

    private int sumActiveBatchSelections(List<DeliveryBatchSelectionResponse> selections) {
        if (selections == null || selections.isEmpty()) {
            return 0;
        }
        return selections.stream()
                .filter(selection -> selection.status == BatchAllocationStatus.RESERVED
                        || selection.status == BatchAllocationStatus.CONSUMED)
                .mapToInt(selection -> selection.quantity != null ? selection.quantity : 0)
                .sum();
    }

    private BigDecimal safeDecimal(BigDecimal value) {
        return value != null ? value : BigDecimal.ZERO;
    }

    private int resolveBaseQty(Long productId, String unitName, int qty) {
        if (qty <= 0 || unitName == null || unitName.isBlank()) return qty;
        return packingRepo.findByProductId(productId).stream()
                .filter(p -> p.getUnit() != null && unitName.equalsIgnoreCase(p.getUnit().getName()))
                .findFirst()
                .map(p -> p.getConversion() != null
                        ? BigDecimal.valueOf(qty).multiply(p.getConversion())
                                .setScale(0, RoundingMode.HALF_UP).intValue()
                        : qty)
                .orElse(qty);
    }

    /**
     * Enforces the credit limit policy. If BLOCK, throws 400 when the customer's
     * outstanding balance exceeds their credit limit (currently based on existing
     * invoice balance). If WARNING, the check is informational — the frontend shows
     * a banner but the backend allows the post.
     */
    private void enforceCreditLimit(SalesInvoice invoice, SalesSettings settings) {
        if (settings.getCreditLimitPolicy() == CreditLimitPolicy.NO_IMPACT)
            return;
        if (invoice.getCustomerCode() == null || invoice.getCustomerCode().isBlank())
            return;

        // Look up credit limit directly from the customer record (authoritative source)
        double creditLimit = customerRepository.findByCode(invoice.getCustomerCode())
                .map(c -> c.getCreditLimitAmount() != null ? c.getCreditLimitAmount().doubleValue() : 0.0)
                .orElse(0.0);

        // Only enforce if a credit limit is actually configured for this customer
        if (creditLimit <= 0)
            return;

        // Sum outstanding (non-paid, non-cancelled) balances for this customer
        Double outstanding = invoiceRepo.findOutstandingBalanceByCustomerCode(invoice.getCustomerCode());
        double outstandingAmount = outstanding != null ? outstanding : 0.0;

        boolean isOverLimit = outstandingAmount > creditLimit;

        if (isOverLimit && settings.getCreditLimitPolicy() == CreditLimitPolicy.BLOCK) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    String.format("Credit limit exceeded for customer '%s'. Outstanding: %.2f, Limit: %.2f. " +
                            "Change the Credit Limit Policy in Sales Settings, or collect payment before posting.",
                            invoice.getCustomerName(), outstandingAmount, creditLimit));
        }
        // WARNING mode: frontend handles UX; backend allows posting through
    }

    // ----------------------------
    // AUTO-GENERATE DELIVERY NOTE
    // ----------------------------
    /**
     * Creates an auto-generated Delivery Note for the given invoice.
     * For DIRECT_SALE invoices, immediately advances the DN to DELIVERED so that
     * stock is deducted at the moment the sale is posted.
     *
     * @return true if the DN was auto-delivered (stock deducted), false if it
     *         remains in DRAFT/PENDING or was skipped.
     */
    private boolean autoGenerateDeliveryNote(SalesInvoice invoice, SalesSettings settings) {
        // Auto-delivery is governed by the Sales Execution Mode for back-office
        // sales: FAST_SALE finalizes picking/dispatch/delivery/stock on post;
        // WORKFLOW_DRIVEN creates a DRAFT DN that must be picked and delivered
        // manually. The per-invoice DIRECT_SALE type (standalone, no source
        // document) does NOT by itself force auto-delivery.
        //
        // EXCEPTION: a POS_SALE is a cash-and-carry retail transaction — the goods
        // leave the store at checkout, so stock MUST deduct immediately. POS always
        // auto-delivers regardless of the global salesMode (which on upgraded DBs
        // defaults to WORKFLOW_DRIVEN and would otherwise leave POS stock untouched).
        boolean isPosSale = invoice.getSalesType() == SalesType.POS_SALE;
        boolean isAutoDelivery = isPosSale || settings.getSalesMode() == SalesMode.FAST_SALE;

        // Prevent generating duplicate delivery notes for the same invoice
        if (deliveryNoteService.hasActiveDeliveryNoteForSource("SALES_INVOICE", invoice.getId())) {
            System.out.println(
                    "[Auto-DN] Skipped: active Delivery Note already exists for invoice " + invoice.getInvoiceNumber());
            return false;
        }

        String baseDnNumber = "DN-" + invoice.getInvoiceNumber();
        String finalDnNumber = baseDnNumber;
        int sequence = 1;

        // Ensure dnNumber is unique to avoid collision with cancelled DNs
        while (deliveryNoteService.existsByDnNumber(finalDnNumber)) {
            finalDnNumber = baseDnNumber + "-" + sequence;
            sequence++;
        }

        DeliveryNoteRequest req = new DeliveryNoteRequest();
        req.dnNumber = finalDnNumber;
        req.dnDate = invoice.getInvoiceDate() != null ? invoice.getInvoiceDate() : LocalDate.now();
        req.customerCode = invoice.getCustomerCode();
        req.customerName = invoice.getCustomerName();
        req.salesOrderNo = invoice.getLinkedSalesOrder();

        req.autoGenerated = true;
        req.sourceDocumentType = "SALES_INVOICE";
        req.sourceDocumentId = invoice.getId();
        req.branchId = invoice.getBranchId();
        req.branchName = invoice.getBranchName();
        req.branchCode = invoice.getBranchCode();

        // Pick the warehouseId from the items, ensuring ALL inventory items resolve to the SAME warehouse
        if (invoice.getItems() != null) {
            java.util.Set<Long> uniqueWarehouses = invoice.getItems().stream()
                    .filter(i -> !i.isVoided())
                    .filter(i -> {
                        Product p = i.getItemCode() != null
                                ? productRepo.findByCodeAndIsActiveTrue(i.getItemCode()).orElse(null)
                                : null;
                        return p != null && !p.isService();
                    })
                    .map(SalesInvoiceItem::getWarehouseId)
                    .filter(java.util.Objects::nonNull)
                    .collect(java.util.stream.Collectors.toSet());

            if (uniqueWarehouses.size() > 1) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                        "Multi-warehouse transactions are not supported for auto-delivery. "
                        + "All inventory-bearing items must resolve to the same source warehouse.");
            }
            
            if (!uniqueWarehouses.isEmpty()) {
                req.warehouseId = uniqueWarehouses.iterator().next();
            }
        }

        // Cannot create delivery note without a warehouse.
        // In auto-delivery mode (FAST_SALE / DIRECT_SALE) this must fail hard —
        // a silent skip would leave an invoice posted with no stock deduction.
        if (req.warehouseId == null) {
            if (isAutoDelivery) {
                System.err.println("[Auto-DN] FAST_SALE/DIRECT_SALE: invoice " + invoice.getInvoiceNumber()
                        + " has no warehouseId — auto-delivery blocked."
                        + " salesMode=" + settings.getSalesMode()
                        + ", salesType=" + invoice.getSalesType());
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                        "Auto-delivery requires a warehouse on every item. Invoice "
                        + invoice.getInvoiceNumber() + " has no warehouse assigned. "
                        + "Set the warehouse field on all line items before posting.");
            }
            System.out.println("[Auto-DN] Skipped: no warehouseId on invoice " + invoice.getInvoiceNumber());
            return false;
        }

        req.items = new ArrayList<>();
        if (invoice.getItems() != null) {
            for (SalesInvoiceItem item : invoice.getItems()) {
                // Voided POS lines never deliver — no stock movement, no DN line.
                if (item.isVoided()) {
                    continue;
                }
                // QA-001: service lines never deliver — no stock movement, no DN line.
                Product itemProduct = item.getItemCode() != null
                        ? productRepo.findByCodeAndIsActiveTrue(item.getItemCode()).orElse(null)
                        : null;
                if (itemProduct != null && itemProduct.isService()) {
                    continue;
                }
                DeliveryNoteItemRequest iReq = new DeliveryNoteItemRequest();
                iReq.itemCode = item.getItemCode();
                iReq.barcode = item.getBarcode();
                iReq.description = item.getDescription() != null && !item.getDescription().isBlank()
                        ? item.getDescription()
                        : item.getItemName();
                iReq.unit = item.getUnit();
                iReq.orderedQty = item.getQuantity();
                iReq.currentQty = item.getQuantity();
                iReq.foc = item.getFoc();
                iReq.focUnit = item.getUnit();
                iReq.image = item.getImage();
                iReq.binId = item.getBinId();
                iReq.salesOrderItemId = item.getSalesOrderItemId();
                iReq.sourceLineId = item.getId();
                iReq.price = item.getPrice();
                iReq.disc = item.getDiscount();
                iReq.tax = item.getTaxRate();
                iReq.cost = item.getCost();
                req.items.add(iReq);
            }
        }

        // QA-001: if every line on the invoice was a service item, there's
        // nothing to deliver. Skip DN creation entirely and treat the invoice
        // as delivered so revenue recognition still proceeds.
        if (req.items.isEmpty()) {
            System.out.println("[Auto-DN] Skipped: invoice " + invoice.getInvoiceNumber()
                    + " has no stock items (all lines are services).");
            return true;
        }

        var created = deliveryNoteService.create(req);

        if (created == null || created.id == null) {
            if (isAutoDelivery) {
                System.err.println("[Auto-DN] FAST_SALE/DIRECT_SALE: DN entity creation returned null for invoice "
                        + invoice.getInvoiceNumber() + ". salesMode=" + settings.getSalesMode());
                throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR,
                        "Failed to create Delivery Note for invoice " + invoice.getInvoiceNumber()
                        + ". Auto-delivery aborted. No stock was deducted.");
            }
            return false;
        }

        // Link the DN to the invoice BEFORE advancing status so that revenue
        // recognition in markDelivered() can find the linked invoice.
        deliveryNoteService.linkSingleDeliveryNoteToInvoice(created.id, invoice);

        // Auto-delivery: triggered for per-invoice DIRECT_SALE type OR global FAST_SALE mode.
        // Immediately advance the DN to DELIVERED so stock is deducted at point of sale.
        // The full chain (markDispatched → markDelivered → stockMovement → recognizeRevenue)
        // runs inside the outer save() @Transactional — any failure rolls back the invoice too.
        if (isAutoDelivery) {
            deliveryNoteService.markDispatched(created.id);
            deliveryNoteService.markDelivered(created.id, "Auto");
            System.out.println("[Auto-DN] Auto-delivery complete: invoice=" + invoice.getInvoiceNumber()
                    + " | DN=" + created.dnNumber
                    + " | salesType=" + invoice.getSalesType()
                    + " | salesMode=" + settings.getSalesMode()
                    + " | stock deducted + revenue recognised.");
            return true;
        }

        // WORKFLOW_DRIVEN: DN stays in DRAFT — stock deducted only when manually marked DELIVERED
        return false;
    }

    /**
     * Emits a LINKED_DOCUMENT history event for each linked-document field that went from
     * blank to set on this save. These four fields are never assigned by this service —
     * they arrive on the frontend payload — so a null -> value transition is the only
     * moment we can honestly timestamp the link being made.
     */
    private void recordNewLinkEvents(SalesInvoice saved, String priorQuotation, String priorProforma,
            String priorSalesOrder, String priorDeliveryNote) {
        recordLinkEventIfNew(saved, "QUOTATION", priorQuotation, saved.getLinkedQuotation());
        recordLinkEventIfNew(saved, "PROFORMA", priorProforma, saved.getLinkedProforma());
        recordLinkEventIfNew(saved, "SALES_ORDER", priorSalesOrder, saved.getLinkedSalesOrder());
        recordLinkEventIfNew(saved, "DELIVERY_NOTE", priorDeliveryNote, saved.getLinkedDeliveryNote());
    }

    private void recordLinkEventIfNew(SalesInvoice saved, String documentType, String before, String after) {
        if (after == null || after.isBlank() || java.util.Objects.equals(before, after)) {
            return;
        }
        historyService.recordLinkedDocument(saved, documentType, after);
    }

    private boolean shouldCreateDraftPickingNote(SalesInvoice invoice, SalesSettings settings) {
        boolean pickingRequested = !Boolean.FALSE.equals(invoice.getRequirePickingNote());
        boolean pickingTypeRequested = invoice.getRequestedFulfillmentType() == null
                || invoice.getRequestedFulfillmentType().isBlank()
                || "PICKING".equalsIgnoreCase(invoice.getRequestedFulfillmentType());
        boolean linkedToExistingDelivery = invoice.getLinkedDeliveryNote() != null
                && !invoice.getLinkedDeliveryNote().isBlank();

        return pickingRequested
                && pickingTypeRequested
                && invoice.getId() != null
                && invoice.getStatus() == SalesInvoiceStatus.DRAFT
                && invoice.getSalesType() != SalesType.DIRECT_SALE
                && settings.getSalesMode() != SalesMode.FAST_SALE
                && !linkedToExistingDelivery
                && !deliveryNoteService.hasActiveDeliveryNoteForSource("SALES_INVOICE", invoice.getId());
    }

    // ----------------------------
    // PRICE HISTORY
    // ----------------------------
    @Transactional(readOnly = true)
    public PriceHistoryResponse getPriceHistory(String itemCode, String customerCode) {
        Long currentBranchId = branchAccessService.getCurrentUserBranchId();
        if (currentBranchId == null) {
            return new PriceHistoryResponse(List.of(), List.of());
        }

        List<PriceHistoryDTO> customerPrices = (customerCode == null || customerCode.isBlank())
                ? List.of()
                : invoiceRepo.findCustomerPriceHistory(
                        itemCode,
                        customerCode,
                        currentBranchId,
                        org.springframework.data.domain.PageRequest.of(0, 5));

        List<PriceHistoryDTO> recentSales = invoiceRepo.findRecentSalesExcludingCustomer(
                itemCode,
                customerCode,
                currentBranchId,
                org.springframework.data.domain.PageRequest.of(0, 5));

        return new PriceHistoryResponse(customerPrices, recentSales);
    }

    // ----------------------------
    // RECONCILIATION
    // ----------------------------
    /**
     * Returns a summary of financial integrity issues across invoices and delivery notes.
     * Covers five categories:
     *  1. Orphaned invoices — posted but no delivery
     *  2. Under-recognized — delivered but revenue < subTotal
     *  3. Over-recognized — revenue > subTotal (data corruption)
     *  4. Delivered DNs without GL journals (accounting gap)
     *  5. Deferred revenue not cleared — fully delivered invoices still showing a gap
     */
    @Transactional(readOnly = true)
    public java.util.Map<String, Object> reconcile() {
        List<SalesInvoice> orphaned = invoiceRepo.findOrphanedInvoices();
        List<SalesInvoice> underRecognized = invoiceRepo.findUnderRecognizedInvoices();
        List<SalesInvoice> overRecognized = invoiceRepo.findOverRecognizedInvoices();

        // FIX 5 — DNs delivered but no GL journal posted
        List<java.util.Map<String, Object>> dnsWithoutAccounting =
                deliveryNoteService.findDeliveredWithoutAccounting();

        // FIX 5 — Invoices fully delivered but deferred revenue not cleared.
        // Subset of underRecognized where deliveryStatus is DELIVERED — these are the
        // most critical: delivery done, but revenue still sitting in Deferred Revenue (2107).
        List<java.util.Map<String, Object>> deferredNotCleared = underRecognized.stream()
                .filter(inv -> inv.getDeliveryStatus() == DeliveryStatus.DELIVERED
                        && inv.getStatus() != SalesInvoiceStatus.CANCELLED)
                .map(inv -> java.util.Map.<String, Object>of(
                        "invoiceNumber", inv.getInvoiceNumber() != null ? inv.getInvoiceNumber() : "",
                        "customerName", inv.getCustomerName() != null ? inv.getCustomerName() : "",
                        "subTotal", inv.getSubTotal() != null ? inv.getSubTotal() : 0,
                        "issue", "Delivery complete but deferred revenue (2107) not fully cleared to Sales Revenue (4101)"))
                .toList();

        java.util.Map<String, Object> result = new java.util.LinkedHashMap<>();

        result.put("orphanedInvoices", orphaned.stream()
                .map(inv -> java.util.Map.of(
                        "invoiceNumber", inv.getInvoiceNumber() != null ? inv.getInvoiceNumber() : "",
                        "customerName", inv.getCustomerName() != null ? inv.getCustomerName() : "",
                        "invoiceTotal", inv.getInvoiceTotal() != null ? inv.getInvoiceTotal() : 0,
                        "status", inv.getStatus() != null ? inv.getStatus().name() : "",
                        "deliveryStatus", inv.getDeliveryStatus() != null ? inv.getDeliveryStatus().name() : "",
                        "issue", "Posted invoice with no delivery completed"))
                .toList());

        result.put("underRecognizedInvoices", underRecognized.stream()
                .map(inv -> java.util.Map.of(
                        "invoiceNumber", inv.getInvoiceNumber() != null ? inv.getInvoiceNumber() : "",
                        "customerName", inv.getCustomerName() != null ? inv.getCustomerName() : "",
                        "subTotal", inv.getSubTotal() != null ? inv.getSubTotal() : 0,
                        "issue", "Delivery complete but revenue recognition < invoice subTotal"))
                .toList());

        result.put("overRecognizedInvoices", overRecognized.stream()
                .map(inv -> java.util.Map.of(
                        "invoiceNumber", inv.getInvoiceNumber() != null ? inv.getInvoiceNumber() : "",
                        "customerName", inv.getCustomerName() != null ? inv.getCustomerName() : "",
                        "subTotal", inv.getSubTotal() != null ? inv.getSubTotal() : 0,
                        "issue", "DATA CORRUPTION: recognized revenue exceeds invoice subTotal"))
                .toList());

        result.put("deliveredDnsWithoutAccounting", dnsWithoutAccounting);

        result.put("deferredRevenueNotCleared", deferredNotCleared);

        result.put("summary", java.util.Map.of(
                "orphanedCount", orphaned.size(),
                "underRecognizedCount", underRecognized.size(),
                "overRecognizedCount", overRecognized.size(),
                "dnsWithoutAccountingCount", dnsWithoutAccounting.size(),
                "deferredNotClearedCount", deferredNotCleared.size(),
                "totalIssues", orphaned.size() + underRecognized.size() + overRecognized.size()
                        + dnsWithoutAccounting.size() + deferredNotCleared.size()));

        return result;
    }

    private Branch resolveBranchForSave(SalesInvoice existing) {
        // Updates: branch is locked to the original. Even an admin who switched the
        // active branch can't move a saved invoice to a different branch.
        // Return a lightweight Branch carrying just the existing ID — applyBranchSnapshot
        // ignores the rich fields for updates, but validateInvoiceWarehouses needs the ID.
        if (existing != null) {
            if (existing.getBranchId() == null) {
                return null;
            }
            Branch stub = new Branch();
            stub.setId(existing.getBranchId());
            return stub;
        }
        return branchAccessService.getRequiredCurrentUserBranch();
    }

    private void applyBranchSnapshot(SalesInvoice invoice, SalesInvoice existing, Branch resolvedBranch) {
        // UPDATE path — branch is immutable. Always carry forward the existing snapshot,
        // regardless of what the client sent or which branch the user is now active on.
        if (existing != null) {
            invoice.setBranchId(existing.getBranchId());
            invoice.setBranchName(existing.getBranchName());
            invoice.setBranchCode(existing.getBranchCode());
            invoice.setBranch(existing.getBranch());
            return;
        }

        // CREATE path — stamp from the session's active branch.
        if (resolvedBranch == null) {
            invoice.setBranchId(null);
            invoice.setBranchName(null);
            invoice.setBranchCode(null);
            return;
        }

        invoice.setBranchId(resolvedBranch.getId());
        invoice.setBranchName(resolvedBranch.getName());
        invoice.setBranchCode(resolvedBranch.getCode());
        invoice.setBranch(resolvedBranch.getName());
    }

    /**
     * Resolve a default warehouse id for a branch so POS/Fast-Sale lines that
     * arrive without one can still be delivered & stock-deducted. Prefers the
     * branch's explicitly configured {@code defaultWarehouse}; falls back to the
     * first active warehouse mapped to the branch. Returns null when nothing is
     * resolvable (caller then leaves the line unstamped and validation handles it).
     */
    /**
     * Branch-level inventory lets one item code exist as a separate product in several branches,
     * but this service still resolves lines with the branch-blind
     * {@code findByCodeAndIsActiveTrue}. Such a code would surface mid-save as Hibernate's
     * "Query did not return a unique result: 2 results were returned", which tells a cashier
     * nothing. Refuse up front instead, naming each item, before anything is written.
     */
    private void rejectItemCodesSharedByProducts(SalesInvoice invoice) {
        if (invoice.getItems() == null || invoice.getItems().isEmpty()) {
            return;
        }
        java.util.Set<String> codes = new java.util.LinkedHashSet<>();
        for (SalesInvoiceItem item : invoice.getItems()) {
            if (!item.isVoided() && item.getItemCode() != null && !item.getItemCode().isBlank()) {
                codes.add(item.getItemCode());
            }
        }
        if (codes.isEmpty()) {
            return;
        }
        List<Object[]> shared = productRepo.findCodesSharedByActiveProducts(codes);
        if (shared == null || shared.isEmpty()) {
            return;
        }
        String items = shared.stream()
                .map(row -> row[0] + " (" + row[1] + ") is set up as " + row[2] + " separate products")
                .collect(java.util.stream.Collectors.joining(";\n"));
        throw new ResponseStatusException(HttpStatus.CONFLICT,
                items + ", so this sale can't tell which one to use. The sale was not saved.\n"
                        + "Ask an administrator to give each product its own item code.");
    }

    private Long resolveBranchDefaultWarehouseId(Long branchId) {
        if (branchId == null) {
            return null;
        }
        Branch branch = branchRepository.findById(branchId).orElse(null);
        if (branch != null && branch.getDefaultWarehouse() != null
                && branch.getDefaultWarehouse().getId() != null) {
            return branch.getDefaultWarehouse().getId();
        }
        return warehouseRepository.findByBranch_Id(branchId).stream()
                .filter(w -> w.getId() != null && w.isActive())
                .map(Warehouse::getId)
                .findFirst()
                .orElse(null);
    }

    private void validateInvoiceWarehouses(SalesInvoice invoice, Long branchId) {
        if (branchId == null || invoice.getItems() == null) {
            return;
        }

        for (SalesInvoiceItem item : invoice.getItems()) {
            if (item.isVoided()) {
                continue;
            }
            if (item.getWarehouseId() == null) {
                continue;
            }

            // Service products have no real inventory — the warehouseId carried on
            // the line is a frontend default, not a stock location to validate.
            if (item.getItemCode() != null) {
                Product product = productRepo.findByCodeAndIsActiveTrue(item.getItemCode()).orElse(null);
                if (product != null && product.isService()) {
                    continue;
                }
            }

            Warehouse warehouse = warehouseRepository.findById(item.getWarehouseId())
                    .orElseThrow(() -> new ResponseStatusException(
                            HttpStatus.BAD_REQUEST,
                            "Warehouse not found for item " + item.getItemCode()));
            branchAccessService.assertWarehouseMatchesBranch(warehouse, branchId, "Sales Invoice item");
        }
    }
}
