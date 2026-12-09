package com.billbull.backend.inventory.putaway;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

import org.springframework.cache.annotation.CacheEvict;
import org.springframework.cache.annotation.Caching;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.billbull.backend.inventory.balance.InventoryBalanceRefreshScheduler;
import com.billbull.backend.inventory.batch.BatchMaster;
import com.billbull.backend.inventory.batch.BatchMasterRepository;
import com.billbull.backend.inventory.batch.BatchStatus;
import com.billbull.backend.inventory.product.Product;
import com.billbull.backend.inventory.warehouse.ProductHomeBinService;
import com.billbull.backend.inventory.product.ProductRepository;
import com.billbull.backend.inventory.serial.SerialMaster;
import com.billbull.backend.inventory.serial.SerialMasterRepository;
import com.billbull.backend.inventory.serial.SerialStatus;
import com.billbull.backend.inventory.warehouse.Bin;
import com.billbull.backend.inventory.warehouse.BinRepository;
import com.billbull.backend.inventory.warehouse.BinStockResponse;
import com.billbull.backend.inventory.warehouse.BinStockService;
import com.billbull.backend.inventory.warehouse.ReceivingLocationService;
import com.billbull.backend.inventory.warehouse.Warehouse;
import com.billbull.backend.inventory.warehouse.WarehouseRepository;
import com.billbull.backend.purchase.batch.PurchaseBatchLotService;
import com.billbull.backend.purchase.stockmovement.StockMovement;
import com.billbull.backend.purchase.stockmovement.StockMovementRepository;
import com.billbull.backend.purchase.stockmovement.StockMovementService;
import com.billbull.backend.purchase.stockmovement.StockSourceType;
import com.billbull.backend.settings.branch.BranchAccessService;

/**
 * Putaway (out of a warehouse's RECEIVING bin) and bin-to-bin moves inside one warehouse.
 *
 * <p>Each line posts a pair of BIN_MOVE stock movements: {@code -qty} in the source bin and
 * {@code +qty} in the destination bin, same product/batch/serial/expiry, {@code source_id} = the
 * line id. The {@code +qty} row carries no unit cost, so weighted-average cost and every
 * inventory valuation (all of which sum costed inbound rows per product/warehouse/branch, never
 * per bin) are unchanged. Batch and serial master rows are re-pointed at the destination bin so
 * batch selection and serial lookups follow the stock.
 *
 * <p>Only stock that is on hand and not reserved may move. The warehouse row is locked for the
 * duration, so two moves in one warehouse cannot both spend the same stock.
 */
@Service
public class BinMoveService {

    private static final int HISTORY_LIMIT = 50;

    private final BinMoveRepository binMoveRepository;
    private final WarehouseRepository warehouseRepository;
    private final BinRepository binRepository;
    private final BinStockService binStockService;
    private final StockMovementRepository stockMovementRepository;
    private final StockMovementService stockMovementService;
    private final ProductRepository productRepository;
    private final ProductHomeBinService homeBinService;
    private final BatchMasterRepository batchMasterRepository;
    private final SerialMasterRepository serialMasterRepository;
    private final PurchaseBatchLotService lotService;
    private final ReceivingLocationService receivingLocationService;
    private final BranchAccessService branchAccessService;
    private final InventoryBalanceRefreshScheduler balanceRefreshScheduler;
    private final com.billbull.backend.inventory.settings.InventorySettingsService inventorySettingsService;

    public BinMoveService(
            BinMoveRepository binMoveRepository,
            WarehouseRepository warehouseRepository,
            BinRepository binRepository,
            BinStockService binStockService,
            StockMovementRepository stockMovementRepository,
            StockMovementService stockMovementService,
            ProductRepository productRepository,
            ProductHomeBinService homeBinService,
            BatchMasterRepository batchMasterRepository,
            SerialMasterRepository serialMasterRepository,
            PurchaseBatchLotService lotService,
            ReceivingLocationService receivingLocationService,
            BranchAccessService branchAccessService,
            InventoryBalanceRefreshScheduler balanceRefreshScheduler,
            com.billbull.backend.inventory.settings.InventorySettingsService inventorySettingsService) {
        this.binMoveRepository = binMoveRepository;
        this.warehouseRepository = warehouseRepository;
        this.binRepository = binRepository;
        this.binStockService = binStockService;
        this.stockMovementRepository = stockMovementRepository;
        this.stockMovementService = stockMovementService;
        this.productRepository = productRepository;
        this.homeBinService = homeBinService;
        this.batchMasterRepository = batchMasterRepository;
        this.serialMasterRepository = serialMasterRepository;
        this.lotService = lotService;
        this.receivingLocationService = receivingLocationService;
        this.branchAccessService = branchAccessService;
        this.balanceRefreshScheduler = balanceRefreshScheduler;
        this.inventorySettingsService = inventorySettingsService;
    }

