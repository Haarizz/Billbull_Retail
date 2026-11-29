package com.billbull.backend.inventory.warehouse;

import java.util.Objects;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.billbull.backend.inventory.product.Product;
import com.billbull.backend.inventory.product.ProductInventoryPolicy;
import com.billbull.backend.inventory.settings.InventorySettingsService;

/**
 * Decides which bin a received purchase line lands in, according to the warehouse's
 * {@link LocationControlMode}. Every receiving flow that honours location control resolves
 * through {@link #resolve} so the rules live in one place.
 *
 * <p>BIN_MANAGED order: bin picked on the line → product home bin in this warehouse →
 * document header bin → the warehouse's system RECEIVING bin.
 */
@Service
public class ReceivingLocationService {

    static final String RECEIVING_ZONE_CODE = "RECEIVING";
    static final String RECEIVING_LOCATOR_CODE = "RCV";
    static final String RECEIVING_TYPE = "Receiving";

    private final WarehouseRepository warehouseRepository;
    private final ZoneRepository zoneRepository;
    private final LocatorRepository locatorRepository;
    private final BinRepository binRepository;
    private final InventorySettingsService inventorySettingsService;
    private final com.billbull.backend.inventory.product.ProductRepository productRepository;
    private final ProductHomeBinRepository homeBinRepository;

    public ReceivingLocationService(
            WarehouseRepository warehouseRepository,
            ZoneRepository zoneRepository,
            LocatorRepository locatorRepository,
            BinRepository binRepository,
            InventorySettingsService inventorySettingsService,
            com.billbull.backend.inventory.product.ProductRepository productRepository,
            ProductHomeBinRepository homeBinRepository) {
        this.warehouseRepository = warehouseRepository;
        this.zoneRepository = zoneRepository;
        this.locatorRepository = locatorRepository;
        this.binRepository = binRepository;
        this.inventorySettingsService = inventorySettingsService;
        this.productRepository = productRepository;
        this.homeBinRepository = homeBinRepository;
    }

    /** The resolved bin (null when the warehouse does not use bins) and why it was chosen. */
    public record ResolvedLocation(Bin bin, LineLocationSource source) {
        public Long binId() {
            return bin != null ? bin.getId() : null;
        }

        public Long locatorId() {
            return bin != null && bin.getLocator() != null ? bin.getLocator().getId() : null;
        }

        public Long zoneId() {
            return bin != null && bin.getLocator() != null && bin.getLocator().getZone() != null
                    ? bin.getLocator().getZone().getId()
                    : null;
        }
    }

    /* ================= MODE ================= */

    /** The warehouse's own mode, else the tenant default; never null. */
    @Transactional(readOnly = true)
    public LocationControlMode effectiveMode(Warehouse warehouse) {
        if (warehouse != null && warehouse.getLocationControl() != null) {
            return warehouse.getLocationControl();
        }
        return inventorySettingsService.getDefaultLocationControl();
    }

    /* ================= RESOLUTION ================= */

    /**
     * Resolve one line.
     *
     * @param manualBin        bin picked on the line (already validated), or null for "automatic"
     * @param headerBin        bin on the document header, or null
     * @param createReceiving  true when posting stock: creates the RECEIVING bin if it is needed
     *                         and missing. False for previews, which never write; the result then
     *                         carries source RECEIVING with a null bin if none exists yet.
     */
    public ResolvedLocation resolve(
            LocationControlMode mode,
            Warehouse warehouse,
            Bin manualBin,
            Product product,
            Bin headerBin,
            boolean createReceiving) {
        if (mode == null) {
            mode = effectiveMode(warehouse);
        }
        switch (mode) {
            case WAREHOUSE_ONLY:
                return new ResolvedLocation(null, LineLocationSource.NONE);
            case BIN_DIRECT:
                if (manualBin != null) {
                    return new ResolvedLocation(manualBin, LineLocationSource.MANUAL);
                }
                return new ResolvedLocation(headerBin, LineLocationSource.HEADER);
            case BIN_MANAGED:
            default:
                if (manualBin != null) {
                    return new ResolvedLocation(manualBin, LineLocationSource.MANUAL);
                }
                Bin home = homeBinFor(product, warehouse);
                if (home != null) {
                    return new ResolvedLocation(home, LineLocationSource.HOME_BIN);
                }
                if (headerBin != null) {
                    return new ResolvedLocation(headerBin, LineLocationSource.HEADER);
                }
                Bin receiving = createReceiving
                        ? getOrCreateReceivingBin(warehouse)
                        : warehouse != null ? warehouse.getReceivingBin() : null;
                return new ResolvedLocation(receiving, LineLocationSource.RECEIVING);
        }
    }

