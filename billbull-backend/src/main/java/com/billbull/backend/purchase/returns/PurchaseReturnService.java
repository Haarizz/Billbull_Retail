package com.billbull.backend.purchase.returns;

import com.billbull.backend.financials.generalledger.JournalEntry;
import com.billbull.backend.financials.generalledger.postingengine.PostingEngineService;
import com.billbull.backend.inventory.batch.BatchMaster;
import com.billbull.backend.inventory.batch.BatchMasterRepository;
import com.billbull.backend.inventory.batch.BatchStatus;
import com.billbull.backend.inventory.serial.SerialMaster;
import com.billbull.backend.inventory.serial.SerialMasterRepository;
import com.billbull.backend.inventory.serial.SerialStatus;
import com.billbull.backend.inventory.warehouse.Bin;
import com.billbull.backend.inventory.warehouse.BinRepository;
import com.billbull.backend.purchase.grn.GrnEntity;
import com.billbull.backend.purchase.invoice.PurchaseInvoice;
import com.billbull.backend.purchase.returns.GrvSourceLoader.GrvSource;
import com.billbull.backend.purchase.returns.GrvSourceLoader.GrvSourceLine;
import com.billbull.backend.purchase.settings.PurchaseDocumentNumberingService;
import com.billbull.backend.purchase.settings.PurchaseDocumentType;
import com.billbull.backend.purchase.stockmovement.StockMovement;
import com.billbull.backend.purchase.stockmovement.StockMovementRepository;
import com.billbull.backend.purchase.stockmovement.StockMovementService;
import com.billbull.backend.purchase.stockmovement.StockSourceType;
import com.billbull.backend.purchase.vendor.VendorRepository;
import com.billbull.backend.settings.branch.BranchAccessService;
import com.billbull.backend.settings.branch.BranchRepository;
import lombok.extern.slf4j.Slf4j;
import org.springframework.cache.annotation.CacheEvict;
import org.springframework.data.domain.PageRequest;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.*;
import java.util.stream.Collectors;

/**
 * Goods Return Voucher (GRV) — goods sent back to a vendor against a posted GRN or a posted
 * stock-receiving purchase invoice.
 *
 * <ul>
 *   <li><b>Draft</b>: lines reference source lines; quantity per line is capped at
 *       received − already returned (posted) − reserved by other drafts.</li>
 *   <li><b>Post</b>: picks the exact stock identities to take out (the source's own serials and
 *       batches, its receiving bin first), writes outbound {@code PURCHASE_RETURN} movements,
 *       marks serials RETURNED_TO_VENDOR and drained unit batches CONSUMED, then posts one
 *       journal — a debit note to AP when the goods were invoiced, a GRN Clearing release when
 *       the GRN was not.</li>
 *   <li><b>Reverse</b>: puts back exactly the identities that were taken and posts the
 *       mirror-image journal.</li>
 * </ul>
 */
@Service
@Slf4j
public class PurchaseReturnService {

    static final List<PurchaseReturnStatus> POSTED_STATUSES =
            List.of(PurchaseReturnStatus.POSTED, PurchaseReturnStatus.APPROVED);
    static final List<PurchaseReturnStatus> DRAFT_STATUSES = List.of(PurchaseReturnStatus.DRAFT);

    private static final int SEARCH_LIMIT = 25;

    private final PurchaseReturnRepository repository;
    private final GrvSourceLoader sourceLoader;
    private final StockMovementService stockMovementService;
    private final StockMovementRepository stockMovementRepository;
    private final SerialMasterRepository serialMasterRepository;
    private final BatchMasterRepository batchMasterRepository;
    private final BinRepository binRepository;
    private final BranchRepository branchRepository;
    private final BranchAccessService branchAccessService;
    private final PostingEngineService postingEngineService;
    private final PurchaseDocumentNumberingService numberingService;
    private final VendorRepository vendorRepository;

    public PurchaseReturnService(PurchaseReturnRepository repository,
                                 GrvSourceLoader sourceLoader,
                                 StockMovementService stockMovementService,
                                 StockMovementRepository stockMovementRepository,
                                 SerialMasterRepository serialMasterRepository,
                                 BatchMasterRepository batchMasterRepository,
                                 BinRepository binRepository,
                                 BranchRepository branchRepository,
                                 BranchAccessService branchAccessService,
                                 PostingEngineService postingEngineService,
                                 PurchaseDocumentNumberingService numberingService,
                                 VendorRepository vendorRepository) {
        this.repository = repository;
        this.sourceLoader = sourceLoader;
        this.stockMovementService = stockMovementService;
        this.stockMovementRepository = stockMovementRepository;
        this.serialMasterRepository = serialMasterRepository;
        this.batchMasterRepository = batchMasterRepository;
        this.binRepository = binRepository;
        this.branchRepository = branchRepository;
        this.branchAccessService = branchAccessService;
        this.postingEngineService = postingEngineService;
        this.numberingService = numberingService;
        this.vendorRepository = vendorRepository;
    }

    // =====================================================================
    // READ
    // =====================================================================

    @Transactional(readOnly = true)
    public List<GrvListResponse> list(String status) {
        List<PurchaseReturn> all = branchAccessService.filterBranchScoped(
                repository.findAllWithItems(), r -> r.getBranch() != null ? r.getBranch().getId() : null);
        PurchaseReturnStatus filter = parseStatus(status);
        return all.stream()
                .filter(r -> filter == null || r.getStatus() == filter
                        || (filter == PurchaseReturnStatus.POSTED && r.getStatus() == PurchaseReturnStatus.APPROVED))
                .map(this::toListRow)
                .toList();
    }

    @Transactional(readOnly = true)
    public GrvDetailResponse get(Long id) {
        return toDetail(getScoped(id));
    }

    public List<Map<String, String>> reasons() {
        return Arrays.stream(GrvReasonCode.values())
                .map(r -> Map.of("code", r.name(), "label", r.getLabel()))
                .toList();
    }

    @Transactional
    public String previewNumber() {
        return numberingService.preview(PurchaseDocumentType.GRV);
    }