    /* ================= READ ================= */

    /** Stock waiting in a warehouse's RECEIVING bin (empty when it has none yet). */
    @Transactional(readOnly = true)
    public BinMoveDtos.BinContents pendingPutaway(Long warehouseId) {
        Warehouse warehouse = requireAccessibleWarehouse(warehouseId);
        Bin receiving = warehouse.getReceivingBin();
        if (receiving == null) {
            return new BinMoveDtos.BinContents(warehouse.getId(), warehouse.getName(),
                    receivingLocationService.effectiveMode(warehouse).name(), null, null, true, List.of());
        }
        return binContents(warehouse, binRepository.findByIdEager(receiving.getId()).orElse(receiving));
    }

    /** Stock in any bin of a warehouse, as movable rows. */
    @Transactional(readOnly = true)
    public BinMoveDtos.BinContents binContents(Long binId) {
        Bin bin = binRepository.findByIdEager(binId)
                .orElseThrow(() -> new IllegalArgumentException("Bin not found: " + binId));
        Warehouse warehouse = requireAccessibleWarehouse(bin.getLocator().getZone().getWarehouse().getId());
        return binContents(warehouse, bin);
    }

    private BinMoveDtos.BinContents binContents(Warehouse warehouse, Bin bin) {
        List<BinStockResponse> stock = binStockService.getStockByBin(bin.getId());
        Map<String, LocalDate> firstIn = new HashMap<>();
        for (Object[] row : stockMovementRepository.findFirstInboundDatesByBin(bin.getId())) {
            firstIn.put(identityKey(((Number) row[0]).longValue(), str(row[1]), str(row[2]), (LocalDate) row[3]),
                    (LocalDate) row[4]);
        }
        Map<Long, Product> products = new HashMap<>();
        productRepository.findAllById(stock.stream().map(BinStockResponse::getId).distinct().toList())
                .forEach(p -> products.put(p.getId(), p));

        List<BinMoveDtos.BinStockRow> rows = new ArrayList<>();
        for (BinStockResponse s : stock) {
            int qty = s.getQuantity() != null ? s.getQuantity() : 0;
            if (qty <= 0) {
                continue; // negative-override rows cannot be moved
            }
            int reserved = pinnedReserved(s);
            Product product = products.get(s.getId());
            Bin home = receivingLocationService.homeBinFor(product, warehouse);
            String batch = normalize(s.getBatchNumber());
            String serial = normalize(s.getSerialNumber());
            if (serial != null && !serialIsAvailable(serial)) {
                // Sales post serial stock out without the serial number, so a sold serial can
                // still look "in" this bin in the ledger. The serial record is authoritative.
                continue;
            }
            rows.add(new BinMoveDtos.BinStockRow(
                    s.getId(), s.getProductCode(), s.getProductName(), batch, serial, s.getExpiryDate(),
                    qty, Math.min(reserved, qty), Math.max(0, qty - reserved),
                    product != null && product.isSerial(),
                    product != null && lotService.isLotTracked(product),
                    home != null && !Objects.equals(home.getId(), bin.getId()) ? home.getId() : null,
                    home != null && !Objects.equals(home.getId(), bin.getId()) ? label(home) : null,
                    firstIn.get(identityKey(s.getId(), batch, serial, s.getExpiryDate()))));
        }
        boolean isReceiving = warehouse.getReceivingBin() != null
                && Objects.equals(warehouse.getReceivingBin().getId(), bin.getId());
        return new BinMoveDtos.BinContents(warehouse.getId(), warehouse.getName(),
                receivingLocationService.effectiveMode(warehouse).name(),
                bin.getId(), label(bin), isReceiving, rows);
    }

