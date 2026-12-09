package com.billbull.backend.sales.delivery;

import org.hibernate.Hibernate;
import org.springframework.cache.annotation.CacheEvict;
import org.springframework.cache.annotation.Caching;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import com.billbull.backend.financials.generalledger.postingengine.PostingEngineService;
import com.billbull.backend.inventory.batch.BatchAllocation;
import com.billbull.backend.inventory.batch.BatchAllocationStatus;
import com.billbull.backend.inventory.batch.BatchSelectionRequest;
import com.billbull.backend.inventory.batch.BatchSelectionService;
import com.billbull.backend.inventory.product.Product;
import com.billbull.backend.inventory.product.ProductBarcode;
import com.billbull.backend.inventory.product.ProductBarcodeRepository;
import com.billbull.backend.inventory.product.ProductMediaRepository;
import com.billbull.backend.inventory.product.ProductPackingRepository;
import com.billbull.backend.inventory.product.ProductRepository;
import com.billbull.backend.inventory.warehouse.Warehouse;
import com.billbull.backend.inventory.warehouse.WarehouseRepository;
import com.billbull.backend.inventory.warehouse.WarehouseStockService;
import com.billbull.backend.inventory.warehouse.BinRepository;
import com.billbull.backend.inventory.serial.SerialMaster;
import com.billbull.backend.inventory.serial.SerialMasterRepository;
import com.billbull.backend.inventory.serial.SerialStatus;
import com.billbull.backend.purchase.stockmovement.StockMovement;
import com.billbull.backend.purchase.stockmovement.StockMovementRepository;
import com.billbull.backend.purchase.stockmovement.StockMovementService;
import com.billbull.backend.purchase.stockmovement.StockSourceType;
import com.billbull.backend.sales.invoice.SalesInvoice;
import com.billbull.backend.sales.invoice.SalesInvoiceItem;
import com.billbull.backend.sales.invoice.SalesInvoiceRepository;
import com.billbull.backend.sales.settings.SalesDocumentNumberingService;
import com.billbull.backend.sales.settings.SalesDocumentType;
import com.billbull.backend.sales.settings.SalesSettings;
import com.billbull.backend.sales.settings.SalesSettingsService;
import com.billbull.backend.sales.stockstrategy.StockDeductionStrategyService;
import com.billbull.backend.settings.branch.Branch;
import com.billbull.backend.settings.branch.BranchAccessService;
import com.billbull.backend.util.DocumentOrderingUtil;
import com.billbull.backend.inventory.warehouse.Bin;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

@Service
@Transactional
public class DeliveryNoteService {

    private final DeliveryNoteRepository repo;
    private final WarehouseStockService warehouseStockService;
    private final ProductRepository productRepo;
    private final WarehouseRepository warehouseRepo;
    private final StockMovementService stockMovementService;
    private final StockMovementRepository stockMovementRepo;
    private final com.billbull.backend.sales.salesorder.SalesOrderService salesOrderService;
    private final BinRepository binRepo;
    private final StockDeductionStrategyService stockStrategy;
    private final PostingEngineService postingEngineService;
    private final SalesInvoiceRepository salesInvoiceRepo;
    private final ProductBarcodeRepository barcodeRepo;
    private final ProductMediaRepository productMediaRepository;
    private final BranchAccessService branchAccessService;
    private final com.billbull.backend.common.ownership.OwnershipAccessService ownershipAccessService;
    private final ProductPackingRepository packingRepo;
    private final BatchSelectionService batchSelectionService;
    private final SalesSettingsService salesSettingsService;
    private final SalesDocumentNumberingService numberingService;
    private final DeliveryNoteBatchConsumptionRepository consumptionRepo;
    private final SerialMasterRepository serialMasterRepo;

    public DeliveryNoteService(
            DeliveryNoteRepository repo,
            WarehouseStockService warehouseStockService,
            ProductRepository productRepo,
            WarehouseRepository warehouseRepo,
            StockMovementService stockMovementService,
            StockMovementRepository stockMovementRepo,
            com.billbull.backend.sales.salesorder.SalesOrderService salesOrderService,
            BinRepository binRepo,
            StockDeductionStrategyService stockStrategy,
            PostingEngineService postingEngineService,
            SalesInvoiceRepository salesInvoiceRepo,
            ProductBarcodeRepository barcodeRepo,
            ProductMediaRepository productMediaRepository,
            BranchAccessService branchAccessService,
            com.billbull.backend.common.ownership.OwnershipAccessService ownershipAccessService,
            ProductPackingRepository packingRepo,
            BatchSelectionService batchSelectionService,
            SalesSettingsService salesSettingsService,
            SalesDocumentNumberingService numberingService,
            DeliveryNoteBatchConsumptionRepository consumptionRepo,
            SerialMasterRepository serialMasterRepo) {
        this.repo = repo;
        this.warehouseStockService = warehouseStockService;
        this.productRepo = productRepo;
        this.warehouseRepo = warehouseRepo;
        this.stockMovementService = stockMovementService;
        this.stockMovementRepo = stockMovementRepo;
        this.salesOrderService = salesOrderService;
        this.binRepo = binRepo;
        this.stockStrategy = stockStrategy;
        this.postingEngineService = postingEngineService;
        this.salesInvoiceRepo = salesInvoiceRepo;
        this.barcodeRepo = barcodeRepo;
        this.productMediaRepository = productMediaRepository;
        this.branchAccessService = branchAccessService;
        this.ownershipAccessService = ownershipAccessService;
        this.packingRepo = packingRepo;
        this.batchSelectionService = batchSelectionService;
        this.salesSettingsService = salesSettingsService;
        this.numberingService = numberingService;
        this.consumptionRepo = consumptionRepo;
        this.serialMasterRepo = serialMasterRepo;
    }

    @Transactional
    public String generateDeliveryNoteNumber() {
        return numberingService.preview(SalesDocumentType.DELIVERY_NOTE);
    }

    private DeliveryNoteResponse toResponse(DeliveryNote dn) {
        return toResponse(dn, true);
    }

    /**
     * {@code withItems=false} builds the header only (no product/batch lookups) — the list
     * page searches and pages those, then maps just the visible rows in full.
     */
    private DeliveryNoteResponse toResponse(DeliveryNote dn, boolean withItems) {
        if (withItems) {
            hydrateDeliveryItemDisplayData(dn);
        }

        DeliveryNoteResponse r = new DeliveryNoteResponse();

        r.id = dn.getId();
        r.dnNumber = dn.getDnNumber();
        r.dnDate = dn.getDnDate();

        r.customerCode = dn.getCustomerCode();
        r.customerName = dn.getCustomerName();

        r.salesOrderNo = dn.getSalesOrderNo();
        r.proformaNo = dn.getProformaNo();
        r.branchId = dn.getBranchId();
        r.branchName = dn.getBranchName();
        r.branchCode = dn.getBranchCode();

        // ✅ FIX: convert Warehouse entity → String
        r.warehouse = dn.getWarehouse() != null
                ? dn.getWarehouse().getName()
                : null;

        r.driverName = dn.getDriverName();
        r.vehicleNo = dn.getVehicleNo();
        r.trackingNo = dn.getTrackingNo();
        r.shippingAddress = dn.getShippingAddress();
        r.termsConditions = dn.getTermsConditions();

        r.receivedBy = dn.getReceivedBy();
        r.receivedDate = dn.getReceivedDate();
        r.dispatchedBy = dn.getDispatchedBy();
        r.dispatchedAt = dn.getDispatchedAt();
        r.deliveredBy = dn.getDeliveredBy();
        r.deliveredAt = dn.getDeliveredAt();
        r.deliveryRemarks = dn.getDeliveryRemarks();
        r.cancelledBy = dn.getCancelledBy();
        r.cancelledAt = dn.getCancelledAt();
        r.cancellationReason = dn.getCancellationReason();

        r.autoGenerated = dn.getAutoGenerated();
        r.sourceDocumentType = dn.getSourceDocumentType();
        r.sourceDocumentId = dn.getSourceDocumentId();
        r.linkedSalesInvoiceNumber = dn.getLinkedSalesInvoice() != null
                ? dn.getLinkedSalesInvoice().getInvoiceNumber()
                : null;

        // Auto-generated DNs from invoices are classified as "Picking" —
        // they represent warehouse pick instructions tied to the sale.
        // Manually linked (Before-Sale) DNs are classified as "Before Sale".
        r.type = (dn.getAutoGenerated() != null && dn.getAutoGenerated()
                && "SALES_INVOICE".equals(dn.getSourceDocumentType()))
                        ? "Picking"
                        : "Before Sale";

        r.totalLines = dn.getTotalLines();
        r.totalQty = dn.getTotalQty();
        r.totalBoxes = dn.getTotalBoxes();

        r.status = dn.getStatus();

        if (!withItems) {
            r.items = List.of();
            return r;
        }

        r.items = dn.getItems().stream().map(item -> {
            DeliveryNoteItemResponse ir = new DeliveryNoteItemResponse();
            ir.id = item.getId();
            ir.itemCode = item.getItemCode();
            ir.barcode = item.getBarcode();
            ir.description = item.getDescription();
            ir.unit = item.getUnit();
            ir.orderedQty = item.getOrderedQty();
            ir.image = item.getImage();
            ir.prevDeliveredQty = item.getPrevDeliveredQty();
            ir.foc = item.getFoc();
            ir.focUnit = item.getFocUnit();
            ir.remarks = item.getRemarks();
            ir.currentQty = item.getCurrentQty();
            ir.boxes = item.getBoxes();
            ir.binId = item.getBinId();
            ir.salesOrderItemId = item.getSalesOrderItemId();
            ir.sourceLineId = item.getSourceLineId();
            ir.price = item.getPrice() != null ? item.getPrice().doubleValue() : null;
            ir.disc = item.getDisc();
            ir.tax = item.getTax();
            ir.cost = item.getCost() != null ? item.getCost().doubleValue() : null;

            Product product = item.getProduct();
            if (product != null && product.getBrand() != null) {
                ir.brandName = product.getBrand().getName();
            }
            if (product != null && product.getDetailedDesc() != null) {
                ir.detailedDesc = product.getDetailedDesc();
            }
            boolean batchControlled = product != null && product.isBatch();
            ir.batchControlled = batchControlled;
            ir.fefoEnabled = product == null || product.isFefoEnabled();
            ir.minExpiryDaysForSale = product != null ? product.getMinExpiryDaysForSale() : 0;
            ir.baseRequiredQuantity = calculateLineBaseQty(item);
            ir.binCode = resolveBinCode(item.getBinId());
            ir.batchSelections = batchSelectionService.getSelectionsForDeliveryLine(dn, item);
            ir.batchSelectedQuantity = ir.batchSelections.stream()
                    .filter(selection -> selection.status == BatchAllocationStatus.RESERVED
                            || selection.status == BatchAllocationStatus.CONSUMED)
                    .mapToInt(selection -> selection.quantity != null ? selection.quantity : 0)
                    .sum();
            ir.batchSelectionMode = ir.batchSelections.stream()
                    .map(selection -> selection.allocationMethod != null ? selection.allocationMethod.name() : null)
                    .filter(mode -> mode != null && !mode.isBlank())
                    .findFirst()
                    .orElse(ir.fefoEnabled ? "AUTO_FEFO" : "MANUAL");
            return ir;
        }).toList();

        return r;
    }