    /** Posted GRNs and stock-receiving purchase invoices matching {@code query}, newest first. */
    @Transactional(readOnly = true)
    public List<GrvSourceResult> searchSources(String query, Long vendorId, String type) {
        String like = query == null || query.isBlank() ? "" : "%" + query.trim().toLowerCase(Locale.ROOT) + "%";
        PageRequest page = PageRequest.of(0, SEARCH_LIMIT * 4);
        List<GrvSourceResult> out = new ArrayList<>();
        boolean wantGrn = type == null || type.isBlank() || "GRN".equalsIgnoreCase(type);
        boolean wantInv = type == null || type.isBlank() || "PURCHASE_INVOICE".equalsIgnoreCase(type);

        if (wantGrn) {
            List<GrnEntity> grns = branchAccessService.filterBranchScoped(
                    repository.searchReturnableGrns(like, vendorId, page), GrnEntity::getBranchId);
            for (GrnEntity g : grns) {
                GrvSourceResult r = new GrvSourceResult();
                r.sourceType = GrvSourceType.GRN.name();
                r.sourceId = g.getId();
                r.sourceNumber = g.getGrnNo();
                r.sourceDate = g.getGrnDate();
                r.vendorId = g.getVendorId();
                r.vendorName = g.getVendorName();
                r.vendorInvoiceNo = g.getVendorInvoiceNo();
                r.lpoNumber = g.getLpoNumber();
                r.branchId = g.getBranchId();
                r.branchName = g.getBranchName();
                r.warehouseName = g.getWarehouse() != null ? g.getWarehouse().getName() : null;
                r.value = g.getGrandTotal();
                r.lineCount = g.getItems() != null ? g.getItems().size() : 0;
                List<PurchaseInvoice> inv = repository.findPostedInvoicesForGrn(g.getId());
                r.invoiced = !inv.isEmpty();
                r.invoiceNumber = inv.isEmpty() ? null : inv.get(0).getInvoiceNumber();
                out.add(r);
            }
        }
        if (wantInv) {
            List<PurchaseInvoice> invoices = branchAccessService.filterBranchScoped(
                    repository.searchReturnableInvoices(like, vendorId, page), PurchaseInvoice::getBranchId);
            for (PurchaseInvoice i : invoices) {
                GrvSourceResult r = new GrvSourceResult();
                r.sourceType = GrvSourceType.PURCHASE_INVOICE.name();
                r.sourceId = i.getId();
                r.sourceNumber = i.getInvoiceNumber();
                r.sourceDate = i.getInvoiceDate();
                r.vendorId = i.getVendorId();
                r.vendorName = i.getVendorName();
                r.vendorInvoiceNo = i.getVendorInvoiceNo();
                r.branchId = i.getBranchId();
                r.branchName = i.getBranchName();
                r.warehouseName = i.getWarehouse() != null ? i.getWarehouse().getName() : i.getWarehouseName();
                r.value = i.getGrandTotal();
                r.lineCount = i.getItems() != null ? i.getItems().size() : 0;
                r.invoiced = true;
                r.invoiceNumber = i.getInvoiceNumber();
                out.add(r);
            }
        }
        out.sort(Comparator.comparing((GrvSourceResult r) -> r.sourceDate,
                Comparator.nullsLast(Comparator.reverseOrder())).thenComparing(r -> -r.sourceId));
        return out.size() > SEARCH_LIMIT ? out.subList(0, SEARCH_LIMIT) : out;
    }

    /**
     * The GRV editor's payload for one source: settlement preview and every received line with
     * received / returned / pending / returnable quantities and the serials and batches that can
     * still go back. {@code excludeGrvId} is the draft being edited (its own lines are not
     * "pending" against itself).
     */
    @Transactional(readOnly = true)
    public GrvEligibilityResponse eligibility(GrvSourceType type, Long sourceId, Long excludeGrvId) {
        GrvEligibilityResponse res = new GrvEligibilityResponse();
        GrvSource source;
        try {
            source = sourceLoader.load(type, sourceId);
            assertSourceBranch(source);
        } catch (IllegalStateException | IllegalArgumentException e) {
            res.eligible = false;
            res.ineligibleReason = e.getMessage();
            return res;
        }
        res.sourceType = source.type.name();
        res.sourceId = source.id;
        res.sourceNumber = source.number;
        res.sourceDate = source.date;
        res.vendorId = source.vendorId;
        res.vendorName = source.vendorName;
        res.vendorInvoiceNo = source.vendorInvoiceNo;
        res.branchId = source.branchId;
        res.branchName = source.branchName;
        res.warehouseId = source.warehouseId;
        res.warehouseName = source.warehouseName;
        res.settlementMode = source.settlementMode().name();
        res.linkedInvoiceId = source.invoiceId;
        res.linkedInvoiceNumber = source.invoiceNumber;

        if (source.type == GrvSourceType.GRN && !source.invoiced) {
            for (PurchaseInvoice open : repository.findOpenInvoicesForGrn(source.id)) {
                res.warnings.add("Purchase invoice " + open.getInvoiceNumber() + " for this GRN is still "
                        + open.getStatus().name().replace('_', ' ').toLowerCase()
                        + ". It was drafted before this return — reduce its quantities before approving it,"
                        + " or the vendor will be billed for the returned goods.");
            }
        }

        long exclude = excludeGrvId != null ? excludeGrvId : -1L;
        Map<Long, BigDecimal> posted = sumBySourceLine(source, POSTED_STATUSES, exclude);
        Map<Long, BigDecimal> pending = sumBySourceLine(source, DRAFT_STATUSES, exclude);
        Map<Long, List<Object[]>> onHandByProduct = new HashMap<>();
        Map<Long, String> binCodes = new HashMap<>();

        boolean anyReturnable = false;
        for (GrvSourceLine l : source.lines) {
            GrvEligibilityResponse.Line out = new GrvEligibilityResponse.Line();
            out.sourceLineId = l.sourceLineId;
            out.productId = l.productId;
            out.itemCode = l.itemCode;
            out.itemName = l.itemName;
            out.uom = l.uom;
            out.conversion = l.conversion;
            out.receivedQty = l.receivedQty;
            out.returnedQty = posted.getOrDefault(l.sourceLineId, BigDecimal.ZERO);
            out.pendingQty = pending.getOrDefault(l.sourceLineId, BigDecimal.ZERO);
            out.returnableQty = l.receivedQty.subtract(out.returnedQty).subtract(out.pendingQty).max(BigDecimal.ZERO);
            out.unitCost = l.netUnitCost;
            out.taxRate = l.taxRate;
            out.serialTracked = l.serialTracked;
            out.lotTracked = l.lotTracked;

            List<Object[]> identities = source.warehouseId == null ? List.of()
                    : onHandByProduct.computeIfAbsent(l.productId,
                            p -> repository.findOnHandIdentities(p, source.warehouseId));
            // Net warehouse on-hand: what posting will actually allow to leave.
            BigDecimal net = source.warehouseId == null ? BigDecimal.ZERO
                    : stockMovementRepository.getAvailableStock(source.warehouseId, l.productId);
            out.onHandBase = net != null ? net : BigDecimal.ZERO;

            if (l.serialTracked) {
                for (String sn : l.receivedSerials) {
                    serialMasterRepository.findFirstBySerialNumberIgnoreCase(sn)
                            .filter(s -> s.getStatus() == SerialStatus.AVAILABLE)
                            .ifPresent(s -> {
                                GrvEligibilityResponse.SerialOption o = new GrvEligibilityResponse.SerialOption();
                                o.serialNumber = s.getSerialNumber();
                                o.binId = s.getBinId() != null ? s.getBinId() : l.sourceBinId;
                                o.binCode = binCode(o.binId, binCodes);
                                out.availableSerials.add(o);
                            });
                }
            } else if (l.lotTracked) {
                for (Object[] row : identities) {
                    String batch = (String) row[1];
                    if (batch == null || !l.receivedBatches.contains(batch)) continue;
                    // Reserved for a pending sale/delivery: posting will not take it, so don't offer it.
                    if (isBatchReserved(l.productId, batch)) continue;
                    GrvEligibilityResponse.BatchOption o = new GrvEligibilityResponse.BatchOption();
                    o.binId = row[0] != null ? ((Number) row[0]).longValue() : null;
                    o.binCode = binCode(o.binId, binCodes);
                    o.batchNumber = batch;
                    o.expiryDate = (LocalDate) row[2];
                    o.quantity = toBig(row[3]);
                    out.availableBatches.add(o);
                }
                out.availableBatches.sort(Comparator
                        .comparing((GrvEligibilityResponse.BatchOption b) -> b.expiryDate,
                                Comparator.nullsLast(Comparator.naturalOrder()))
                        .thenComparing(b -> b.batchNumber));
            }
            if (out.returnableQty.signum() > 0) anyReturnable = true;
            res.lines.add(out);
        }
        if (!anyReturnable) {
            res.eligible = false;
            res.ineligibleReason = source.lines.isEmpty()
                    ? source.number + " put nothing into stock, so there is nothing to return."
                    : "Everything received on " + source.number + " has already been returned or is on another draft GRV.";
        }
        return res;
    }