    /**
     * Receiving backlog per warehouse the user can see (only warehouses that have a RECEIVING
     * bin with stock in it). Age = days since the identity's first inbound movement into the bin.
     */
    @Transactional(readOnly = true)
    public BinMoveDtos.ReceivingOverview receivingOverview() {
        int alertDays = inventorySettingsService.getSettings().getReceivingAgeAlertDays();
        if (alertDays <= 0) {
            alertDays = com.billbull.backend.inventory.settings.InventorySettings.DEFAULT_RECEIVING_AGE_ALERT_DAYS;
        }
        LocalDate today = LocalDate.now();
        List<Warehouse> visible = branchAccessService.filterBranchScopedByBranch(
                warehouseRepository.findAll(), Warehouse::getBranch);
        List<BinMoveDtos.ReceivingSummary> out = new ArrayList<>();
        for (Warehouse warehouse : visible) {
            if (warehouse.getReceivingBin() == null) {
                continue;
            }
            Bin bin = binRepository.findByIdEager(warehouse.getReceivingBin().getId()).orElse(null);
            if (bin == null) {
                continue;
            }
            List<BinMoveDtos.BinStockRow> rows = binContents(warehouse, bin).rows();
            if (rows.isEmpty()) {
                continue;
            }
            int units = 0, overdueLines = 0, overdueUnits = 0;
            Integer oldest = null;
            for (BinMoveDtos.BinStockRow r : rows) {
                units += r.quantity();
                if (r.firstReceivedOn() != null) {
                    int age = (int) java.time.temporal.ChronoUnit.DAYS.between(r.firstReceivedOn(), today);
                    oldest = oldest == null ? age : Math.max(oldest, age);
                    if (age > alertDays) {
                        overdueLines++;
                        overdueUnits += r.quantity();
                    }
                }
            }
            out.add(new BinMoveDtos.ReceivingSummary(warehouse.getId(), warehouse.getName(),
                    rows.size(), units, overdueLines, overdueUnits, oldest));
        }
        return new BinMoveDtos.ReceivingOverview(alertDays, out);
    }

    @Transactional(readOnly = true)
    public List<BinMoveDtos.MoveResponse> history(Long warehouseId) {
        requireAccessibleWarehouse(warehouseId);
        return binMoveRepository.findRecentByWarehouse(warehouseId, PageRequest.of(0, HISTORY_LIMIT))
                .stream().map(this::toResponse).toList();
    }

    /* ================= MOVE ================= */