    /**
     * The product's home bin (Product → Inventory &amp; Tracking) if it is an active bin of this
     * warehouse. The bin's own parent chain decides the warehouse; the product's separately
     * stored warehouse/zone/locator fields are not trusted to agree with it.
     */
    public Bin homeBinFor(Product product, Warehouse warehouse) {
        if (product == null || warehouse == null) {
            return null;
        }
        // 1. The product's home bin for this warehouse (product_home_bins, Phase 3).
        if (product.getId() != null && warehouse.getId() != null) {
            Bin perWarehouse = homeBinRepository.findByProductIdAndWarehouse_Id(product.getId(), warehouse.getId())
                    .map(ProductHomeBin::getBin)
                    .orElse(null);
            if (perWarehouse != null && isActive(perWarehouse) && belongsTo(perWarehouse, warehouse)) {
                return perWarehouse;
            }
        }
        // 2. The single home location on the product form, if it is in this warehouse.
        ProductInventoryPolicy policy = product.getInventory();
        Bin bin = policy != null ? policy.getBin() : null;
        if (bin == null || !isActive(bin) || !belongsTo(bin, warehouse)) {
            return null;
        }
        return bin;
    }

    /** Load a bin chosen by the user and check it is an active bin of this warehouse. */
    @Transactional(readOnly = true)
    public Bin requireBinInWarehouse(Long binId, Warehouse warehouse, String context) {
        if (binId == null) {
            return null;
        }
        Bin bin = binRepository.findByIdEager(binId)
                .orElseThrow(() -> new IllegalArgumentException(context + ": bin " + binId + " not found"));
        if (!belongsTo(bin, warehouse)) {
            throw new IllegalArgumentException(context + ": bin " + bin.getCode()
                    + " is not in warehouse " + (warehouse != null ? warehouse.getName() : "(none)"));
        }
        if (!isActive(bin)) {
            throw new IllegalArgumentException(context + ": bin " + bin.getCode() + " is inactive");
        }
        return bin;
    }

    public boolean belongsTo(Bin bin, Warehouse warehouse) {
        if (bin == null || warehouse == null || warehouse.getId() == null) {
            return false;
        }
        Locator locator = bin.getLocator();
        Zone zone = locator != null ? locator.getZone() : null;
        Warehouse owner = zone != null ? zone.getWarehouse() : null;
        return owner != null && Objects.equals(owner.getId(), warehouse.getId());
    }

    private static boolean isActive(Bin bin) {
        return bin.getStatus() == null || "Active".equalsIgnoreCase(bin.getStatus().trim());
    }

    /* ================= PREVIEW ================= */

    /**
     * Where each line of an unsaved document would go. Read-only: never creates the RECEIVING
     * bin. A picked bin that is not an active bin of the warehouse is ignored rather than
     * rejected, since the user may be mid-way through changing the warehouse.
     */
    @Transactional(readOnly = true)
    public ReceivingLocationPreview.Response preview(ReceivingLocationPreview.Request req) {
        if (req == null || req.warehouseId() == null) {
            throw new IllegalArgumentException("warehouseId is required");
        }
        Warehouse warehouse = warehouseRepository.findById(req.warehouseId())
                .orElseThrow(() -> new IllegalArgumentException("Invalid warehouse"));
        LocationControlMode mode = effectiveMode(warehouse);
        boolean usesBins = mode != LocationControlMode.WAREHOUSE_ONLY;
        Bin headerBin = usesBins ? lenientBin(req.headerBinId(), warehouse) : null;

        java.util.List<ReceivingLocationPreview.Line> lines = new java.util.ArrayList<>();
        if (req.lines() != null) {
            for (ReceivingLocationPreview.LineRequest line : req.lines()) {
                if (line == null || (line.productId() == null && (line.itemCode() == null || line.itemCode().isBlank()))) {
                    continue;
                }
                Product product = line.productId() != null
                        ? productRepository.findById(line.productId()).orElse(null)
                        : productByCodeOrNull(line.itemCode().trim());
                Bin picked = usesBins ? lenientBin(line.binId(), warehouse) : null;
                ResolvedLocation r = resolve(mode, warehouse, picked, product, headerBin, false);
                lines.add(new ReceivingLocationPreview.Line(
                        line.key(), product != null ? product.getId() : line.productId(),
                        r.binId(), binCode(r.bin()), binName(r.bin()),
                        zoneName(r.bin()), locatorName(r.bin()), r.source().name()));
            }
        }
        return new ReceivingLocationPreview.Response(
                warehouse.getId(), mode.name(),
                warehouse.getReceivingBin() != null ? warehouse.getReceivingBin().getId() : null,
                lines);
    }

    /** A code held by two active products (one per branch) makes the lookup throw; preview then shows no home bin. */
    private Product productByCodeOrNull(String code) {
        try {
            return productRepository.findByCodeAndIsActiveTrue(code).orElse(null);
        } catch (org.springframework.dao.IncorrectResultSizeDataAccessException ex) {
            return null;
        }
    }