    // =====================================================================
    // DRAFT
    // =====================================================================

    @Transactional
    public GrvDetailResponse create(GrvSaveRequest req) {
        GrvSource source = loadSourceForWrite(req);
        PurchaseReturn grv = new PurchaseReturn();
        grv.setStatus(PurchaseReturnStatus.DRAFT);
        grv.setCreatedAt(LocalDateTime.now());
        grv.setCreatedBy(currentUsername());
        grv.setGrvNumber(numberingService.resolveNumberForCreate(PurchaseDocumentType.GRV, req.grvNumber));
        grv.setDebitNoteNumber(grv.getGrvNumber());
        applyRequest(grv, req, source, -1L);
        PurchaseReturn saved = repository.save(grv);
        log.info("[GRV] Draft {} created against {} {} ({} lines)", saved.getGrvNumber(),
                source.type, source.number, saved.getItems().size());
        return toDetail(saved);
    }

    @Transactional
    public GrvDetailResponse update(Long id, GrvSaveRequest req) {
        PurchaseReturn grv = lockScoped(id);
        requireStatus(grv, PurchaseReturnStatus.DRAFT, "edited");
        GrvSource source = loadSourceForWrite(req);
        String number = numberingService.resolveNumberForUpdate(PurchaseDocumentType.GRV, grv.getGrvNumber(), req.grvNumber);
        grv.setGrvNumber(number);
        grv.setDebitNoteNumber(number);
        applyRequest(grv, req, source, grv.getId());
        grv.setUpdatedAt(LocalDateTime.now());
        return toDetail(repository.save(grv));
    }

    @Transactional
    public GrvDetailResponse cancel(Long id, String reason) {
        PurchaseReturn grv = lockScoped(id);
        requireStatus(grv, PurchaseReturnStatus.DRAFT, "cancelled");
        grv.setStatus(PurchaseReturnStatus.CANCELLED);
        grv.setStatusReason(blankToNull(reason));
        grv.setCancelledAt(LocalDateTime.now());
        grv.setCancelledBy(currentUsername());
        return toDetail(repository.save(grv));
    }

    private GrvSource loadSourceForWrite(GrvSaveRequest req) {
        if (req == null) throw new IllegalArgumentException("Request body is required.");
        GrvSource source = sourceLoader.load(req.sourceType, req.sourceId);
        assertSourceBranch(source);
        if (source.warehouseId == null) {
            throw new IllegalStateException(source.number + " has no warehouse, so there is no stock to return from.");
        }
        return source;
    }