    @Transactional
    @Caching(evict = {
            @CacheEvict(value = "stockAvailability", allEntries = true),
            @CacheEvict(value = "productList", allEntries = true)
    })
    public BinMoveDtos.MoveResponse move(BinMoveDtos.MoveRequest req, String username) {
        if (req == null || req.warehouseId() == null) {
            throw new IllegalArgumentException("warehouseId is required");
        }
        if (req.lines() == null || req.lines().isEmpty()) {
            throw new IllegalArgumentException("Select at least one line to move");
        }
        requireAccessibleWarehouse(req.warehouseId());
        // Serialise moves per warehouse: the availability check below and the postings must not
        // interleave with another move spending the same stock.
        Warehouse warehouse = warehouseRepository.lockById(req.warehouseId())
                .orElseThrow(() -> new IllegalArgumentException("Warehouse not found: " + req.warehouseId()));

        Map<Long, Map<String, BinStockResponse>> stockByBin = new HashMap<>();
        Map<String, Integer> alreadyMoved = new HashMap<>();
        Set<String> movedSerials = new HashSet<>();
        boolean allFromReceiving = true;

        BinMove move = new BinMove();
        move.setWarehouse(warehouse);
        move.setBranchId(warehouse.getBranch() != null ? warehouse.getBranch().getId() : null);
        move.setRemarks(trim(req.remarks(), 500));
        move.setMovedBy(trim(username, 150));
        move.setMovedAt(LocalDateTime.now());

        List<Product> homeBinUpdates = new ArrayList<>();
        int lineNo = 0;
        for (BinMoveDtos.MoveLineRequest l : req.lines()) {
            lineNo++;
            String ctx = "Line " + lineNo;
            if (l == null || l.productId() == null) {
                throw new IllegalArgumentException(ctx + ": product is required");
            }
            int qty = l.quantity() != null ? l.quantity() : 0;
            if (qty <= 0) {
                throw new IllegalArgumentException(ctx + ": quantity must be positive");
            }
            Bin from = binOf(l.fromBinId(), warehouse, ctx + " source", false);
            Bin to = binOf(l.toBinId(), warehouse, ctx + " destination", true);
            if (Objects.equals(from.getId(), to.getId())) {
                throw new IllegalArgumentException(ctx + ": source and destination bin are the same");
            }
            Product product = productRepository.findById(l.productId())
                    .orElseThrow(() -> new IllegalArgumentException(ctx + ": product " + l.productId() + " not found"));
            String batch = normalize(l.batchNumber());
            String serial = normalize(l.serialNumber());
            String what = describe(product, batch, serial);

            // Available = on hand in the source bin for this exact identity, minus what is
            // reserved IN this bin, minus what earlier lines of this move already took.
            // Warehouse-level reservations do not count: a move keeps the warehouse total.
            String key = identityKey(product.getId(), batch, serial, l.expiryDate());
            BinStockResponse held = stockByBin
                    .computeIfAbsent(from.getId(), this::stockIndex)
                    .get(key);
            int onHand = held != null && held.getQuantity() != null ? held.getQuantity() : 0;
            int reserved = held != null ? pinnedReserved(held) : 0;
            String usedKey = from.getId() + "#" + key;
            int available = onHand - reserved - alreadyMoved.getOrDefault(usedKey, 0);
            if (qty > available) {
                throw new IllegalStateException(ctx + ": only " + Math.max(available, 0) + " of " + what
                        + " can be moved from " + label(from) + " (on hand " + onHand + ", reserved " + reserved + ")");
            }
            alreadyMoved.merge(usedKey, qty, Integer::sum);

            if (product.isSerial()) {
                if (serial == null || qty != 1) {
                    throw new IllegalArgumentException(ctx + ": " + what + " is serial-tracked; move one serial number per line");
                }
                if (!movedSerials.add(serial.toUpperCase())) {
                    throw new IllegalArgumentException(ctx + ": serial " + serial + " appears twice in this move");
                }
            }
            if (!isReceivingBin(warehouse, from)) {
                allFromReceiving = false;
            }

            BinMoveLine line = new BinMoveLine();
            line.setMove(move);
            line.setProductId(product.getId());
            line.setProductCode(product.getCode());
            line.setProductName(trim(product.getName(), 255));
            line.setBatchNumber(batch);
            line.setSerialNumber(serial);
            line.setExpiryDate(l.expiryDate());
            line.setQuantity(qty);
            line.setFromBin(from);
            line.setToBin(to);
            line.setHomeBinUpdated(l.setAsHomeBin());
            move.getLines().add(line);
            if (l.setAsHomeBin()) {
                homeBinUpdates.add(product);
            }
        }

        move.setMoveType(allFromReceiving ? BinMove.TYPE_PUTAWAY : BinMove.TYPE_BIN_MOVE);
        // Save first: each line id is the source_id of its stock movements.
        move = binMoveRepository.saveAndFlush(move);
        move.setMoveNo(String.format("BM-%06d", move.getId()));

        Set<Long> touchedProducts = new HashSet<>();
        for (BinMoveLine line : move.getLines()) {
            Product product = productRepository.findById(line.getProductId()).orElseThrow();
            relocateMasters(line, product, warehouse);
            stockMovementRepository.save(movement(line, move, warehouse, line.getFromBin(), -line.getQuantity()));
            stockMovementRepository.save(movement(line, move, warehouse, line.getToBin(), line.getQuantity()));
            touchedProducts.add(line.getProductId());
        }
        for (Product product : homeBinUpdates) {
            BinMoveLine last = move.getLines().stream()
                    .filter(l -> l.isHomeBinUpdated() && Objects.equals(l.getProductId(), product.getId()))
                    .reduce((a, b) -> b).orElseThrow();
            setHomeBin(product, last.getToBin(), warehouse);
        }
        for (Long productId : touchedProducts) {
            balanceRefreshScheduler.scheduleRefresh(productId, warehouse.getId());
        }
        return toResponse(binMoveRepository.save(move));
    }

    /* ================= HELPERS ================= */

    /**
     * Units of this bin row that may not leave the bin: delivery-note lines naming this bin and
     * RESERVED batch units. Sales-order and bin-less delivery-note reservations are claims on the
     * warehouse total, which a move inside the warehouse does not change, so they never block
     * one. (BinStockService shares those claims out to the smallest bin that can hold them for
     * display; counting that share here used to pin stock in the RECEIVING bin indefinitely.)
     */
    private static int pinnedReserved(BinStockResponse row) {
        Integer pinned = row.getBinPinnedReservedQuantity();
        return pinned != null ? Math.max(0, pinned) : 0;
    }