    /** Null in hand-built tests = no cancelled-proforma check. */
    private com.billbull.backend.sales.proforma.ProformaService proformaService;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    public void setProformaService(com.billbull.backend.sales.proforma.ProformaService proformaService) {
        this.proformaService = proformaService;
    }

    /* ================= CREATE / UPDATE ================= */

    @CacheEvict(value = "stockAvailability", allEntries = true)
    public DeliveryNoteResponse create(DeliveryNoteRequest req) {
        salesOrderService.assertNotCancelled(req.salesOrderNo);
        if (proformaService != null) proformaService.assertNotCancelled(req.proformaNo);
        if (req.proformaNo != null && !req.proformaNo.trim().isEmpty() && !"-".equals(req.proformaNo)) {
            if (repo.existsActiveByProformaNo(req.proformaNo)) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, 
                    "An active Delivery Note already exists for Proforma: " + req.proformaNo);
            }
        }
        if (req.salesOrderNo != null && !req.salesOrderNo.trim().isEmpty()) {
            if (repo.existsActiveBySalesOrderNo(req.salesOrderNo)) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, 
                    "An active Delivery Note already exists for Sales Order: " + req.salesOrderNo);
            }
        }
        DeliveryNote dn = new DeliveryNote();
        mapToEntity(req, dn);
        dn.setDnNumber(numberingService.resolveNumberForCreate(
                SalesDocumentType.DELIVERY_NOTE,
                req.dnNumber));
        // QA-001: if every requested line was a service item (and got skipped
        // in mapToEntity), there's nothing to deliver — refuse with a clean
        // message instead of saving an empty DN that would later fail dispatch.
        if (dn.getItems() == null || dn.getItems().isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "No deliverable items found. Service items cannot be dispatched on a Delivery Note.");
        }
        dn.setStatus(DeliveryNoteStatus.DRAFT);
        return toResponse(repo.save(dn));
    }

    public DeliveryNoteResponse update(Long id, DeliveryNoteRequest req) {
        DeliveryNote dn = getEntity(id);

        if (dn.getStatus() != DeliveryNoteStatus.DRAFT) {
            throw new IllegalStateException("Only Draft notes can be edited");
        }

        String existingDnNumber = dn.getDnNumber();
        batchSelectionService.releaseDeliveryNote(dn.getId());
        dn.getItems().clear();
        mapToEntity(req, dn);
        dn.setDnNumber(numberingService.resolveNumberForUpdate(
                SalesDocumentType.DELIVERY_NOTE,
                existingDnNumber,
                req.dnNumber));
        return toResponse(repo.save(dn));
    }

    /* ================= READ ================= */

    @Transactional(readOnly = true)
    public List<DeliveryNoteResponse> list() {
        return listScoped(null, null).stream().map(this::toResponse).toList();
    }

    @Transactional(readOnly = true)
    public List<DeliveryNoteResponse> listByDateRange(java.time.LocalDate from, java.time.LocalDate to) {
        return listScoped(from, to).stream().map(this::toResponse).toList();
    }

    /**
     * The list tab's page: searches and pages header-only responses, then maps only the
     * visible rows with their items (product and batch-selection lookups per line).
     * A null range means every delivery note.
     */
    @Transactional(readOnly = true)
    public com.billbull.backend.util.PageResponse<DeliveryNoteResponse> page(
            java.time.LocalDate from, java.time.LocalDate to, int page, int size, String search, String status) {
        List<DeliveryNote> deliveryNotes = listScoped(from, to);
        Map<Long, DeliveryNote> byId = new HashMap<>();
        deliveryNotes.forEach(dn -> byId.put(dn.getId(), dn));
        return com.billbull.backend.util.PaginationUtil.paginate(
                deliveryNotes.stream().map(dn -> toResponse(dn, false)).toList(),
                page, size, search, status,
                rows -> rows.stream().map(r -> toResponse(byId.get(r.id))).toList());
    }

    /** Branch/ownership-scoped, sorted delivery notes; a null range means all of them. */
    private List<DeliveryNote> listScoped(java.time.LocalDate from, java.time.LocalDate to) {
        boolean ranged = from != null && to != null;
        List<DeliveryNote> deliveryNotes = new ArrayList<>(
                ownershipAccessService.filterOwned(
                        branchAccessService.filterBranchScoped(
                                ranged ? repo.findByDnDateBetween(from, to) : repo.findAll(),
                                DeliveryNote::getBranchId),
                        DeliveryNote::getCreatedByUserId));
        if (ranged) {
            DocumentOrderingUtil.sortByDocumentDateAndNumberDesc(
                    deliveryNotes, DeliveryNote::getDnDate, DeliveryNote::getDnNumber, DeliveryNote::getId);
        } else {
            DocumentOrderingUtil.sortByDocumentNumberAndDateDesc(
                    deliveryNotes, DeliveryNote::getDnDate, DeliveryNote::getDnNumber, DeliveryNote::getId);
        }
        return deliveryNotes;
    }

    @Transactional(readOnly = true)
    public DeliveryNoteResponse get(Long id) {
        return toResponse(getEntity(id));
    }

    @Transactional(readOnly = true)
    public List<DeliveryNoteResponse> getUninvoicedForCustomer(String customerCode) {
        // Exclude only CANCELLED so DRAFT, DISPATCHED, and DELIVERED all appear in
        // modal
        List<DeliveryNote> deliveryNotes = new ArrayList<>(
                repo.findUninvoicedByCustomer(customerCode, DeliveryNoteStatus.CANCELLED));
        DocumentOrderingUtil.sortByDocumentNumberAndDateDesc(
                deliveryNotes,
                DeliveryNote::getDnDate,
                DeliveryNote::getDnNumber,
                DeliveryNote::getId);
        return deliveryNotes.stream()
                .filter(note -> branchAccessService.canAccessTransactionBranch(note.getBranchId()))
                .map(this::toResponse)
                .toList();
    }

    public void delete(Long id) {
        DeliveryNote dn = getEntity(id);
        // A dispatched or delivered note has moved (or reserved) stock and may have posted revenue
        // and COGS; deleting the row would orphan those. Cancel it instead, which unwinds them.
        if (dn.getStatus() == DeliveryNoteStatus.DISPATCHED || dn.getStatus() == DeliveryNoteStatus.DELIVERED) {
            throw new IllegalStateException("A " + dn.getStatus().name().toLowerCase()
                    + " delivery note cannot be deleted. Cancel it instead.");
        }
        batchSelectionService.releaseDeliveryNote(id);
        repo.delete(dn);
    }

    /* ================= STATUS FLOW ================= */

    public DeliveryNoteResponse markDispatched(Long id) {

        DeliveryNote dn = getEntity(id);

        if (dn.getStatus() != DeliveryNoteStatus.DRAFT) {
            throw new IllegalStateException("Only Draft notes can be dispatched");
        }

        boolean stockCheckRequired = salesSettingsService.getSettings().isStockCheckRequired();
        if (stockStrategy.canDeliveryNoteDeductStock()) {
            for (DeliveryNoteItem item : dn.getItems()) {
                ensureDispatchBinAssignment(dn, item);

                int qty = item.getCurrentQty() != null ? item.getCurrentQty() : 0;
                int foc = item.getFoc() != null ? item.getFoc() : 0;
                int baseQty = resolveBaseQty(item.getProduct().getId(), item.getUnit(), qty);
                String effectiveFocUnit = (item.getFocUnit() != null && !item.getFocUnit().isBlank())
                        ? item.getFocUnit() : item.getUnit();
                int baseFoc = resolveBaseQty(item.getProduct().getId(), effectiveFocUnit, foc);
                BigDecimal requested = BigDecimal.valueOf((long) baseQty + baseFoc);
                BigDecimal available = warehouseStockService.getAvailableStock(
                        dn.getWarehouse().getId(),
                        item.getProduct().getId())
                        .add(BigDecimal.valueOf(baseQty));

                // Only enforce when stock check is enabled
                if (stockCheckRequired && available.compareTo(requested) < 0) {
                    throw new IllegalStateException(
                            "Insufficient stock for " + item.getProduct().getCode() +
                                    " | Available: " + available +
                                    " | Requested: " + requested);
                }

                if (isBatchControlled(item)) {
                    ensureBatchSelectionExact(dn, item, baseQty + baseFoc);
                }
            }
        } else {
            for (DeliveryNoteItem item : dn.getItems()) {
                if (isBatchControlled(item)) {
                    ensureBatchSelectionExact(dn, item, calculateLineBaseQty(item));
                }
            }
        }

        dn.setStatus(DeliveryNoteStatus.DISPATCHED);
        dn.setDispatchedBy(currentUsername());
        dn.setDispatchedAt(java.time.LocalDateTime.now());
        DeliveryNote saved = repo.save(dn);

        // Update linked Sales Order status to release SO-level reservation.
        // SI-sourced DNs have no SO — skip this step for them.
        if (dn.getSalesOrderNo() != null && !dn.getSalesOrderNo().isBlank()) {
            salesOrderService.updateStatus(
                    dn.getSalesOrderNo(),
                    com.billbull.backend.sales.salesorder.SalesOrderStatus.DISPATCHED);

            // Release any stale RESERVED SO batch allocations whose source line is not
            // referenced by this DN (e.g. orphaned allocations from a previous item-ID
            // recreation). Only SO lines actively inherited by this DN are kept.
            java.util.Set<Long> activeSoLineIds = dn.getItems().stream()
                    .map(com.billbull.backend.sales.delivery.DeliveryNoteItem::getSalesOrderItemId)
                    .filter(lineId -> lineId != null)
                    .collect(java.util.stream.Collectors.toSet());
            if (!activeSoLineIds.isEmpty()) {
                salesOrderService.findIdBySoNumber(dn.getSalesOrderNo()).ifPresent(soId ->
                        batchSelectionService.releaseStaleOrderLines(soId, activeSoLineIds));
            }
        }

        return toResponse(saved);
    }

    @Caching(evict = {
        @CacheEvict(value = "stockAvailability", allEntries = true),
        @CacheEvict(value = "productList", allEntries = true)
    })
    @Transactional(rollbackFor = Exception.class, isolation = Isolation.READ_COMMITTED)
    public DeliveryNoteResponse markDelivered(Long id, String receivedBy) {
        return markDelivered(id, receivedBy, null);
    }

    /** {@link #markDelivered(Long, String)} with an optional proof-of-delivery note. */
    @Caching(evict = {
        @CacheEvict(value = "stockAvailability", allEntries = true),
        @CacheEvict(value = "productList", allEntries = true)
    })
    @Transactional(rollbackFor = Exception.class, isolation = Isolation.READ_COMMITTED)
    public DeliveryNoteResponse markDelivered(Long id, String receivedBy, String remarks) {

        DeliveryNote dn = getEntity(id);

        if (dn.getStatus() != DeliveryNoteStatus.DISPATCHED) {
            throw new IllegalStateException("Only Dispatched notes can be delivered");
        }

        // FIX 3 — Idempotency guard: if GL journals already posted for this DN,
        // skip the accounting block entirely to prevent duplicate entries.
        // (Safe to re-enter for status/stock updates since stock duplication guard
        // is handled separately by StockMovementService.)
        if (dn.isFinancialPosted()) {
            dn.setStatus(DeliveryNoteStatus.DELIVERED);
            stampDelivered(dn, remarks);
            dn.setReceivedBy(receivedBy);
            dn.setReceivedDate(LocalDate.now());
            if (dn.getSalesOrderNo() != null && !dn.getSalesOrderNo().isBlank()) {
                salesOrderService.updateDeliveredQuantities(dn.getSalesOrderNo(), dn.getItems());
            }
            return toResponse(repo.save(dn));
        }

        boolean stockCheckRequired = salesSettingsService.getSettings().isStockCheckRequired();
        if (stockStrategy.canDeliveryNoteDeductStock()) {
            postDeliveryDeductions(dn, stockCheckRequired);
        } else {
            for (DeliveryNoteItem item : dn.getItems()) {
                if (!isBatchControlled(item)) {
                    continue;
                }
                List<BatchAllocation> allocations = batchSelectionService.getReservedForDeliverySource(dn, item);
                int selectedQty = allocations.stream()
                        .mapToInt(allocation -> allocation.getQuantity() != null ? allocation.getQuantity() : 0)
                        .sum();
                int requiredQty = calculateLineBaseQty(item);
                if (selectedQty != requiredQty) {
                    throw new IllegalStateException(
                            "Batch selection must exactly match delivery quantity for " + item.getItemCode()
                                    + ". Selected: " + selectedQty + " | Required: " + requiredQty);
                }
                batchSelectionService.markConsumedForDelivery(dn, item, allocations);
            }
        }

        dn.setStatus(DeliveryNoteStatus.DELIVERED);
        stampDelivered(dn, remarks);
        dn.setReceivedBy(receivedBy);
        dn.setReceivedDate(LocalDate.now());

        // Update linked Sales Order delivered quantities.
        // SI-sourced DNs have no SO — skip this step for them.
        if (dn.getSalesOrderNo() != null && !dn.getSalesOrderNo().isBlank()) {
            salesOrderService.updateDeliveredQuantities(dn.getSalesOrderNo(), dn.getItems());
        }

        // REVENUE + COGS RECOGNITION (IFRS 15 — FIX 1: unified approach)
        // Only runs if this DN is already linked to an invoice.
        // For Before-Sale DNs not yet linked to an invoice: recognition is deferred
        // and triggered by linkDeliveryNotesToInvoice() when the invoice is later raised.
        SalesInvoice invoice = dn.getLinkedSalesInvoice();
        if (invoice != null) {
            Hibernate.initialize(invoice.getItems());
            recognizeRevenueForDeliveredDn(dn, invoice);
        }

        // Persist per-item cost snapshot for later COGS reversal on returns (Phase 3.3) — only
        // once the cost is booked. A DN delivered before its invoice exists carries a placeholder
        // cost until linkDeliveryNotesToInvoice recognises it, and records its rows then.
        if (dn.isFinancialPosted()) {
            persistConsumptions(dn);
        }

        // §5.4 Mark serials SOLD at delivery for WORKFLOW_DRIVEN path.
        // The linked invoice items carry the serialNumber scanned at order/quote time.
        if (invoice != null && invoice.getItems() != null) {
            for (com.billbull.backend.sales.invoice.SalesInvoiceItem item : invoice.getItems()) {
                if (item.getSerialNumber() != null && !item.getSerialNumber().isBlank()) {
                    serialMasterRepo.findBySerialNumberForUpdate(item.getSerialNumber()).ifPresent(serial -> {
                        if (serial.getStatus() == SerialStatus.AVAILABLE || serial.getStatus() == SerialStatus.RESERVED) {
                            serial.setStatus(SerialStatus.SOLD);
                            serial.setSoldInvoiceId(invoice.getId());
                            serialMasterRepo.save(serial);
                        }
                    });
                }
            }
        }

        return toResponse(repo.save(dn));
    }

    public DeliveryNoteResponse advanceStatus(Long id, String receivedBy) {
        DeliveryNote dn = getEntity(id);
        if (dn.getStatus() == DeliveryNoteStatus.DRAFT) {
            return markDispatched(id);
        } else if (dn.getStatus() == DeliveryNoteStatus.DISPATCHED) {
            return markDelivered(id, receivedBy);
        } else {
            throw new IllegalStateException("Note is already delivered, cancelled, or in an invalid state");
        }
    }

    /**
     * Deducts stock for every line of a note being delivered.
     *
     * <p>The same product can legitimately sit on several lines (a different discount, description
     * or FOC split), but the ledger accepts exactly one deduction per note + product + bin + batch
     * — that is its double-post guard. Posting line by line made the second line of a repeated item
     * trip that guard ("Duplicate deduction blocked"), so each product's lines are added together
     * here, checked against stock as one quantity, and posted once per stock identity.
     */
    private void postDeliveryDeductions(DeliveryNote dn, boolean stockCheckRequired) {
        Map<Long, List<DeliveryNoteItem>> linesByProduct = new java.util.LinkedHashMap<>();
        for (DeliveryNoteItem item : dn.getItems()) {
            if (item.getProduct() == null) {
                continue;
            }
            linesByProduct.computeIfAbsent(item.getProduct().getId(), k -> new ArrayList<>()).add(item);
        }

        for (List<DeliveryNoteItem> lines : linesByProduct.values()) {
            DeliveryNoteItem first = lines.get(0);
            if (isBatchControlled(first)) {
                postAllocatedBatchDeliveryDeduction(dn, lines);
                continue;
            }

            int requested = lines.stream().mapToInt(this::calculateLineBaseQty).sum();
            // Pre-check physical stock with a record lock only when stock check is enabled.
            // When it is off, allow the deduction to proceed into negative.
            BigDecimal physicalAvailable = stockMovementService.getAvailableStockForUpdate(
                    dn.getWarehouse().getId(), first.getProduct().getId());
            if (stockCheckRequired && physicalAvailable.compareTo(BigDecimal.valueOf(requested)) < 0) {
                throw new IllegalStateException(
                        "Insufficient stock for " + describeProduct(first.getProduct())
                                + lineCountNote(lines)
                                + " | Available: " + physicalAvailable.stripTrailingZeros().toPlainString()
                                + " | Requested: " + requested);
            }

            // Deduct exact batch/bin identities so visible stock is reduced.
            postBatchAwareDeliveryDeduction(dn, lines, !stockCheckRequired);
        }
    }

    /** "02120 - 1.5HP CENTRIFUGAL PUMP" — what the user sees on the line, not an internal id. */
    private static String describeProduct(Product product) {
        if (product == null) {
            return "item";
        }
        String code = product.getCode();
        String name = product.getName();
        if (code != null && !code.isBlank() && name != null && !name.isBlank()) {
            return code + " - " + name;
        }
        if (code != null && !code.isBlank()) {
            return code;
        }
        return name != null && !name.isBlank() ? name : "product #" + product.getId();
    }

    private static String lineCountNote(List<DeliveryNoteItem> lines) {
        return lines.size() > 1 ? " (" + lines.size() + " lines combined)" : "";
    }

    private void postBatchAwareDeliveryDeduction(DeliveryNote dn, List<DeliveryNoteItem> lines, boolean negativeOverride) {
        Long warehouseId = dn.getWarehouse().getId();
        Product product = lines.get(0).getProduct();
        Long productId = product.getId();

        // Shared across the product's lines: a bin already claimed by an earlier line offers the
        // next line only what is left in it, and every bin is posted exactly once below.
        java.util.Map<Long, Integer> binDeductions = new java.util.LinkedHashMap<>();

        for (DeliveryNoteItem item : lines) {
            int remaining = calculateLineBaseQty(item);
            if (remaining <= 0) {
                continue;
            }

            if (item.getBinId() != null) {
                remaining = collectDeductionsFromBin(warehouseId, productId, item.getBinId(), remaining, binDeductions);
                if (remaining > 0 && !negativeOverride) {
                    throw new IllegalStateException(
                            "Selected bin does not have enough stock for " + describeProduct(product)
                                    + lineCountNote(lines) + ". Short by: " + remaining);
                }
            } else {
                for (Object[] row : stockMovementRepo.findActiveBinsByWarehouseAndProduct(warehouseId, productId)) {
                    if (remaining <= 0) {
                        break;
                    }
                    Long binId = (Long) row[0];
                    remaining = collectDeductionsFromBin(warehouseId, productId, binId, remaining, binDeductions);
                }

                if (remaining > 0) {
                    remaining = collectDeductionsFromBin(warehouseId, productId, null, remaining, binDeductions);
                }

                if (remaining > 0 && !negativeOverride && salesSettingsService.getSettings().isStockCheckRequired()) {
                    throw new IllegalStateException(
                            "Insufficient batch/bin stock for " + describeProduct(product)
                                    + lineCountNote(lines) + ". Short by: " + remaining);
                }
            }

            if (remaining > 0 && negativeOverride) {
                binDeductions.merge(item.getBinId(), remaining, Integer::sum);
            }
        }

        for (java.util.Map.Entry<Long, Integer> entry : binDeductions.entrySet()) {
            Long binId = entry.getKey();
            int deductQty = entry.getValue();
            BinLocation location = resolveBinLocation(binId);
            stockMovementService.postOutboundStock(
                    StockSourceType.DELIVERY_NOTE,
                    dn.getId(),
                    productId,
                    warehouseId,
                    binId,
                    location.zoneId,
                    location.locatorId,
                    null,
                    null,
                    deductQty,
                    dn.getDnNumber(),
                    negativeOverride);
        }
    }

    private void postAllocatedBatchDeliveryDeduction(DeliveryNote dn, List<DeliveryNoteItem> lines) {
        // Two lines of one product may draw from the same batch in the same bin; their
        // allocations are summed per (bin, batch, expiry) so each identity is posted once.
        Map<List<Object>, BatchAllocation> identityRep = new java.util.LinkedHashMap<>();
        Map<List<Object>, Integer> identityQty = new HashMap<>();
        Map<DeliveryNoteItem, List<BatchAllocation>> consumedByLine = new java.util.LinkedHashMap<>();

        for (DeliveryNoteItem item : lines) {
            int totalToDeduct = calculateLineBaseQty(item);
            if (totalToDeduct <= 0) {
                continue;
            }

            List<BatchAllocation> allocations = batchSelectionService.getReservedForDeliverySource(dn, item);
            int selectedQty = allocations.stream()
                    .mapToInt(allocation -> allocation.getQuantity() != null ? allocation.getQuantity() : 0)
                    .sum();
            if (selectedQty != totalToDeduct) {
                throw new IllegalStateException(
                        "Batch selection must exactly match delivery quantity for "
                                + describeProduct(item.getProduct())
                                + " (line " + (dn.getItems().indexOf(item) + 1) + ")"
                                + ". Selected: " + selectedQty + " | Required: " + totalToDeduct);
            }

            for (BatchAllocation allocation : allocations) {
                List<Object> key = java.util.Arrays.asList(
                        allocation.getBinId(),
                        normalizeBatchNumber(allocation.getBatchNumber()),
                        allocation.getExpiryDate());
                identityRep.putIfAbsent(key, allocation);
                identityQty.merge(key, allocation.getQuantity() != null ? allocation.getQuantity() : 0, Integer::sum);
            }
            consumedByLine.put(item, allocations);
        }

        Long productId = lines.get(0).getProduct().getId();
        for (Map.Entry<List<Object>, BatchAllocation> entry : identityRep.entrySet()) {
            int qty = identityQty.getOrDefault(entry.getKey(), 0);
            if (qty <= 0) {
                continue;
            }
            BatchAllocation allocation = entry.getValue();
            Long binId = allocation.getBinId();
            BinLocation location = resolveBinLocation(binId);
            stockMovementService.postOutboundStock(
                    StockSourceType.DELIVERY_NOTE,
                    dn.getId(),
                    productId,
                    dn.getWarehouse().getId(),
                    binId,
                    location.zoneId,
                    location.locatorId,
                    allocation.getBatchNumber(),
                    allocation.getExpiryDate(),
                    qty,
                    dn.getDnNumber());
        }

        consumedByLine.forEach((item, allocations) ->
                batchSelectionService.markConsumedForDelivery(dn, item, allocations));
    }

    private int collectDeductionsFromBin(
            Long warehouseId,
            Long productId,
            Long binId,
            int requestedQty,
            java.util.Map<Long, Integer> binDeductions) {
        if (requestedQty <= 0) {
            return 0;
        }

        // Deductions are posted at the bin level, so only the bin's total matters; an earlier
        // line of the same product may already have claimed part of it.
        int binStock = loadPositiveStockIdentities(warehouseId, productId, binId).stream()
                .mapToInt(identity -> identity.quantity)
                .sum();
        int stillFree = binStock - binDeductions.getOrDefault(binId, 0);
        if (stillFree <= 0) {
            return requestedQty;
        }

        int deductQty = Math.min(requestedQty, stillFree);
        binDeductions.merge(binId, deductQty, Integer::sum);
        return requestedQty - deductQty;
    }

    private List<StockIdentity> loadPositiveStockIdentities(Long warehouseId, Long productId, Long binId) {
        return stockMovementRepo.findStockIdentitiesByProductAndBin(warehouseId, productId, binId)
                .stream()
                .map(row -> new StockIdentity(
                        normalizeBatchNumber(row[0] != null ? row[0].toString() : null),
                        (LocalDate) row[1],
                        row[2] != null ? ((Number) row[2]).intValue() : 0))
                .filter(identity -> identity.quantity > 0)
                .sorted(Comparator
                        .comparing((StockIdentity identity) -> identity.expiryDate != null
                                ? identity.expiryDate : LocalDate.MAX)
                        .thenComparing(identity -> identity.batchNumber != null ? identity.batchNumber : ""))
                .toList();
    }

    private void reverseDeliveryDeduction(DeliveryNote dn, DeliveryNoteItem item) {
        List<StockMovement> deductions = stockMovementRepo
                .findBySourceTypeAndSourceIdAndProductIdAndQuantityLessThan(
                        StockSourceType.DELIVERY_NOTE,
                        dn.getId(),
                        item.getProduct().getId(),
                        0);

        for (StockMovement deduction : deductions) {
            stockMovementService.reverseOutboundStock(
                    StockSourceType.DELIVERY_NOTE,
                    dn.getId(),
                    item.getProduct().getId(),
                    deduction.getWarehouseId() != null ? deduction.getWarehouseId() : dn.getWarehouse().getId(),
                    deduction.getBinId(),
                    deduction.getZoneId(),
                    deduction.getLocatorId(),
                    deduction.getBatchNumber(),
                    deduction.getExpiryDate(),
                    deduction.getQuantity().abs().intValue(), // ARCHFIX §1.11: quantity is BigDecimal; reverseOutboundStock takes Integer
                    dn.getDnNumber() + "-REV");
        }
    }

    private BinLocation resolveBinLocation(Long binId) {
        if (binId == null) {
            return new BinLocation(null, null);
        }

        Bin bin = binRepo.findById(binId).orElse(null);
        if (bin == null) {
            return new BinLocation(null, null);
        }

        Long locatorId = bin.getLocator() != null ? bin.getLocator().getId() : null;
        Long zoneId = bin.getLocator() != null && bin.getLocator().getZone() != null
                ? bin.getLocator().getZone().getId()
                : null;
        return new BinLocation(zoneId, locatorId);
    }

    private String normalizeBatchNumber(String batchNumber) {
        if (batchNumber == null) {
            return null;
        }
        String trimmed = batchNumber.trim();
        return trimmed.isEmpty() || "-".equals(trimmed) ? null : trimmed;
    }

    private static class StockIdentity {
        private final String batchNumber;
        private final LocalDate expiryDate;
        private final int quantity;

        private StockIdentity(String batchNumber, LocalDate expiryDate, int quantity) {
            this.batchNumber = batchNumber;
            this.expiryDate = expiryDate;
            this.quantity = quantity;
        }
    }

    private static class BinLocation {
        private final Long zoneId;
        private final Long locatorId;

        private BinLocation(Long zoneId, Long locatorId) {
            this.zoneId = zoneId;
            this.locatorId = locatorId;
        }
    }

    @CacheEvict(value = "stockAvailability", allEntries = true)
    @Transactional(rollbackFor = Exception.class)
    public DeliveryNoteResponse cancel(Long id) {
        return cancel(id, null);
    }

    /**
     * Cancels a note, unwinding whatever its status had done (reservations for a draft or
     * dispatched note; stock and revenue/COGS journals for a delivered one). A cancelled note is
     * refused (409): cancelling it again would re-run the Sales Order revert to CONFIRMED and could
     * undo a later note's dispatch.
     */
    @CacheEvict(value = "stockAvailability", allEntries = true)
    @Transactional(rollbackFor = Exception.class)
    public DeliveryNoteResponse cancel(Long id, String reason) {
        DeliveryNote dn = getEntity(id);
        if (dn.getStatus() == DeliveryNoteStatus.CANCELLED) {
            throw new IllegalStateException("Delivery note " + dn.getDnNumber() + " is already cancelled.");
        }

        // If DELIVERED, reverse stock movements AND accounting journals
        if (dn.getStatus() == DeliveryNoteStatus.DELIVERED) {
            if (stockStrategy.canDeliveryNoteDeductStock()) {
                Set<Long> reversedProductIds = new HashSet<>();
                for (DeliveryNoteItem item : dn.getItems()) {
                    if (item.getProduct() != null && reversedProductIds.add(item.getProduct().getId())) {
                        reverseDeliveryDeduction(dn, item);
                    }
                }
            }
            batchSelectionService.restoreConsumedDeliveryNote(dn.getId());

            // FIX 3 + FIX 4 — Only reverse accounting if it was actually posted.
            // Use stored DN amounts directly (not recalculated) to prevent rounding mismatch.
            if (dn.isFinancialPosted()) {
                BigDecimal recognizedRevenue = dn.getRecognizedRevenue();
                BigDecimal recognizedCogs = dn.getRecognizedCogs();

                if ((recognizedRevenue != null && recognizedRevenue.compareTo(BigDecimal.ZERO) > 0)
                        || (recognizedCogs != null && recognizedCogs.compareTo(BigDecimal.ZERO) > 0)) {

                    postingEngineService.reverseJournalFromDeliveryNoteCancellation(
                            dn.getDnNumber(),
                            LocalDate.now(),
                            recognizedRevenue != null ? recognizedRevenue : BigDecimal.ZERO,
                            recognizedCogs != null ? recognizedCogs : BigDecimal.ZERO);

                    // FIX 4 — Subtract the DN's recognized amounts from invoice items
                    // using stored DN totals distributed proportionally by qty.
                    // This is exact even when rounding snap was applied on the final delivery.
                    SalesInvoice invoice = dn.getLinkedSalesInvoice();
                    if (invoice != null) {
                        Hibernate.initialize(invoice.getItems());
                        resetInvoiceItemRecognition(dn, invoice);
                        invoice.setDeliveryStatus(com.billbull.backend.sales.invoice.DeliveryStatus.PENDING);
                    }
                }

                dn.setFinancialPosted(false);
                dn.setRecognizedRevenue(BigDecimal.ZERO);
                dn.setRecognizedCogs(BigDecimal.ZERO);
            }
        } else {
            batchSelectionService.releaseDeliveryNote(dn.getId());
        }

        dn.setStatus(DeliveryNoteStatus.CANCELLED);
        stampCancelled(dn, reason);

        // Revert Sales Order status to release reservation back to SO level
        if (dn.getSalesOrderNo() != null && !dn.getSalesOrderNo().isBlank()) {
            salesOrderService.updateStatus(
                    dn.getSalesOrderNo(),
                    com.billbull.backend.sales.salesorder.SalesOrderStatus.CONFIRMED);
        }

        return toResponse(repo.save(dn));
    }

    /* ================= INTERNAL ================= */

    /**
     * FIX 1 — Unified revenue + COGS recognition entry point.
     *
     * Called from markDelivered() when the DN already has a linked invoice, and
     * from linkDeliveryNotesToInvoice() for Before-Sale DNs that were delivered
     * before the invoice was raised.
     *
     * Mutates: dn (recognizedRevenue, recognizedCogs, financialPosted)
     *          invoice.items (accumulates recognizedRevenue, recognizedCogs)
     *          invoice (deliveryStatus = DELIVERED on final delivery)
     *
     * Idempotent: returns immediately if financialPosted is already true.
     */
    /**
     * Persists a cost-snapshot row for every DN line so that SalesReturnService can later reverse
     * COGS at the original cost (not current WAC).
     *
     * <p>A row records what actually left stock: {@code quantity} in BASE units, paid + free —
     * the same quantity stock deduction posted — at the line's base-unit cost, so
     * {@code totalCost} is exactly the COGS the delivery journal booked for that line.
     * Written once the DN is financially posted (its cost is final), never before: a Before-Sale
     * DN is costed when its invoice links it, see {@link #linkDeliveryNotesToInvoice}.
     * Idempotent: skips lines whose consumptions are already recorded.
     */
    private void persistConsumptions(DeliveryNote dn) {
        if (dn == null || dn.getItems() == null) return;
        for (DeliveryNoteItem item : dn.getItems()) {
            if (item.getCost() == null || item.getCost().signum() <= 0) continue;
            Long dnItemId = item.getId();
            if (dnItemId != null && !consumptionRepo.findByDeliveryNoteItemId(dnItemId).isEmpty()) continue;

            int qty = deliveredBaseQty(item);
            if (qty <= 0) continue;

            BigDecimal unitCost  = item.getCost();
            BigDecimal totalCost = unitCost.multiply(BigDecimal.valueOf(qty));

            DeliveryNoteBatchConsumption c = new DeliveryNoteBatchConsumption();
            c.setDeliveryNoteId(dn.getId());
            c.setDeliveryNoteItemId(dnItemId);
            c.setItemCode(item.getItemCode());
            c.setQuantity(qty);
            c.setUnitCost(unitCost);
            c.setTotalCost(totalCost);
            consumptionRepo.save(c);
        }
    }

    /**
     * The invoice line a delivered DN line's cost belongs to.
     *
     * <p>A DN generated from this very invoice (auto-delivery: POS checkout, Fast Sale, PI
     * conversion) records each line's origin in {@code sourceLineId}, so the line is found
     * exactly. That matters whenever a product appears on more than one invoice line — a POS
     * cart sells a batch- or serial-controlled product one unit per line — where matching by
     * item code would stamp the first line every time and leave the rest without a cost.
     *
     * <p>Any other DN (raised from a Sales Order, or delivered before the invoice existed) keeps
     * the item-code match, {@code byItemCode}, unchanged: its {@code sourceLineId}, when set,
     * refers to a line of a different document.
     */
    static SalesInvoiceItem invoiceLineForCost(DeliveryNote dn, DeliveryNoteItem dnItem,
            SalesInvoice invoice, SalesInvoiceItem byItemCode) {
        boolean dnOfThisInvoice = invoice != null && invoice.getId() != null
                && "SALES_INVOICE".equals(dn.getSourceDocumentType())
                && invoice.getId().equals(dn.getSourceDocumentId());
        if (dnOfThisInvoice && dnItem.getSourceLineId() != null && invoice.getItems() != null) {
            for (SalesInvoiceItem line : invoice.getItems()) {
                if (dnItem.getSourceLineId().equals(line.getId())) {
                    return line;
                }
            }
        }
        return byItemCode;
    }

    private void recognizeRevenueForDeliveredDn(DeliveryNote dn, SalesInvoice invoice) {
        if (dn.isFinancialPosted()) return;

        BigDecimal totalRecognizedRevenue = BigDecimal.ZERO;
        BigDecimal totalCogs = BigDecimal.ZERO;

        for (DeliveryNoteItem dnItem : dn.getItems()) {
            int deliveredQty = deliveredBaseQty(dnItem);
            if (deliveredQty <= 0) continue;

            // Cost source: try weighted average from stock ledger first, fall back to product pricing.
            // PDF §16 / QA §I: "If the inventory cost cannot be determined, the sale must not be
            // permitted to post." Block delivery for inventory-tracked items with no cost.
            Product product = dnItem.getProduct();
            BigDecimal fallbackCost = (product.getPricing() != null)
                    ? product.getPricing().getCost() : null;
            BigDecimal productCost = stockMovementService.getCostForOutbound(
                    product.getId(), dn.getWarehouse().getId(), fallbackCost);

            // PDF §16 / QA §I: block delivery if cost is completely undetermined (no WAC, no pricing cost).
            // Items with a pricing cost of zero are allowed (service items, free goods).
            BigDecimal effectiveCost;
            if (productCost == null) {
                // getCostForOutbound returned null → both WAC and fallbackCost are null.
                throw new ResponseStatusException(
                        org.springframework.http.HttpStatus.UNPROCESSABLE_ENTITY,
                        "Cannot deliver item '" + product.getName() + "' (code=" + product.getCode()
                                + "): inventory cost is unknown. Post a GRN or configure a product cost before delivery.");
            } else if (productCost.compareTo(BigDecimal.ZERO) > 0) {
                effectiveCost = productCost;
            } else {
                // Explicitly zero-cost product (service / free-of-charge) — COGS = 0, allowed.
                effectiveCost = BigDecimal.ZERO;
            }
            BigDecimal itemCogs = effectiveCost.multiply(BigDecimal.valueOf(deliveredQty));
            totalCogs = totalCogs.add(itemCogs);

            // The unit cost (per BASE unit) these units left at; the COGS journal and every line
            // figure below are built from it.
            dnItem.setCost(effectiveCost);
        }

        // Which invoice line each delivered unit belongs to (exact source line for this
        // invoice's own DN; otherwise outstanding quantity per same-code line), after replaying
        // the deliveries already posted against this invoice.
        InvoiceLineDeliveryAllocator.Result allocation = InvoiceLineDeliveryAllocator.allocate(
                invoice, priorPostedDeliveries(dn, invoice, false), dn, memoisedBaseQty());

        for (SalesInvoiceItem line : allocation.linesReached()) {
            // Revenue follows paid units: this delivery's share is the line's recognised target
            // after it minus the target before it, never more than the line has left.
            BigDecimal net = line.getNetAmount() != null ? line.getNetAmount() : BigDecimal.ZERO;
            BigDecimal remaining = net.subtract(line.getRecognizedRevenue()).max(BigDecimal.ZERO);
            BigDecimal revenue = allocation.revenueDelta(line).min(remaining);
            if (revenue.signum() > 0) {
                totalRecognizedRevenue = totalRecognizedRevenue.add(revenue);
                line.setRecognizedRevenue(line.getRecognizedRevenue().add(revenue));
            }
        }
        for (InvoiceLineDeliveryAllocator.Share share : allocation.shares) {
            if (share.line() == null) continue; // no invoice line: cost reaches the journal only
            BigDecimal unitCost = share.dnItem().getCost() != null ? share.dnItem().getCost() : BigDecimal.ZERO;
            // Line COGS: the base units of this line that left (paid + free) at their unit cost.
            share.line().setRecognizedCogs(share.line().getRecognizedCogs()
                    .add(unitCost.multiply(BigDecimal.valueOf(share.totalBase()))));
            // Cost-at-sale, per BASE unit — the same figure the COGS entry used. Only fills a line
            // that has none; POS checkout leaves inventory lines empty so this is what costs them.
            if (share.line().getCost() == null || share.line().getCost().signum() == 0) {
                share.line().setCost(unitCost);
            }
        }

        // Final delivery: every line's revenue is recognised (as before — a service line, which
        // never reaches a DN, still holds this back) AND every line a delivery reached has had
        // its full ordered quantity, paid and free, in base units. Revenue alone is not enough:
        // with packing units it used to read "done" after one box of two.
        boolean allRevenueRecognized = invoice.getItems().stream()
                .allMatch(si -> {
                    BigDecimal net = si.getNetAmount() != null
                            ? si.getNetAmount() : BigDecimal.ZERO;
                    return si.getRecognizedRevenue().compareTo(net) >= 0;
                });
        boolean allQuantityDelivered = allocation.states.values().stream()
                .filter(InvoiceLineDeliveryAllocator.LineState::touched)
                .allMatch(InvoiceLineDeliveryAllocator.LineState::fullyDelivered);
        boolean isFinalDelivery = allRevenueRecognized && allQuantityDelivered;
        if (isFinalDelivery) {
            // Compare against the sum of item netAmounts — the same base that each delivery
            // draw-down targets. Using invoice.subTotal would include footer discount add-backs
            // and exclude tax, causing a large spurious snap on discounted/taxed invoices.
            BigDecimal totalItemNet = invoice.getItems().stream()
                    .map(si -> si.getNetAmount() != null
                            ? si.getNetAmount() : BigDecimal.ZERO)
                    .reduce(BigDecimal.ZERO, BigDecimal::add);
            BigDecimal totalAlreadyRecognized = invoice.getItems().stream()
                    .map(SalesInvoiceItem::getRecognizedRevenue)
                    .reduce(BigDecimal.ZERO, BigDecimal::add);
            BigDecimal rounding = totalItemNet.subtract(totalAlreadyRecognized);
            if (rounding.abs().compareTo(BigDecimal.valueOf(0.10)) <= 0
                    && rounding.compareTo(BigDecimal.ZERO) != 0) {
                totalRecognizedRevenue = totalRecognizedRevenue.add(rounding);
            }
            invoice.setDeliveryStatus(com.billbull.backend.sales.invoice.DeliveryStatus.DELIVERED);
        }

        // Store what was recognized for this DN (used by cancellation reversal — Fix 4)
        dn.setRecognizedRevenue(totalRecognizedRevenue);
        dn.setRecognizedCogs(totalCogs);

        // Post journals.
        // F-13: For FAST_SALE auto-generated DNs, post a single combined entry
        // (Dr Cash/AR / Cr Revenue / Cr VAT / Dr COGS / Cr Inventory) instead of the
        // normal two-step deferred→recognition sequence. This eliminates the unnecessary
        // Deferred Revenue pass-through for immediate point-of-sale transactions.
        if (totalRecognizedRevenue.compareTo(BigDecimal.ZERO) > 0
                || totalCogs.compareTo(BigDecimal.ZERO) > 0) {
            LocalDate journalDate = dn.getReceivedDate() != null ? dn.getReceivedDate()
                    : (dn.getDnDate() != null ? dn.getDnDate() : LocalDate.now());
            boolean isFastSaleDn = Boolean.TRUE.equals(dn.getAutoGenerated())
                    && invoice != null && invoice.isFastSale();
            if (isFastSaleDn) {
                postingEngineService.createJournalFromFastSaleDelivered(
                        invoice, totalCogs, dn.getBranchEntity());
            } else {
                postingEngineService.createJournalFromDeliveryNoteDelivered(
                        "DN-" + dn.getDnNumber(),
                        journalDate,
                        dn.getDnNumber(),
                        totalRecognizedRevenue,
                        totalCogs,
                        dn.getBranchEntity());
            }
        }

        // FIX 3 — Mark as financially posted to prevent duplicate journals on retry
        dn.setFinancialPosted(true);
    }

    /**
     * FIX 4 — Takes a cancelled DN's recognition back off the invoice lines it was put on.
     *
     * <p>The lines are found with the same allocation the delivery used (deliveries posted before
     * this one replayed first), so a repeated product is reversed on each of its own lines rather
     * than all on the first one with its item code.
     *
     * <ul>
     *   <li>Revenue: the DN's stored total — exactly what the reversal journal takes back,
     *       rounding snap included — split over its lines in proportion to each line's share of
     *       this delivery, the last line taking the remainder. Line totals therefore keep matching
     *       the GL.</li>
     *   <li>COGS: each line loses exactly the base units it received from this DN at this DN's
     *       unit cost, which is what was added. Units no invoice line received were never on a line.</li>
     * </ul>
     */
    private void resetInvoiceItemRecognition(DeliveryNote dn, SalesInvoice invoice) {
        BigDecimal storedRevenue = dn.getRecognizedRevenue() != null
                ? dn.getRecognizedRevenue() : BigDecimal.ZERO;

        InvoiceLineDeliveryAllocator.Result allocation = InvoiceLineDeliveryAllocator.allocate(
                invoice, priorPostedDeliveries(dn, invoice, true), dn, memoisedBaseQty());

        List<SalesInvoiceItem> lines = allocation.linesReached();
        BigDecimal totalWeight = lines.stream().map(allocation::revenueDelta)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        BigDecimal revenueLeft = storedRevenue;
        for (int i = 0; i < lines.size(); i++) {
            SalesInvoiceItem line = lines.get(i);
            BigDecimal share;
            if (i == lines.size() - 1) {
                share = revenueLeft;
            } else if (totalWeight.signum() > 0) {
                share = storedRevenue.multiply(allocation.revenueDelta(line))
                        .divide(totalWeight, 2, java.math.RoundingMode.HALF_UP);
            } else {
                share = BigDecimal.ZERO;
            }
            share = share.max(BigDecimal.ZERO).min(revenueLeft.max(BigDecimal.ZERO));
            revenueLeft = revenueLeft.subtract(share);
            line.setRecognizedRevenue(line.getRecognizedRevenue().subtract(share).max(BigDecimal.ZERO));
        }

        for (InvoiceLineDeliveryAllocator.Share s : allocation.shares) {
            if (s.line() == null) continue;
            BigDecimal unitCost = s.dnItem().getCost() != null ? s.dnItem().getCost() : BigDecimal.ZERO;
            BigDecimal cogs = unitCost.multiply(BigDecimal.valueOf(s.totalBase()));
            s.line().setRecognizedCogs(s.line().getRecognizedCogs().subtract(cogs).max(BigDecimal.ZERO));
        }
    }

    /**
     * Deliveries already posted against this invoice, oldest first, excluding {@code dn} itself.
     * {@code onlyEarlier} limits them to DNs created before {@code dn} — the history it was
     * posted after, used to reverse it.
     */
    private List<DeliveryNote> priorPostedDeliveries(DeliveryNote dn, SalesInvoice invoice, boolean onlyEarlier) {
        if (invoice == null || invoice.getInvoiceNumber() == null || invoice.getInvoiceNumber().isBlank()) {
            return List.of();
        }
        List<DeliveryNote> found = repo.findByLinkedInvoiceNumber(invoice.getInvoiceNumber());
        if (found == null || found.isEmpty()) return List.of();
        return found.stream()
                .filter(other -> other != dn && other.getId() != null && !other.getId().equals(dn.getId()))
                .filter(DeliveryNote::isFinancialPosted)
                .filter(other -> !onlyEarlier || dn.getId() == null || other.getId() < dn.getId())
                .sorted(java.util.Comparator.comparing(DeliveryNote::getId))
                .toList();
    }

    /** {@link #resolveBaseQty} memoised for one allocation, so replaying deliveries and matching
     *  repeated lines does not re-read the same product's packings for every line. */
    private InvoiceLineDeliveryAllocator.BaseQty memoisedBaseQty() {
        Map<String, Integer> memo = new HashMap<>();
        return (productId, unit, qty) -> memo.computeIfAbsent(productId + "|" + unit + "|" + qty,
                k -> resolveBaseQty(productId, unit, qty));
    }

    /** Base units a DN line issues from stock — paid + free, exactly as stock deduction posts them. */
    private int deliveredBaseQty(DeliveryNoteItem item) {
        int[] base = InvoiceLineDeliveryAllocator.deliveredBase(item, this::resolveBaseQty);
        return base[0] + base[1];
    }

    private void hydrateDeliveryItemDisplayData(DeliveryNote dn) {
        if (dn == null || dn.getItems() == null) {
            return;
        }

        Map<String, SalesInvoiceItem> linkedInvoiceItemsByCode = new HashMap<>();
        SalesInvoice linkedInvoice = dn.getLinkedSalesInvoice();
        if (linkedInvoice != null) {
            Hibernate.initialize(linkedInvoice.getItems());
            linkedInvoice.getItems().stream()
                    .filter(i -> i.getItemCode() != null && !i.getItemCode().isBlank())
                    .forEach(i -> linkedInvoiceItemsByCode.putIfAbsent(i.getItemCode(), i));
        }

        dn.getItems().forEach(item -> {
            backfillDeliveryItemPricingFromInvoice(item, linkedInvoiceItemsByCode.get(item.getItemCode()));
            hydrateDeliveryItemDisplayData(item);
        });

        List<String> codesNeedingImage = dn.getItems().stream()
                .filter(i -> (i.getImage() == null || i.getImage().isBlank()) && i.getItemCode() != null && !i.getItemCode().isBlank())
                .map(DeliveryNoteItem::getItemCode)
                .distinct()
                .toList();

        if (!codesNeedingImage.isEmpty()) {
            Map<String, String> imageMap = new HashMap<>();
            productMediaRepository.findPrimaryByProductCodesIn(codesNeedingImage)
                    .forEach(m -> imageMap.put(m.getProduct().getCode(), m.getImageUrl()));
            dn.getItems().forEach(i -> {
                if ((i.getImage() == null || i.getImage().isBlank()) && i.getItemCode() != null) {
                    String url = imageMap.get(i.getItemCode());
                    if (url != null) i.setImage(url);
                }
            });
        }
    }

    private void hydrateDeliveryItemDisplayData(DeliveryNoteItem item) {
        if (item == null) {
            return;
        }

        Product product = item.getProduct();
        if (product == null && item.getItemCode() != null && !item.getItemCode().isBlank()) {
            product = productRepo.findByCodeAndIsActiveTrue(item.getItemCode()).orElse(null);
        }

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

        // Populate price from packing-level price first, then fall back to the
        // product's master price selected by the configured Sales Item Price
        // Policy (RETAIL / MAX_SALE / MIN_SALE) — see SalesSettings.
        if (item.getPrice() == null) {
            java.math.BigDecimal packingPrice = lookupPackingPrice(product.getId(), item.getUnit());
            if (packingPrice != null) {
                item.setPrice(packingPrice);
            } else if (product.getPricing() != null) {
                com.billbull.backend.sales.settings.SalesSettings settings = salesSettingsService.getSettings();
                com.billbull.backend.sales.settings.SalesItemPricePolicy policy =
                        settings != null && settings.getSalesItemPricePolicy() != null
                                ? settings.getSalesItemPricePolicy()
                                : com.billbull.backend.sales.settings.SalesItemPricePolicy.RETAIL;
                java.math.BigDecimal resolved = com.billbull.backend.sales.settings.SalesPriceResolver
                        .resolve(product.getPricing(), policy);
                if (resolved != null) {
                    item.setPrice(resolved);
                }
            }
        }

        // Populate cost from packing-level cost first, then fall back to product cost.
        if (item.getCost() == null) {
            java.math.BigDecimal packingCost = lookupPackingCost(product.getId(), item.getUnit());
            if (packingCost != null) {
                item.setCost(packingCost);
            } else if (product.getPricing() != null && product.getPricing().getCost() != null) {
                item.setCost(product.getPricing().getCost());
            }
        }
    }

    private void backfillDeliveryItemPricingFromInvoice(DeliveryNoteItem item, SalesInvoiceItem invoiceItem) {
        if (item == null || invoiceItem == null) {
            return;
        }

        if ((item.getDescription() == null || item.getDescription().isBlank())
                && invoiceItem.getDescription() != null && !invoiceItem.getDescription().isBlank()) {
            item.setDescription(invoiceItem.getDescription());
        }

        if (item.getPrice() == null && invoiceItem.getPrice() != null) {
            item.setPrice(invoiceItem.getPrice());
        }

        if (item.getDisc() == null && invoiceItem.getDiscount() != null) {
            item.setDisc(invoiceItem.getDiscount());
        }

        if (item.getTax() == null && invoiceItem.getTaxRate() != null) {
            item.setTax(invoiceItem.getTaxRate());
        }

        if (item.getCost() == null && invoiceItem.getCost() != null) {
            item.setCost(invoiceItem.getCost());
        }

        if ((item.getImage() == null || item.getImage().isBlank())
                && invoiceItem.getImage() != null && !invoiceItem.getImage().isBlank()) {
            item.setImage(invoiceItem.getImage());
        }
    }

    public DeliveryNote getEntity(Long id) {
        DeliveryNote note = repo.findById(id)
                .orElseThrow(() -> new RuntimeException("Delivery Note not found"));
        branchAccessService.assertTransactionBranchAccessible(note.getBranchId(), "Delivery Note");
        ownershipAccessService.assertCanAccessRecord(note.getCreatedByUserId(), "Delivery Note");
        return note;
    }

    public DeliveryNoteResponse saveBatchSelection(Long dnId, Long itemId, BatchSelectionRequest request) {
        DeliveryNote dn = getEntity(dnId);
        if (dn.getStatus() != DeliveryNoteStatus.DRAFT) {
            throw new IllegalStateException("Batch selection can only be changed while the delivery note is Draft");
        }
        DeliveryNoteItem item = findItem(dn, itemId);
        if (item.getSalesOrderItemId() != null || item.getSourceLineId() != null) {
            throw new IllegalStateException(
                    "This Delivery Note inherits batch selection from its source document. Change batches on the source document before delivery.");
        }
        batchSelectionService.saveDeliveryLineSelection(dn, item, request, calculateLineBaseQty(item));
        return toResponse(dn);
    }

    public DeliveryNoteResponse deleteBatchSelection(Long dnId, Long itemId) {
        DeliveryNote dn = getEntity(dnId);
        if (dn.getStatus() != DeliveryNoteStatus.DRAFT) {
            throw new IllegalStateException("Batch selection can only be cleared while the delivery note is Draft");
        }
        findItem(dn, itemId);
        batchSelectionService.releaseDeliveryLine(dnId, itemId);
        return toResponse(dn);
    }

    private DeliveryNoteItem findItem(DeliveryNote dn, Long itemId) {
        return dn.getItems().stream()
                .filter(item -> item.getId() != null && item.getId().equals(itemId))
                .findFirst()
                .orElseThrow(() -> new RuntimeException("Delivery Note item not found: " + itemId));
    }

    private void mapToEntity(DeliveryNoteRequest req, DeliveryNote dn) {

        Warehouse warehouse = warehouseRepo.findById(req.warehouseId)
                .orElseThrow(() -> new RuntimeException("Warehouse not found"));

        SalesInvoice sourceInvoice = resolveSourceInvoice(req);
        Branch resolvedBranch = resolveBranchForRequest(dn, sourceInvoice);
        if (resolvedBranch != null) {
            branchAccessService.assertWarehouseMatchesBranch(warehouse, resolvedBranch.getId(), "Delivery Note");
        }

        dn.setDnNumber(req.dnNumber);
        dn.setDnDate(req.dnDate);
        dn.setCustomerCode(req.customerCode);
        dn.setCustomerName(req.customerName);
        dn.setSalesOrderNo(req.salesOrderNo);
        dn.setProformaNo(req.proformaNo);
        applyBranchSnapshot(dn, resolvedBranch);
        dn.setWarehouse(warehouse);
        dn.setDriverName(req.driverName);
        dn.setVehicleNo(req.vehicleNo);
        dn.setTrackingNo(req.trackingNo);
        dn.setShippingAddress(req.shippingAddress);
        if (req.termsConditions != null) {
            dn.setTermsConditions(req.termsConditions);
        }

        dn.setAutoGenerated(req.autoGenerated != null ? req.autoGenerated : false);

        // Resolve linked Sales Invoice when the DN is created against a Sales Invoice.
        if (sourceInvoice != null && req.linkedSalesInvoiceNumber != null && !req.linkedSalesInvoiceNumber.isBlank()) {
            dn.setLinkedSalesInvoice(sourceInvoice);
            // Mark source document so stock/status logic can identify SI-sourced DNs.
            dn.setSourceDocumentType("SALES_INVOICE");
            dn.setSourceDocumentId(sourceInvoice.getId());
        } else if (sourceInvoice != null && "SALES_INVOICE".equals(req.sourceDocumentType) && req.sourceDocumentId != null) {
            dn.setLinkedSalesInvoice(sourceInvoice);
            dn.setSourceDocumentType("SALES_INVOICE");
            dn.setSourceDocumentId(sourceInvoice.getId());
        } else {
            // Preserve any explicitly supplied source document fields (auto-gen paths).
            dn.setSourceDocumentType(req.sourceDocumentType);
            dn.setSourceDocumentId(req.sourceDocumentId);
        }

        int qty = 0;
        int boxes = 0;

        for (DeliveryNoteItemRequest i : req.items) {

            // QA: a Delivery Note dispatches stock out — a negative "To Deliver"
            // (or FOC) quantity would post a stock movement *into* the warehouse
            // and corrupt the ledger. Reject it before anything is persisted.
            if (i.currentQty != null && i.currentQty < 0) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                        "Delivery quantity cannot be negative for item: "
                                + (i.itemCode != null ? i.itemCode : "-"));
            }
            if (i.foc != null && i.foc < 0) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                        "FOC quantity cannot be negative for item: "
                                + (i.itemCode != null ? i.itemCode : "-"));
            }

            Product product = productRepo.findByCodeAndIsActiveTrue(i.itemCode)
                    .orElseThrow(() -> new RuntimeException("Product not found: " + i.itemCode));

            // QA-001: service products have no physical inventory — never include
            // them on a Delivery Note (and therefore never on its Picking List).
            // This applies to *every* DN creation path (manual SO→DN, manual
            // SI→DN, auto-DN). Trying to dispatch a service line would attempt a
            // stock movement against a product with no inventory ledger and fail.
            if (product.isService()) {
                continue;
            }

            DeliveryNoteItem item = new DeliveryNoteItem();
            item.setDeliveryNote(dn);
            item.setProduct(product);
            item.setItemCode(i.itemCode);
            item.setBarcode(i.barcode);
            item.setDescription(i.description);
            item.setUnit(i.unit);
            item.setOrderedQty(i.orderedQty);
            item.setPrevDeliveredQty(i.prevDeliveredQty);
            item.setFoc(i.foc);
            item.setFocUnit(i.focUnit);
            item.setRemarks(i.remarks);
            item.setCurrentQty(i.currentQty);
            item.setBoxes(i.boxes);
            item.setImage(i.image);
            item.setBinId(resolveDraftBinId(warehouse.getId(), product, i));
            item.setSalesOrderItemId(i.salesOrderItemId);
            item.setSourceLineId(i.sourceLineId);
            item.setPrice(i.price);
            item.setDisc(i.disc);
            item.setTax(i.tax);
            item.setCost(i.cost);
            hydrateDeliveryItemDisplayData(item);

            dn.getItems().add(item);

            qty += i.currentQty != null ? i.currentQty : 0;
            boxes += i.boxes != null ? i.boxes : 0;
        }

        dn.setTotalLines(dn.getItems().size());
        dn.setTotalQty(qty);
        dn.setTotalBoxes(boxes);
    }

    private Long resolveDraftBinId(Long warehouseId, Product product, DeliveryNoteItemRequest itemRequest) {
        if (itemRequest.binId != null) {
            validateBinForWarehouse(itemRequest.binId, warehouseId);
            return itemRequest.binId;
        }

        return findPreferredBinId(
                warehouseId,
                product.getId(),
                calculateRequestedQty(itemRequest.currentQty, itemRequest.foc));
    }

    private void ensureDispatchBinAssignment(DeliveryNote dn, DeliveryNoteItem item) {
        Long warehouseId = dn.getWarehouse().getId();
        Long productId = item.getProduct().getId();
        int requestedQty = calculateRequestedQty(item.getCurrentQty(), item.getFoc());

        if (requestedQty <= 0) {
            return;
        }

        if (item.getBinId() != null) {
            validateBinForWarehouse(item.getBinId(), warehouseId);

            BigDecimal selectedBinStock = stockMovementRepo.getStockByBin(warehouseId, productId, item.getBinId());
            if (selectedBinStock.compareTo(BigDecimal.valueOf(requestedQty)) < 0) {
                throw new IllegalStateException(
                        "Selected bin does not have enough stock for " + item.getItemCode()
                                + ". Available in bin: " + selectedBinStock
                                + " | Requested: " + requestedQty);
            }
            return;
        }

        Long autoAssignedBinId = findPreferredBinId(warehouseId, productId, requestedQty);
        if (autoAssignedBinId != null) {
            item.setBinId(autoAssignedBinId);
        }
    }

    private Long findPreferredBinId(Long warehouseId, Long productId, int requestedQty) {
        if (requestedQty <= 0) {
            return null;
        }

        return stockMovementRepo.findActiveBinsByWarehouseAndProduct(warehouseId, productId).stream()
                .filter(row -> ((Number) row[1]).doubleValue() >= requestedQty)
                .map(row -> (Long) row[0])
                .findFirst()
                .orElse(null);
    }

    private void validateBinForWarehouse(Long binId, Long warehouseId) {
        Bin bin = binRepo.findByIdEager(binId)
                .orElseThrow(() -> new RuntimeException("Bin not found: " + binId));

        Long binWarehouseId = bin.getLocator() != null
                && bin.getLocator().getZone() != null
                && bin.getLocator().getZone().getWarehouse() != null
                        ? bin.getLocator().getZone().getWarehouse().getId()
                        : null;

        if (binWarehouseId == null || !binWarehouseId.equals(warehouseId)) {
            throw new IllegalStateException("Selected bin does not belong to the chosen warehouse");
        }
    }

    private int calculateRequestedQty(Integer currentQty, Integer foc) {
        return (currentQty != null ? currentQty : 0) + (foc != null ? foc : 0);
    }

    private boolean isBatchControlled(DeliveryNoteItem item) {
        return item != null && item.getProduct() != null && item.getProduct().isBatch();
    }

    private int calculateLineBaseQty(DeliveryNoteItem item) {
        if (item == null || item.getProduct() == null) {
            return 0;
        }
        int qty = item.getCurrentQty() != null ? item.getCurrentQty() : 0;
        int foc = item.getFoc() != null ? item.getFoc() : 0;
        int baseQty = resolveBaseQty(item.getProduct().getId(), item.getUnit(), qty);
        String effectiveFocUnit = (item.getFocUnit() != null && !item.getFocUnit().isBlank())
                ? item.getFocUnit()
                : item.getUnit();
        int baseFoc = resolveBaseQty(item.getProduct().getId(), effectiveFocUnit, foc);
        return baseQty + baseFoc;
    }

    private void ensureBatchSelectionExact(DeliveryNote dn, DeliveryNoteItem item, int requiredQty) {
        int selectedQty = batchSelectionService.getReservedForDeliverySource(dn, item).stream()
                .mapToInt(allocation -> allocation.getQuantity() != null ? allocation.getQuantity() : 0)
                .sum();
        if (selectedQty != requiredQty) {
            throw new IllegalStateException(
                    "Batch selection must exactly match delivery quantity for " + item.getItemCode()
                            + ". Selected: " + selectedQty + " | Required: " + requiredQty);
        }
    }

    private String resolveBinCode(Long binId) {
        if (binId == null) {
            return null;
        }
        return binRepo.findById(binId)
                .map(Bin::getCode)
                .orElse(null);
    }

    private SalesInvoice resolveSourceInvoice(DeliveryNoteRequest req) {
        if (req.linkedSalesInvoiceNumber != null && !req.linkedSalesInvoiceNumber.isBlank()) {
            SalesInvoice invoice = salesInvoiceRepo.findByInvoiceNumber(req.linkedSalesInvoiceNumber)
                    .orElseThrow(() -> new RuntimeException(
                            "Sales Invoice not found: " + req.linkedSalesInvoiceNumber));
            branchAccessService.assertTransactionBranchAccessible(invoice.getBranchId(), "Sales Invoice");
            return invoice;
        }

        if ("SALES_INVOICE".equals(req.sourceDocumentType) && req.sourceDocumentId != null) {
            SalesInvoice invoice = salesInvoiceRepo.findById(req.sourceDocumentId)
                    .orElseThrow(() -> new RuntimeException("Sales Invoice not found: " + req.sourceDocumentId));
            branchAccessService.assertTransactionBranchAccessible(invoice.getBranchId(), "Sales Invoice");
            return invoice;
        }

        return null;
    }

    private Branch resolveBranchForRequest(DeliveryNote dn, SalesInvoice sourceInvoice) {
        if (sourceInvoice != null) {
            if (sourceInvoice.getBranchId() == null) {
                return null;
            }
            Branch branch = branchAccessService.getRequiredCurrentUserBranch();
            if (!branch.getId().equals(sourceInvoice.getBranchId())) {
                throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Sales Invoice belongs to another branch.");
            }
            return branch;
        }

        // UPDATE — branch is locked to the existing value (PDF §3.4 transaction
        // branch immutability). Return a stub so warehouse validation has an ID
        // to match against; applyBranchSnapshot ignores it for the update path.
        if (dn.getId() != null) {
            if (dn.getBranchId() == null) {
                return null;
            }
            Branch stub = new Branch();
            stub.setId(dn.getBranchId());
            return stub;
        }

        return branchAccessService.getRequiredCurrentUserBranch();
    }

    private void applyBranchSnapshot(DeliveryNote dn, Branch branch) {
        // UPDATE — if the DN already has a persisted branch, preserve it
        // (immutability). The existing snapshot on the loaded entity stays intact.
        if (dn.getId() != null && dn.getBranchId() != null) {
            return;
        }

        // CREATE (or legacy update with no branch).
        if (branch == null) {
            dn.setBranchId(null);
            dn.setBranchName(null);
            dn.setBranchCode(null);
            return;
        }

        dn.setBranchId(branch.getId());
        dn.setBranchName(branch.getName());
        dn.setBranchCode(branch.getCode());
    }

    /**
     * FIX 1 — Links Before-Sale DNs to an invoice and triggers revenue recognition
     * for any DN that is already in DELIVERED status.
     *
     * Before-Sale flow:
     *   1. DN created + delivered (stock deducted) before invoice exists
     *      → at delivery time dn.linkedSalesInvoice is null → no revenue recognition
     *   2. Invoice raised → save() calls this method
     *      → links DN to invoice → DN is DELIVERED + not financially posted
     *      → revenue + COGS recognized here via recognizeRevenueForDeliveredDn()
     */
    @Transactional
    public void linkDeliveryNotesToInvoice(List<String> dnNumbers,
            com.billbull.backend.sales.invoice.SalesInvoice invoice) {
        List<DeliveryNote> notes = repo.findByDnNumberIn(dnNumbers);
        for (DeliveryNote note : notes) {
            note.setLinkedSalesInvoice(invoice);
            repo.save(note);

            // Before-Sale flow: DN already delivered before invoice was raised.
            // Trigger revenue + COGS recognition now that the link is established.
            if (note.getStatus() == DeliveryNoteStatus.DELIVERED && !note.isFinancialPosted()) {
                Hibernate.initialize(note.getItems());
                Hibernate.initialize(invoice.getItems());
                recognizeRevenueForDeliveredDn(note, invoice);
                repo.save(note); // persist financialPosted=true and recognized amounts
                // Its cost is now the one the COGS journal booked — record the consumption at it.
                persistConsumptions(note);
            }
        }
    }

    /**
     * Links a single auto-generated Delivery Note to its parent Sales Invoice.
     * Called from SalesInvoiceService within the same transaction to ensure
     * the FK is persisted immediately.
     */
    @Transactional
    public void linkSingleDeliveryNoteToInvoice(Long dnId,
            com.billbull.backend.sales.invoice.SalesInvoice invoice) {
        DeliveryNote dn = getEntity(dnId);
        dn.setLinkedSalesInvoice(invoice);
        repo.save(dn);
    }

    public boolean existsByDnNumber(String dnNumber) {
        return repo.existsByDnNumber(dnNumber);
    }

    private java.math.BigDecimal lookupPackingPrice(Long productId, String unitName) {
        if (unitName == null || unitName.isBlank()) return null;
        return packingRepo.findByProductId(productId).stream()
                .filter(p -> p.getUnit() != null && unitName.equalsIgnoreCase(p.getUnit().getName()))
                .findFirst()
                .map(com.billbull.backend.inventory.product.ProductPacking::getPrice)
                .orElse(null);
    }

    private java.math.BigDecimal lookupPackingCost(Long productId, String unitName) {
        if (unitName == null || unitName.isBlank()) return null;
        return packingRepo.findByProductId(productId).stream()
                .filter(p -> p.getUnit() != null && unitName.equalsIgnoreCase(p.getUnit().getName()))
                .findFirst()
                .map(com.billbull.backend.inventory.product.ProductPacking::getCost)
                .orElse(null);
    }

    /**
     * Converts a document-level qty (in the item's unit) to base stock units
     * using the matching ProductPacking conversion factor.
     * Falls back to the raw qty when no packing is found (i.e. the unit IS the base unit).
     */
    private int resolveBaseQty(Long productId, String unitName, int qty) {
        if (qty <= 0 || unitName == null || unitName.isBlank()) return qty;
        return packingRepo.findByProductId(productId).stream()
                .filter(p -> p.getUnit() != null && unitName.equalsIgnoreCase(p.getUnit().getName()))
                .findFirst()
                .map(p -> p.getConversion() != null
                        ? BigDecimal.valueOf(qty).multiply(p.getConversion())
                                .setScale(0, java.math.RoundingMode.HALF_UP).intValue()
                        : qty)
                .orElse(qty);
    }

    @Transactional(readOnly = true)
    public boolean hasActiveDeliveryNoteForSource(String type, Long id) {
        List<DeliveryNote> notes = repo.findBySourceDocumentTypeAndSourceDocumentId(type, id);
        for (DeliveryNote note : notes) {
            if (note.getStatus() != DeliveryNoteStatus.CANCELLED) {
                return true;
            }
        }
        return false;
    }

    @Transactional
    public void cancelBySourceDocument(String type, Long id) {
        List<DeliveryNote> notes = repo.findBySourceDocumentTypeAndSourceDocumentId(type, id);
        for (DeliveryNote note : notes) {
            if (note.getStatus() == DeliveryNoteStatus.CANCELLED) continue; // already unwound
            cancel(note.getId(), "Source " + type + " #" + id + " was cancelled");
        }
    }

    /* ================= WORKFLOW STAMPS (V172) ================= */

    static void stampDelivered(DeliveryNote dn, String remarks) {
        dn.setDeliveredBy(currentUsername());
        dn.setDeliveredAt(java.time.LocalDateTime.now());
        dn.setDeliveryRemarks(trimToNull(remarks));
    }

    static void stampCancelled(DeliveryNote dn, String reason) {
        dn.setCancelledBy(currentUsername());
        dn.setCancelledAt(java.time.LocalDateTime.now());
        dn.setCancellationReason(trimToNull(reason));
    }

    private static String trimToNull(String s) {
        return s == null || s.isBlank() ? null : s.trim();
    }

    private static String currentUsername() {
        var auth = org.springframework.security.core.context.SecurityContextHolder.getContext().getAuthentication();
        return auth != null ? auth.getName() : "System";
    }

    /**
     * FIX 5 — Returns DELIVERED DNs that are linked to an invoice but have no GL journal.
     * Used by the reconciliation endpoint to detect accounting gaps.
     * Filters: financialPosted=false AND no journal exists for "DN-{dnNumber}".
     * (Belt-and-suspenders: financialPosted covers new records; journal check covers
     * pre-migration DNs where the flag did not exist.)
     */
    @Transactional(readOnly = true)
    public List<java.util.Map<String, Object>> findDeliveredWithoutAccounting() {
        return repo.findByStatusAndFinancialPostedFalse(DeliveryNoteStatus.DELIVERED)
                .stream()
                .filter(dn -> dn.getLinkedSalesInvoice() != null)
                .filter(dn -> !postingEngineService.hasJournalForReference("DN-" + dn.getDnNumber()))
                .map(dn -> {
                    java.util.Map<String, Object> m = new java.util.LinkedHashMap<>();
                    m.put("dnNumber", dn.getDnNumber());
                    m.put("customerName", dn.getCustomerName() != null ? dn.getCustomerName() : "");
                    m.put("dnDate", dn.getDnDate() != null ? dn.getDnDate().toString() : "");
                    m.put("linkedInvoice", dn.getLinkedSalesInvoice().getInvoiceNumber() != null
                            ? dn.getLinkedSalesInvoice().getInvoiceNumber() : "");
                    m.put("issue", "Delivery note DELIVERED but no GL journal found");
                    return m;
                })
                .toList();
    }
}