    /** Validates the request against the source and rebuilds header, lines and totals. */
    void applyRequest(PurchaseReturn grv, GrvSaveRequest req, GrvSource source, long excludeId) {
        grv.setSourceType(source.type);
        grv.setSourceId(source.id);
        grv.setSourceNumber(source.number);
        grv.setSourceDate(source.date);
        grv.setVendorId(source.vendorId);
        grv.setVendorName(source.vendorName);
        grv.setVendorCode(source.vendorId != null
                ? vendorRepository.findById(source.vendorId).map(v -> v.getCode()).orElse(null) : null);
        grv.setWarehouseId(source.warehouseId);
        grv.setWarehouseName(source.warehouseName);
        grv.setBranch(source.branch != null ? source.branch
                : (source.branchId != null ? branchRepository.findById(source.branchId).orElse(null) : null));
        grv.setReturnDate(req.returnDate != null ? req.returnDate : LocalDate.now());
        if (source.date != null && grv.getReturnDate().isBefore(source.date)) {
            throw new IllegalArgumentException("Return date cannot be before " + source.number + " (" + source.date + ").");
        }
        GrvReasonCode headerReason = GrvReasonCode.parse(req.reasonCode);
        grv.setReasonCode(headerReason != null ? headerReason.name() : null);
        grv.setReason(blankToNull(req.reason));
        grv.setNotes(blankToNull(req.notes));
        grv.setVendorReference(blankToNull(req.vendorReference));
        grv.setVehicleNo(blankToNull(req.vehicleNo));
        grv.setDriverName(blankToNull(req.driverName));
        // Settlement preview; fixed for good when the voucher posts.
        grv.setSettlementMode(source.settlementMode());
        grv.setLinkedInvoiceId(source.invoiceId);
        grv.setLinkedInvoiceNumber(source.invoiceNumber);

        List<GrvSaveRequest.Line> lines = req.lines == null ? List.of()
                : req.lines.stream().filter(l -> l != null && l.quantity != null && l.quantity.signum() > 0).toList();
        if (lines.isEmpty()) {
            throw new IllegalArgumentException("Enter a return quantity on at least one line.");
        }

        Map<Long, BigDecimal> committed = sumBySourceLine(source, List.of(PurchaseReturnStatus.DRAFT,
                PurchaseReturnStatus.POSTED, PurchaseReturnStatus.APPROVED), excludeId);
        Map<Long, BigDecimal> requestedByLine = new HashMap<>();
        Set<String> serialsInDoc = new HashSet<>();

        grv.getItems().clear();
        BigDecimal sub = BigDecimal.ZERO, tax = BigDecimal.ZERO, invCost = BigDecimal.ZERO;
        int lineNo = 0;
        for (GrvSaveRequest.Line rl : lines) {
            GrvSourceLine sl = source.line(rl.sourceLineId);
            if (sl == null) {
                throw new IllegalArgumentException("Line " + rl.sourceLineId + " is not a received line of " + source.number + ".");
            }
            if (rl.quantity.stripTrailingZeros().scale() > 0) {
                throw new IllegalArgumentException(sl.itemCode + ": return quantity must be a whole number of " + unitLabel(sl) + ".");
            }
            BigDecimal total = requestedByLine.merge(sl.sourceLineId, rl.quantity, BigDecimal::add);
            BigDecimal returnable = sl.receivedQty.subtract(committed.getOrDefault(sl.sourceLineId, BigDecimal.ZERO))
                    .max(BigDecimal.ZERO);
            if (total.compareTo(returnable) > 0) {
                throw new IllegalArgumentException(sl.itemCode + " " + sl.itemName + ": only " + plain(returnable) + " "
                        + unitLabel(sl) + " can still be returned against " + source.number
                        + " (received " + plain(sl.receivedQty) + ", already on GRVs "
                        + plain(committed.getOrDefault(sl.sourceLineId, BigDecimal.ZERO)) + ").");
            }

            int qty = rl.quantity.intValueExact();
            int baseQty = sourceLoader.toBase(sl.productId, sl.uom, qty);
            BigDecimal unitCost = rl.unitCost != null ? rl.unitCost : sl.netUnitCost;
            if (unitCost.signum() < 0) {
                throw new IllegalArgumentException(sl.itemCode + ": return price cannot be negative.");
            }
            GrvReasonCode lineReason = GrvReasonCode.parse(rl.reasonCode);

            PurchaseReturnItem item = new PurchaseReturnItem();
            item.setLineNo(++lineNo);
            item.setSourceLineId(sl.sourceLineId);
            item.setProductId(sl.productId);
            item.setItemCode(sl.itemCode);
            item.setItemName(sl.itemName);
            item.setUom(sl.uom);
            item.setQuantity(BigDecimal.valueOf(qty));
            item.setBaseQuantity(baseQty);
            item.setUnitCost(unitCost.setScale(4, RoundingMode.HALF_UP));
            item.setTaxRate(sl.taxRate);
            BigDecimal lineTotal = unitCost.multiply(BigDecimal.valueOf(qty)).setScale(2, RoundingMode.HALF_UP);
            BigDecimal lineTax = lineTotal.multiply(sl.taxRate != null ? sl.taxRate : BigDecimal.ZERO)
                    .divide(BigDecimal.valueOf(100), 2, RoundingMode.HALF_UP);
            item.setLineTotal(lineTotal);
            item.setTaxAmount(lineTax);
            item.setCostPerBaseUnit(sl.carryingCostPerBase);
            BigDecimal lineCost = sl.carryingCostPerBase.multiply(BigDecimal.valueOf(baseQty)).setScale(2, RoundingMode.HALF_UP);
            item.setInventoryCost(lineCost);
            item.setReasonCode(lineReason != null ? lineReason.name() : grv.getReasonCode());
            item.setRemarks(blankToNull(rl.remarks));

            // Serial-tracked: the exact serials going back are part of the draft.
            if (sl.serialTracked) {
                List<String> serials = rl.serialNumbers == null ? List.of() : rl.serialNumbers.stream()
                        .filter(Objects::nonNull).map(String::trim).filter(s -> !s.isEmpty()).toList();
                if (serials.size() != baseQty) {
                    throw new IllegalArgumentException(sl.itemCode + ": select " + baseQty + " serial number"
                            + (baseQty == 1 ? "" : "s") + " to return (" + serials.size() + " selected).");
                }
                for (String sn : serials) {
                    if (!containsIgnoreCase(sl.receivedSerials, sn)) {
                        throw new IllegalArgumentException("Serial " + sn + " was not received on " + source.number
                                + " for " + sl.itemCode + ".");
                    }
                    if (!serialsInDoc.add(sn.toUpperCase(Locale.ROOT))) {
                        throw new IllegalArgumentException("Serial " + sn + " is selected twice.");
                    }
                    PurchaseReturnAllocation a = new PurchaseReturnAllocation();
                    a.setSerialNumber(sn);
                    a.setQuantity(1);
                    item.addAllocation(a);
                }
            } else if (sl.lotTracked && rl.batchNumbers != null) {
                // Lot-tracked: optional preferred batches, taken first when posting.
                for (String b : rl.batchNumbers) {
                    if (b == null || b.isBlank()) continue;
                    if (!sl.receivedBatches.contains(b.trim())) {
                        throw new IllegalArgumentException("Batch " + b + " was not received on " + source.number
                                + " for " + sl.itemCode + ".");
                    }
                    PurchaseReturnAllocation a = new PurchaseReturnAllocation();
                    a.setBatchNumber(b.trim());
                    a.setQuantity(0); // a preference, not yet an allocation
                    item.addAllocation(a);
                }
            }
            grv.addItem(item);
            sub = sub.add(lineTotal);
            tax = tax.add(lineTax);
            invCost = invCost.add(lineCost);
        }
        grv.setSubTotal(sub);
        grv.setTaxTotal(tax);
        grv.setGrandTotal(sub.add(tax));
        grv.setInventoryCost(invCost);
    }

    // =====================================================================
    // POST
    // =====================================================================