    private StockMovement movement(BinMoveLine line, BinMove move, Warehouse warehouse, Bin bin, int quantity) {
        StockMovement sm = new StockMovement();
        sm.setSourceType(StockSourceType.BIN_MOVE);
        sm.setSourceId(line.getId());
        sm.setProductId(line.getProductId());
        sm.setWarehouseId(warehouse.getId());
        sm.setZoneId(ReceivingLocationService.zoneId(bin));
        sm.setLocatorId(ReceivingLocationService.locatorId(bin));
        sm.setBinId(bin.getId());
        sm.setQuantity(quantity);
        sm.setBatchNumber(line.getBatchNumber());
        sm.setSerialNumber(line.getSerialNumber());
        sm.setExpiryDate(line.getExpiryDate());
        sm.setUnitCost(null); // a move changes location, never value
        sm.setReferenceNo(move.getMoveNo());
        sm.setMovementDate(LocalDate.now());
        stockMovementService.stampBranch(sm);
        return sm;
    }

    /** Point the batch / serial master rows of the moved units at the destination bin. */
    private void relocateMasters(BinMoveLine line, Product product, Warehouse warehouse) {
        Bin from = line.getFromBin();
        Bin to = line.getToBin();
        if (line.getSerialNumber() != null) {
            SerialMaster serial = serialMasterRepository.findBySerialNumberForUpdate(line.getSerialNumber())
                    .orElseThrow(() -> new IllegalStateException(
                            "Serial " + line.getSerialNumber() + " has no serial record; correct it with a stock take"));
            if (!sameProduct(serial.getProductId(), serial.getProductCode(), product)) {
                throw new IllegalStateException("Serial " + line.getSerialNumber() + " belongs to another product");
            }
            if (serial.getStatus() != SerialStatus.AVAILABLE) {
                throw new IllegalStateException("Serial " + line.getSerialNumber() + " is " + serial.getStatus()
                        + " and cannot be moved");
            }
            if (serial.getBinId() != null && !Objects.equals(serial.getBinId(), from.getId())) {
                throw new IllegalStateException("Serial " + line.getSerialNumber() + " is not in " + label(from));
            }
            serial.setWarehouseId(warehouse.getId());
            serial.setZoneId(ReceivingLocationService.zoneId(to));
            serial.setLocatorId(ReceivingLocationService.locatorId(to));
            serial.setBinId(to.getId());
            serialMasterRepository.save(serial);
            return;
        }
        if (line.getBatchNumber() == null) {
            return;
        }
        // Per-unit model: one master row per unit. Legacy lots may have fewer rows than units.
        int remaining = line.getQuantity();
        List<BatchMaster> changed = new ArrayList<>();
        for (BatchMaster batch : batchMasterRepository.findAllByBatchNumberIgnoreCase(line.getBatchNumber())) {
            if (remaining == 0) {
                break;
            }
            if (!sameProduct(batch.getProductId(), batch.getProductCode(), product)
                    || (batch.getBinId() != null && !Objects.equals(batch.getBinId(), from.getId()))
                    || (batch.getWarehouseId() != null && !Objects.equals(batch.getWarehouseId(), warehouse.getId()))) {
                continue;
            }
            if (batch.getStatus() == BatchStatus.RESERVED) {
                throw new IllegalStateException("Batch " + batch.getBatchNumber() + " is reserved and cannot be moved");
            }
            if (batch.getStatus() != BatchStatus.AVAILABLE && batch.getStatus() != BatchStatus.QUARANTINE) {
                continue; // sold / consumed units are not on hand
            }
            batch.setWarehouseId(warehouse.getId());
            batch.setZoneId(ReceivingLocationService.zoneId(to));
            batch.setLocatorId(ReceivingLocationService.locatorId(to));
            batch.setBinId(to.getId());
            changed.add(batch);
            remaining--;
        }
        if (!changed.isEmpty()) {
            batchMasterRepository.saveAll(changed);
        }
    }

    /** This warehouse's home bin only; other warehouses keep theirs (product_home_bins). */
    private void setHomeBin(Product product, Bin bin, Warehouse warehouse) {
        homeBinService.apply(product, warehouse, bin);
    }

    private Map<String, BinStockResponse> stockIndex(Long binId) {
        Map<String, BinStockResponse> index = new HashMap<>();
        for (BinStockResponse s : binStockService.getStockByBin(binId)) {
            index.put(identityKey(s.getId(), normalize(s.getBatchNumber()), normalize(s.getSerialNumber()),
                    s.getExpiryDate()), s);
        }
        return index;
    }