    private Bin lenientBin(Long binId, Warehouse warehouse) {
        if (binId == null) {
            return null;
        }
        Bin bin = binRepository.findByIdEager(binId).orElse(null);
        return bin != null && belongsTo(bin, warehouse) && isActive(bin) ? bin : null;
    }

    /* ================= LABEL HELPERS ================= */

    public static String binCode(Bin bin) {
        return bin != null ? bin.getCode() : null;
    }

    public static String binName(Bin bin) {
        return bin != null ? bin.getName() : null;
    }

    public static String locatorName(Bin bin) {
        return bin != null && bin.getLocator() != null ? bin.getLocator().getName() : null;
    }

    public static String zoneName(Bin bin) {
        return bin != null && bin.getLocator() != null && bin.getLocator().getZone() != null
                ? bin.getLocator().getZone().getName()
                : null;
    }

    public static Long locatorId(Bin bin) {
        return bin != null && bin.getLocator() != null ? bin.getLocator().getId() : null;
    }

    public static Long zoneId(Bin bin) {
        return bin != null && bin.getLocator() != null && bin.getLocator().getZone() != null
                ? bin.getLocator().getZone().getId()
                : null;
    }

    /* ================= RECEIVING BIN ================= */

    /**
     * The warehouse's system RECEIVING bin, creating zone "RECEIVING" → locator "RCV" →
     * bin "RCV-{warehouseId}" the first time it is needed. The warehouse row is locked first so
     * two receipts posting at once cannot each create one.
     */
    @Transactional
    public Bin getOrCreateReceivingBin(Warehouse warehouse) {
        if (warehouse == null || warehouse.getId() == null) {
            throw new IllegalArgumentException("A warehouse is required to find its receiving bin");
        }
        Warehouse locked = warehouseRepository.lockById(warehouse.getId())
                .orElseThrow(() -> new IllegalArgumentException("Warehouse not found: " + warehouse.getId()));

        Long existingId = warehouseRepository.findReceivingBinId(warehouse.getId());
        if (existingId != null) {
            Bin existing = binRepository.findByIdEager(existingId).orElse(null);
            if (existing != null) {
                locked.setReceivingBin(existing);
                warehouse.setReceivingBin(existing);
                return existing;
            }
        }

        Zone zone = new Zone();
        zone.setCode(uniqueZoneCode(warehouse.getId()));
        zone.setName("Receiving Area");
        zone.setDescription("System receiving area: received stock waits here until it is put away");
        zone.setZoneType(RECEIVING_TYPE);
        zone.setStatus("Active");
        zone.setWarehouse(locked);
        zone = zoneRepository.save(zone);

        Locator locator = new Locator();
        locator.setCode(RECEIVING_LOCATOR_CODE);
        locator.setName("Receiving");
        locator.setStatus("Active");
        locator.setZone(zone);
        locator = locatorRepository.save(locator);

        Bin bin = new Bin();
        // Bin codes are only unique within a locator, and some lookups search by code alone,
        // so the warehouse id keeps this one distinct across warehouses.
        bin.setCode("RCV-" + warehouse.getId());
        bin.setName("Receiving");
        bin.setBinType(RECEIVING_TYPE);
        bin.setStatus("Active");
        bin.setCapacity(null);
        bin.setLocator(locator);
        bin = binRepository.save(bin);

        locked.setReceivingBin(bin);
        warehouseRepository.save(locked);
        warehouse.setReceivingBin(bin);
        return bin;
    }

    private String uniqueZoneCode(Long warehouseId) {
        String code = RECEIVING_ZONE_CODE;
        int suffix = 2;
        while (zoneRepository.existsByCodeAndWarehouseId(code, warehouseId)) {
            code = RECEIVING_ZONE_CODE + "-" + suffix++;
        }
        return code;
    }

    /* ================= DELETE GUARDS ================= */

    public void assertBinDeletable(Long binId) {
        if (binId != null && warehouseRepository.existsByReceivingBin_Id(binId)) {
            throw new IllegalStateException(
                    "This is a warehouse's system receiving bin and cannot be deleted.");
        }
    }

    public void assertLocatorDeletable(Long locatorId) {
        if (locatorId != null && warehouseRepository.existsByReceivingBin_Locator_Id(locatorId)) {
            throw new IllegalStateException(
                    "This locator holds a warehouse's system receiving bin and cannot be deleted.");
        }
    }

    public void assertZoneDeletable(Long zoneId) {
        if (zoneId != null && warehouseRepository.existsByReceivingBin_Locator_Zone_Id(zoneId)) {
            throw new IllegalStateException(
                    "This zone holds a warehouse's system receiving bin and cannot be deleted.");
        }
    }
}