    @Transactional
    @CacheEvict(value = "productList", allEntries = true)
    public GrvDetailResponse post(Long id) {
        PurchaseReturn grv = lockScoped(id);
        requireStatus(grv, PurchaseReturnStatus.DRAFT, "posted");
        if (grv.getItems().isEmpty()) {
            throw new IllegalStateException("GRV " + grv.getGrvNumber() + " has no lines.");
        }
        GrvSource source = sourceLoader.load(grv.getSourceType(), grv.getSourceId());
        assertSourceBranch(source);
        Long warehouseId = source.warehouseId;

        // Re-check the caps against vouchers that posted since this draft was saved.
        Map<Long, BigDecimal> posted = sumBySourceLine(source, POSTED_STATUSES, grv.getId());
        Map<Long, BigDecimal> mine = new HashMap<>();
        for (PurchaseReturnItem item : grv.getItems()) {
            mine.merge(item.getSourceLineId(), item.getQuantity(), BigDecimal::add);
        }
        for (Map.Entry<Long, BigDecimal> e : mine.entrySet()) {
            GrvSourceLine sl = source.line(e.getKey());
            if (sl == null) {
                throw new IllegalStateException("A line of " + grv.getGrvNumber() + " no longer matches " + source.number + ".");
            }
            BigDecimal left = sl.receivedQty.subtract(posted.getOrDefault(e.getKey(), BigDecimal.ZERO));
            if (e.getValue().compareTo(left) > 0) {
                throw new IllegalStateException(sl.itemCode + ": only " + plain(left.max(BigDecimal.ZERO)) + " "
                        + unitLabel(sl) + " can still be returned against " + source.number + ".");
            }
        }

        // 1. Decide exactly which stock goes back.
        StockPool pool = new StockPool(warehouseId);
        Map<Long, Bin> binCache = new HashMap<>();
        List<SerialMaster> serialsToUpdate = new ArrayList<>();
        for (PurchaseReturnItem item : grv.getItems()) {
            GrvSourceLine sl = source.line(item.getSourceLineId());
            List<PurchaseReturnAllocation> allocations = sl.serialTracked
                    ? allocateSerials(grv, item, sl, pool, serialsToUpdate)
                    : allocateStock(item, sl, pool);
            item.getAllocations().clear();
            for (PurchaseReturnAllocation a : allocations) {
                a.setWarehouseId(warehouseId);
                Bin bin = a.getBinId() != null ? binCache.computeIfAbsent(a.getBinId(),
                        b -> binRepository.findById(b).orElse(null)) : null;
                if (bin != null) {
                    a.setLocatorId(bin.getLocator() != null ? bin.getLocator().getId() : null);
                    a.setZoneId(bin.getLocator() != null && bin.getLocator().getZone() != null
                            ? bin.getLocator().getZone().getId() : null);
                }
                item.addAllocation(a);
            }
        }

        // 2. Take it out of stock. One movement per identity: the ledger's duplicate guard keys on
        //    (document, product, bin, batch, expiry), so lines sharing an identity are combined.
        for (Map.Entry<IdentityKey, Integer> e : aggregate(grv).entrySet()) {
            IdentityKey k = e.getKey();
            stockMovementService.postOutboundStock(StockSourceType.PURCHASE_RETURN, grv.getId(), k.productId,
                    warehouseId, k.binId, k.zoneId, k.locatorId, k.batchNumber, k.expiryDate, e.getValue(),
                    grv.getGrvNumber());
        }

        // 3. Serials leave the business; unit batches that are now empty are consumed.
        for (SerialMaster s : serialsToUpdate) {
            s.setStatus(SerialStatus.RETURNED_TO_VENDOR);
            s.setNotes(appendNote(s.getNotes(), "Returned to vendor on " + grv.getGrvNumber()));
        }
        if (!serialsToUpdate.isEmpty()) serialMasterRepository.saveAll(serialsToUpdate);
        markDrainedBatches(grv, warehouseId);

        // 4. Settle with the vendor and post the journal.
        grv.setSettlementMode(source.settlementMode());
        grv.setLinkedInvoiceId(source.invoiceId);
        grv.setLinkedInvoiceNumber(source.invoiceNumber);
        grv.setInventoryCost(grv.getItems().stream().map(i -> nvl(i.getInventoryCost()))
                .reduce(BigDecimal.ZERO, BigDecimal::add));
        grv.setDebitNoteNumber(grv.getGrvNumber());
        grv.setStatus(PurchaseReturnStatus.POSTED);
        grv.setPostedAt(LocalDateTime.now());
        grv.setPostedBy(currentUsername());
        PurchaseReturn saved = repository.save(grv);

        JournalEntry journal = postingEngineService.createJournalFromGoodsReturn(saved);
        saved.setJournalReference(journal != null ? journal.getEntryNumber() : null);
        saved = repository.save(saved);

        log.info("[GRV] Posted {} against {} {} — {} {} (inventory cost {}), journal {}",
                saved.getGrvNumber(), source.type, source.number, saved.getSettlementMode(),
                saved.getGrandTotal(), saved.getInventoryCost(), saved.getJournalReference());
        return toDetail(saved);
    }

    private List<PurchaseReturnAllocation> allocateSerials(PurchaseReturn grv, PurchaseReturnItem item, GrvSourceLine sl,
                                                           StockPool pool, List<SerialMaster> serialsToUpdate) {
        List<String> serials = item.getAllocations().stream()
                .map(PurchaseReturnAllocation::getSerialNumber).filter(Objects::nonNull).toList();
        int baseQty = nvlInt(item.getBaseQuantity());
        if (serials.size() != baseQty) {
            throw new IllegalStateException(item.getItemCode() + ": " + baseQty + " serial numbers are needed, "
                    + serials.size() + " are selected.");
        }
        List<PurchaseReturnAllocation> out = new ArrayList<>();
        for (String sn : serials) {
            SerialMaster serial = serialMasterRepository.findBySerialNumberForUpdate(sn)
                    .or(() -> serialMasterRepository.findFirstBySerialNumberIgnoreCase(sn))
                    .orElseThrow(() -> new IllegalStateException("Serial " + sn + " is not in the serial register."));
            if (serial.getStatus() != SerialStatus.AVAILABLE) {
                throw new IllegalStateException("Serial " + sn + " of " + item.getItemCode() + " is "
                        + serial.getStatus().name().replace('_', ' ').toLowerCase() + ", not in stock.");
            }
            Long binId = serial.getBinId() != null ? serial.getBinId() : sl.sourceBinId;
            // Serial-tracked stock moves at bin level (sales deduct it the same way).
            if (pool.net(item.getProductId()) < 1 || !pool.take(item.getProductId(), binId, null, null, 1)) {
                throw new IllegalStateException("Serial " + sn + " of " + item.getItemCode()
                        + " is not on hand in its bin. Check the bin stock before returning it.");
            }
            PurchaseReturnAllocation a = new PurchaseReturnAllocation();
            a.setBinId(binId);
            a.setSerialNumber(serial.getSerialNumber());
            a.setQuantity(1);
            out.add(a);
            pool.consumeNet(item.getProductId(), 1);
            serialsToUpdate.add(serial);
        }
        return out;
    }