    private Bin binOf(Long binId, Warehouse warehouse, String ctx, boolean mustBeActive) {
        if (binId == null) {
            throw new IllegalArgumentException(ctx + " bin is required");
        }
        if (mustBeActive) {
            return receivingLocationService.requireBinInWarehouse(binId, warehouse, ctx);
        }
        // A bin being emptied may already be inactive; it only has to belong to the warehouse.
        Bin bin = binRepository.findByIdEager(binId)
                .orElseThrow(() -> new IllegalArgumentException(ctx + ": bin " + binId + " not found"));
        if (!receivingLocationService.belongsTo(bin, warehouse)) {
            throw new IllegalArgumentException(ctx + ": bin " + bin.getCode() + " is not in warehouse " + warehouse.getName());
        }
        return bin;
    }

    private Warehouse requireAccessibleWarehouse(Long warehouseId) {
        if (warehouseId == null) {
            throw new IllegalArgumentException("warehouseId is required");
        }
        Warehouse warehouse = warehouseRepository.findById(warehouseId)
                .orElseThrow(() -> new IllegalArgumentException("Warehouse not found: " + warehouseId));
        if (warehouse.getBranch() != null) {
            branchAccessService.assertTransactionBranchAccessible(warehouse.getBranch().getId(), "Warehouse");
        }
        return warehouse;
    }

    private boolean serialIsAvailable(String serialNumber) {
        return serialMasterRepository.findFirstBySerialNumberIgnoreCase(serialNumber)
                .map(s -> s.getStatus() == SerialStatus.AVAILABLE)
                .orElse(false);
    }

    private static boolean isReceivingBin(Warehouse warehouse, Bin bin) {
        return warehouse.getReceivingBin() != null && Objects.equals(warehouse.getReceivingBin().getId(), bin.getId());
    }

    private static boolean sameProduct(Long productId, String productCode, Product product) {
        if (productId != null) {
            return Objects.equals(productId, product.getId());
        }
        return productCode != null && productCode.equalsIgnoreCase(product.getCode());
    }

    private BinMoveDtos.MoveResponse toResponse(BinMove m) {
        return new BinMoveDtos.MoveResponse(
                m.getId(), m.getMoveNo(),
                m.getWarehouse() != null ? m.getWarehouse().getId() : null,
                m.getWarehouse() != null ? m.getWarehouse().getName() : null,
                m.getMoveType(), m.getRemarks(), m.getMovedBy(), m.getMovedAt(),
                m.getLines().stream().map(l -> new BinMoveDtos.MoveLineResponse(
                        l.getId(), l.getProductId(), l.getProductCode(), l.getProductName(),
                        l.getBatchNumber(), l.getSerialNumber(), l.getExpiryDate(), l.getQuantity(),
                        l.getFromBin() != null ? l.getFromBin().getId() : null, label(l.getFromBin()),
                        l.getToBin() != null ? l.getToBin().getId() : null, label(l.getToBin()),
                        l.isHomeBinUpdated())).toList());
    }

    /** "Zone A / Aisle 1 Rack A / Bin 01". */
    static String label(Bin bin) {
        if (bin == null) {
            return null;
        }
        List<String> parts = new ArrayList<>();
        String zone = ReceivingLocationService.zoneName(bin);
        String locator = ReceivingLocationService.locatorName(bin);
        if (zone != null) parts.add(zone);
        if (locator != null) parts.add(locator);
        parts.add(bin.getName() != null ? bin.getName() : bin.getCode());
        return String.join(" / ", parts);
    }

    static String identityKey(Long productId, String batch, String serial, LocalDate expiry) {
        return productId + "|" + (batch != null ? batch.toUpperCase() : "-")
                + "|" + (serial != null ? serial.toUpperCase() : "-")
                + "|" + (expiry != null ? expiry : "");
    }

    static String normalize(String value) {
        if (value == null) {
            return null;
        }
        String t = value.trim();
        return t.isEmpty() || "-".equals(t) ? null : t;
    }

    private static String str(Object o) {
        return normalize(o != null ? o.toString() : null);
    }

    private static String trim(String value, int max) {
        if (value == null) {
            return null;
        }
        String t = value.trim();
        return t.length() > max ? t.substring(0, max) : t;
    }

    private static String describe(Product product, String batch, String serial) {
        String base = product.getCode() != null ? product.getCode() : "product " + product.getId();
        if (serial != null) return base + " serial " + serial;
        if (batch != null) return base + " batch " + batch;
        return base;
    }
}