    private List<PurchaseReturnAllocation> allocateStock(PurchaseReturnItem item, GrvSourceLine sl, StockPool pool) {
        int needed = nvlInt(item.getBaseQuantity());
        List<String> preferred = item.getAllocations().stream()
                .map(PurchaseReturnAllocation::getBatchNumber).filter(Objects::nonNull).toList();
        List<StockPool.Identity> candidates = pool.identities(item.getProductId()).stream()
                .filter(id -> id.remaining > 0)
                .filter(id -> !sl.lotTracked || (id.batchNumber != null && sl.receivedBatches.contains(id.batchNumber)))
                .filter(id -> !sl.lotTracked || !isBatchReserved(item.getProductId(), id.batchNumber))
                .sorted(Comparator
                        .comparing((StockPool.Identity id) -> !preferred.contains(id.batchNumber))
                        .thenComparing(id -> !Objects.equals(id.binId, sl.sourceBinId))
                        .thenComparing(id -> sl.lotTracked ? 0 : (id.batchNumber == null ? 0 : 1))
                        .thenComparing(id -> id.expiryDate, Comparator.nullsLast(Comparator.naturalOrder()))
                        .thenComparing(id -> id.batchNumber, Comparator.nullsLast(Comparator.naturalOrder()))
                        .thenComparing(id -> id.binId, Comparator.nullsFirst(Comparator.naturalOrder())))
                .toList();
        int available = Math.min(candidates.stream().mapToInt(id -> id.remaining).sum(),
                Math.max(pool.net(item.getProductId()), 0));
        if (available < needed) {
            throw new IllegalStateException(item.getItemCode() + " " + item.getItemName() + ": " + needed
                    + " base unit" + (needed == 1 ? "" : "s") + " to return but only " + available
                    + (sl.lotTracked ? " of the batches received on this document are" : " are")
                    + " in stock in the source warehouse.");
        }
        List<PurchaseReturnAllocation> out = new ArrayList<>();
        for (StockPool.Identity id : candidates) {
            if (needed == 0) break;
            int take = Math.min(needed, id.remaining);
            id.remaining -= take;
            needed -= take;
            PurchaseReturnAllocation a = new PurchaseReturnAllocation();
            a.setBinId(id.binId);
            a.setBatchNumber(id.batchNumber);
            a.setExpiryDate(id.expiryDate);
            a.setQuantity(take);
            out.add(a);
        }
        pool.consumeNet(item.getProductId(), nvlInt(item.getBaseQuantity()));
        return out;
    }

    private boolean isBatchReserved(Long productId, String batchNumber) {
        if (batchNumber == null) return false;
        return batchMasterRepository.findAllByBatchNumberIgnoreCase(batchNumber).stream()
                .filter(b -> Objects.equals(b.getProductId(), productId))
                .anyMatch(b -> b.getStatus() == BatchStatus.RESERVED);
    }

    private void markDrainedBatches(PurchaseReturn grv, Long warehouseId) {
        Set<String> seen = new HashSet<>();
        for (PurchaseReturnItem item : grv.getItems()) {
            for (PurchaseReturnAllocation a : item.getAllocations()) {
                if (a.getBatchNumber() == null || !seen.add(item.getProductId() + "|" + a.getBatchNumber())) continue;
                BigDecimal left = stockMovementRepository.getOnHandByBatch(item.getProductId(), warehouseId, a.getBatchNumber());
                if (left != null && left.signum() > 0) continue;
                List<BatchMaster> rows = batchMasterRepository.findAllByBatchNumberIgnoreCase(a.getBatchNumber()).stream()
                        .filter(b -> Objects.equals(b.getProductId(), item.getProductId()))
                        .filter(b -> b.getStatus() == BatchStatus.AVAILABLE)
                        .toList();
                rows.forEach(b -> b.setStatus(BatchStatus.CONSUMED));
                if (!rows.isEmpty()) batchMasterRepository.saveAll(rows);
            }
        }
    }

    // =====================================================================
    // REVERSE
    // =====================================================================

    @Transactional
    @CacheEvict(value = "productList", allEntries = true)
    public GrvDetailResponse reverse(Long id, String reason) {
        PurchaseReturn grv = lockScoped(id);
        if (grv.getStatus() == null || !grv.getStatus().isPosted()) {
            throw new IllegalStateException("Only a posted GRV can be reversed; " + grv.getGrvNumber() + " is "
                    + (grv.getStatus() != null ? grv.getStatus().name().toLowerCase() : "unknown") + ".");
        }
        if (blankToNull(reason) == null) {
            throw new IllegalArgumentException("Give a reason for reversing " + grv.getGrvNumber() + ".");
        }
        if (grv.getSettlementMode() == GrvSettlementMode.GRN_CLEARING && grv.getSourceType() == GrvSourceType.GRN) {
            List<PurchaseInvoice> invoiced = repository.findPostedInvoicesForGrn(grv.getSourceId());
            if (!invoiced.isEmpty()) {
                throw new IllegalStateException("GRN " + grv.getSourceNumber() + " has since been invoiced on "
                        + invoiced.get(0).getInvoiceNumber() + ", which already left these goods out. "
                        + "Receive them on a new GRN instead of reversing this GRV.");
            }
        }
        Long warehouseId = grv.getWarehouseId();
        LocalDate today = LocalDate.now();

        Map<Long, BigDecimal> costByProduct = new HashMap<>();
        for (PurchaseReturnItem item : grv.getItems()) {
            costByProduct.putIfAbsent(item.getProductId(), item.getCostPerBaseUnit());
        }
        for (Map.Entry<IdentityKey, Integer> e : aggregate(grv).entrySet()) {
            IdentityKey k = e.getKey();
            stockMovementService.reverseOutboundStock(StockSourceType.PURCHASE_RETURN, grv.getId(), k.productId,
                    warehouseId, k.binId, k.zoneId, k.locatorId, k.batchNumber, k.expiryDate, e.getValue(),
                    "REV-" + grv.getGrvNumber(), costByProduct.get(k.productId), today);
        }

        List<SerialMaster> serials = new ArrayList<>();
        Set<String> batches = new HashSet<>();
        for (PurchaseReturnItem item : grv.getItems()) {
            for (PurchaseReturnAllocation a : item.getAllocations()) {
                if (a.getSerialNumber() != null) {
                    serialMasterRepository.findFirstBySerialNumberIgnoreCase(a.getSerialNumber())
                            .filter(s -> s.getStatus() == SerialStatus.RETURNED_TO_VENDOR)
                            .ifPresent(s -> {
                                s.setStatus(SerialStatus.AVAILABLE);
                                s.setNotes(appendNote(s.getNotes(), "Back in stock: " + grv.getGrvNumber() + " reversed"));
                                serials.add(s);
                            });
                }
                if (a.getBatchNumber() != null && batches.add(item.getProductId() + "|" + a.getBatchNumber())) {
                    List<BatchMaster> rows = batchMasterRepository.findAllByBatchNumberIgnoreCase(a.getBatchNumber()).stream()
                            .filter(b -> Objects.equals(b.getProductId(), item.getProductId()))
                            .filter(b -> b.getStatus() == BatchStatus.CONSUMED)
                            .toList();
                    rows.forEach(b -> b.setStatus(BatchStatus.AVAILABLE));
                    if (!rows.isEmpty()) batchMasterRepository.saveAll(rows);
                }
            }
        }
        if (!serials.isEmpty()) serialMasterRepository.saveAll(serials);

        postingEngineService.reverseJournalFromGoodsReturn(grv, today);

        grv.setStatus(PurchaseReturnStatus.REVERSED);
        grv.setStatusReason(reason.trim());
        grv.setReversedAt(LocalDateTime.now());
        grv.setReversedBy(currentUsername());
        log.info("[GRV] Reversed {} — {}", grv.getGrvNumber(), reason);
        return toDetail(repository.save(grv));
    }

    // =====================================================================
    // Helpers
    // =====================================================================

    /** Allocations grouped by the ledger's stock identity, in a stable order. */
    private static Map<IdentityKey, Integer> aggregate(PurchaseReturn grv) {
        Map<IdentityKey, Integer> out = new LinkedHashMap<>();
        for (PurchaseReturnItem item : grv.getItems()) {
            for (PurchaseReturnAllocation a : item.getAllocations()) {
                if (a.getQuantity() == null || a.getQuantity() <= 0) continue;
                IdentityKey k = new IdentityKey(item.getProductId(), a.getBinId(), a.getZoneId(), a.getLocatorId(),
                        a.getBatchNumber(), a.getExpiryDate());
                out.merge(k, a.getQuantity(), Integer::sum);
            }
        }
        return out;
    }

    record IdentityKey(Long productId, Long binId, Long zoneId, Long locatorId, String batchNumber, LocalDate expiryDate) {}

    /**
     * On-hand stock of the source warehouse by identity, loaded once per product and drawn down
     * as lines are allocated, so two lines of one product never claim the same units.
     */
    private class StockPool {
        final Long warehouseId;
        final Map<Long, List<Identity>> byProduct = new HashMap<>();
        /**
         * Net on-hand of the product in the warehouse. Identities can be positive in one bin and
         * negative in another (sales deduct at warehouse level), so the positive identities alone
         * overstate what is really there; nothing may be taken beyond this net figure.
         */
        final Map<Long, Integer> netRemaining = new HashMap<>();

        StockPool(Long warehouseId) { this.warehouseId = warehouseId; }

        int net(Long productId) {
            return netRemaining.computeIfAbsent(productId, p -> {
                BigDecimal v = stockMovementRepository.getAvailableStock(warehouseId, p);
                return v != null ? v.setScale(0, RoundingMode.FLOOR).intValue() : 0;
            });
        }

        void consumeNet(Long productId, int qty) {
            netRemaining.put(productId, net(productId) - qty);
        }

        List<Identity> identities(Long productId) {
            return byProduct.computeIfAbsent(productId, p -> repository.findOnHandIdentities(p, warehouseId).stream()
                    .map(row -> new Identity(row[0] != null ? ((Number) row[0]).longValue() : null,
                            (String) row[1], (LocalDate) row[2], toBig(row[3]).intValue()))
                    .collect(Collectors.toCollection(ArrayList::new)));
        }

        /** Takes {@code qty} from a bin; with no batch given, from any identity in that bin. */
        boolean take(Long productId, Long binId, String batch, LocalDate expiry, int qty) {
            int need = qty;
            for (Identity id : identities(productId)) {
                if (!Objects.equals(id.binId, binId) || id.remaining <= 0) continue;
                if (batch != null && !batch.equals(id.batchNumber)) continue;
                int t = Math.min(need, id.remaining);
                id.remaining -= t;
                need -= t;
                if (need == 0) return true;
            }
            return need == 0;
        }

        class Identity {
            final Long binId;
            final String batchNumber;
            final LocalDate expiryDate;
            int remaining;

            Identity(Long binId, String batchNumber, LocalDate expiryDate, int remaining) {
                this.binId = binId;
                this.batchNumber = batchNumber;
                this.expiryDate = expiryDate;
                this.remaining = remaining;
            }
        }
    }

    private Map<Long, BigDecimal> sumBySourceLine(GrvSource source, List<PurchaseReturnStatus> statuses, long excludeId) {
        Map<Long, BigDecimal> out = new HashMap<>();
        for (Object[] row : repository.sumQuantityBySourceLine(source.type, source.id, statuses, excludeId)) {
            if (row[0] != null) out.put(((Number) row[0]).longValue(), toBig(row[1]));
        }
        return out;
    }

    /**
     * Branch scope is a hard boundary and, as with sales returns, a GRV is never cross-branch:
     * the stock and the ledger entry must land in the branch that received the goods.
     */
    private void assertSourceBranch(GrvSource source) {
        branchAccessService.assertTransactionBranchAccessible(source.branchId, "GRV");
        Long active = branchAccessService.getActiveBranchId();
        if (source.branchId != null && active != null && !source.branchId.equals(active)) {
            throw new IllegalStateException(source.number + " was received by "
                    + (source.branchName != null ? source.branchName : "another branch")
                    + ". Switch to that branch to return its goods.");
        }
    }

    private PurchaseReturn getScoped(Long id) {
        PurchaseReturn grv = repository.findByIdWithItems(id)
                .orElseThrow(() -> new IllegalArgumentException("GRV not found: " + id));
        branchAccessService.assertTransactionBranchAccessible(
                grv.getBranch() != null ? grv.getBranch().getId() : null, "GRV");
        return grv;
    }

    private PurchaseReturn lockScoped(Long id) {
        repository.findByIdForUpdate(id).orElseThrow(() -> new IllegalArgumentException("GRV not found: " + id));
        return getScoped(id);
    }

    private static void requireStatus(PurchaseReturn grv, PurchaseReturnStatus expected, String action) {
        if (grv.getStatus() != expected) {
            throw new IllegalStateException("GRV " + grv.getGrvNumber() + " is "
                    + (grv.getStatus() != null ? grv.getStatus().name().toLowerCase() : "unknown")
                    + " and cannot be " + action + ".");
        }
    }

    private String binCode(Long binId, Map<Long, String> cache) {
        if (binId == null) return null;
        return cache.computeIfAbsent(binId, b -> binRepository.findById(b)
                .map(bin -> bin.getCode() != null ? bin.getCode() : bin.getName()).orElse(null));
    }

    private static PurchaseReturnStatus parseStatus(String status) {
        if (status == null || status.isBlank() || "ALL".equalsIgnoreCase(status)) return null;
        try {
            return PurchaseReturnStatus.valueOf(status.trim().toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    private static String unitLabel(GrvSourceLine sl) {
        return sl.uom != null && !sl.uom.isBlank() ? sl.uom : "units";
    }

    private static String plain(BigDecimal v) {
        return v == null ? "0" : v.stripTrailingZeros().toPlainString();
    }

    private static boolean containsIgnoreCase(Collection<String> values, String v) {
        return values.stream().anyMatch(x -> x.equalsIgnoreCase(v));
    }

    private static String appendNote(String existing, String note) {
        String combined = existing == null || existing.isBlank() ? note : existing + " | " + note;
        return combined.length() > 1000 ? combined.substring(combined.length() - 1000) : combined;
    }

    private static BigDecimal toBig(Object o) {
        if (o == null) return BigDecimal.ZERO;
        if (o instanceof BigDecimal b) return b;
        return new BigDecimal(o.toString());
    }

    private static BigDecimal nvl(BigDecimal v) { return v != null ? v : BigDecimal.ZERO; }
    private static int nvlInt(Integer v) { return v != null ? v : 0; }

    private static String blankToNull(String s) {
        return s == null || s.isBlank() ? null : s.trim();
    }

    private static String currentUsername() {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        return auth != null && auth.getName() != null ? auth.getName() : "system";
    }

    // =====================================================================
    // Mapping
    // =====================================================================

    private GrvListResponse toListRow(PurchaseReturn r) {
        GrvListResponse o = new GrvListResponse();
        o.id = r.getId();
        o.grvNumber = r.getGrvNumber() != null ? r.getGrvNumber() : r.getDebitNoteNumber();
        o.returnDate = r.getReturnDate();
        o.status = r.getStatus() != null ? r.getStatus().name() : null;
        o.sourceType = r.getSourceType() != null ? r.getSourceType().name() : null;
        o.sourceId = r.getSourceId();
        o.sourceNumber = r.getSourceNumber() != null ? r.getSourceNumber() : r.getLinkedInvoiceNumber();
        o.vendorName = r.getVendorName();
        o.branchId = r.getBranch() != null ? r.getBranch().getId() : null;
        o.branchName = r.getBranch() != null ? r.getBranch().getName() : null;
        o.warehouseName = r.getWarehouseName();
        o.settlementMode = r.getSettlementMode() != null ? r.getSettlementMode().name() : null;
        o.linkedInvoiceNumber = r.getLinkedInvoiceNumber();
        o.reasonCode = r.getReasonCode();
        o.reasonLabel = reasonLabel(r.getReasonCode());
        o.vendorReference = r.getVendorReference();
        o.lineCount = r.getItems().size();
        o.totalQuantity = r.getItems().stream().map(i -> nvl(i.getQuantity())).reduce(BigDecimal.ZERO, BigDecimal::add);
        o.subTotal = r.getSubTotal();
        o.taxTotal = r.getTaxTotal();
        o.grandTotal = r.getGrandTotal();
        o.createdBy = r.getCreatedBy();
        return o;
    }

    GrvDetailResponse toDetail(PurchaseReturn r) {
        GrvDetailResponse o = new GrvDetailResponse();
        o.id = r.getId();
        o.grvNumber = r.getGrvNumber() != null ? r.getGrvNumber() : r.getDebitNoteNumber();
        o.returnDate = r.getReturnDate();
        o.status = r.getStatus() != null ? r.getStatus().name() : null;
        o.statusReason = r.getStatusReason();
        o.sourceType = r.getSourceType() != null ? r.getSourceType().name() : null;
        o.sourceId = r.getSourceId();
        o.sourceNumber = r.getSourceNumber();
        o.sourceDate = r.getSourceDate();
        o.vendorId = r.getVendorId();
        o.vendorName = r.getVendorName();
        o.vendorCode = r.getVendorCode();
        o.branchId = r.getBranch() != null ? r.getBranch().getId() : null;
        o.branchName = r.getBranch() != null ? r.getBranch().getName() : null;
        o.warehouseId = r.getWarehouseId();
        o.warehouseName = r.getWarehouseName();
        o.settlementMode = r.getSettlementMode() != null ? r.getSettlementMode().name() : null;
        o.linkedInvoiceId = r.getLinkedInvoiceId();
        o.linkedInvoiceNumber = r.getLinkedInvoiceNumber();
        o.journalReference = r.getJournalReference();
        o.reasonCode = r.getReasonCode();
        o.reasonLabel = reasonLabel(r.getReasonCode());
        o.reason = r.getReason();
        o.notes = r.getNotes();
        o.vendorReference = r.getVendorReference();
        o.vehicleNo = r.getVehicleNo();
        o.driverName = r.getDriverName();
        o.subTotal = r.getSubTotal();
        o.taxTotal = r.getTaxTotal();
        o.grandTotal = r.getGrandTotal();
        o.inventoryCost = r.getInventoryCost();
        o.createdAt = r.getCreatedAt();
        o.createdBy = r.getCreatedBy();
        o.postedAt = r.getPostedAt();
        o.postedBy = r.getPostedBy();
        o.cancelledAt = r.getCancelledAt();
        o.cancelledBy = r.getCancelledBy();
        o.reversedAt = r.getReversedAt();
        o.reversedBy = r.getReversedBy();

        Map<Long, String> binCodes = new HashMap<>();
        BigDecimal totalQty = BigDecimal.ZERO;
        for (PurchaseReturnItem i : r.getItems()) {
            GrvDetailResponse.Line l = new GrvDetailResponse.Line();
            l.id = i.getId();
            l.lineNo = i.getLineNo();
            l.sourceLineId = i.getSourceLineId();
            l.productId = i.getProductId();
            l.itemCode = i.getItemCode();
            l.itemName = i.getItemName();
            l.uom = i.getUom();
            l.quantity = i.getQuantity();
            l.baseQuantity = i.getBaseQuantity();
            l.unitCost = i.getUnitCost();
            l.taxRate = i.getTaxRate();
            l.taxAmount = i.getTaxAmount();
            l.lineTotal = i.getLineTotal();
            l.inventoryCost = i.getInventoryCost();
            l.reasonCode = i.getReasonCode();
            l.reasonLabel = reasonLabel(i.getReasonCode());
            l.remarks = i.getRemarks();
            for (PurchaseReturnAllocation a : i.getAllocations()) {
                if (a.getSerialNumber() != null) l.serialNumbers.add(a.getSerialNumber());
                if (a.getBatchNumber() != null && !l.batchNumbers.contains(a.getBatchNumber())) {
                    l.batchNumbers.add(a.getBatchNumber());
                }
                if (a.getQuantity() != null && a.getQuantity() > 0) {
                    GrvDetailResponse.Allocation ao = new GrvDetailResponse.Allocation();
                    ao.binId = a.getBinId();
                    ao.binCode = binCode(a.getBinId(), binCodes);
                    ao.batchNumber = a.getBatchNumber();
                    ao.expiryDate = a.getExpiryDate();
                    ao.serialNumber = a.getSerialNumber();
                    ao.quantity = a.getQuantity();
                    l.allocations.add(ao);
                }
            }
            totalQty = totalQty.add(nvl(i.getQuantity()));
            o.lines.add(l);
        }
        o.totalQuantity = totalQty;
        return o;
    }

    private static String reasonLabel(String code) {
        try {
            GrvReasonCode r = GrvReasonCode.parse(code);
            return r != null ? r.getLabel() : null;
        } catch (IllegalArgumentException e) {
            return code;
        }
    }
}
