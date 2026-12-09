package com.billbull.backend.inventory.product;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;

import org.springframework.cache.annotation.CacheEvict;
import org.springframework.cache.annotation.Caching;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

import com.billbull.backend.inventory.scope.InventoryBranchScopeResolver;
import com.billbull.backend.inventory.warehouse.Bin;
import com.billbull.backend.inventory.warehouse.BinRepository;
import com.billbull.backend.inventory.warehouse.BinStockService;
import com.billbull.backend.inventory.warehouse.Warehouse;
import com.billbull.backend.inventory.warehouse.WarehouseRepository;
import com.billbull.backend.purchase.stockmovement.StockMovement;
import com.billbull.backend.purchase.stockmovement.StockMovementRepository;
import com.billbull.backend.purchase.stockmovement.StockMovementService;
import com.billbull.backend.purchase.stockmovement.StockSourceType;
import com.billbull.backend.security.AuditLogService;
import com.billbull.backend.settings.branch.BranchAccessService;

/**
 * Opening stock for a newly created product (Products page Quick Create).
 *
 * Stock only exists as rows in the stock_movements ledger, so this posts one OPENING_STOCK
 * movement into the chosen warehouse/bin, exactly like a positive Stock Take line: valued at the
 * product's cost, no journal entry (Stock Take approval posts none for gains either). The product
 * create and the movement share one transaction, so a refused opening stock leaves no product.
 *
 * Guards: the caller needs Approve on inventory.stock (checked in ProductController, the same
 * permission that approves a Stock Take); the warehouse must be in the user's branch scope; a
 * warehouse with bins needs a bin of that warehouse with room; batch/serial/expiry products are
 * refused because their stock needs batch or serial identities, which only Stock Taking/GRN record.
 */
@Service
public class ProductOpeningStockService {

    static final BigDecimal MAX_QUANTITY = new BigDecimal("1000000");

    private final ProductService productService;
    private final StockMovementRepository stockMovementRepo;
    private final StockMovementService stockMovementService;
    private final WarehouseRepository warehouseRepo;
    private final BinRepository binRepo;
    private final BinStockService binStockService;
    private final InventoryBranchScopeResolver branchScopeResolver;
    private final BranchAccessService branchAccessService;
    private final AuditLogService auditLogService;

    public ProductOpeningStockService(ProductService productService,
            StockMovementRepository stockMovementRepo,
            StockMovementService stockMovementService,
            WarehouseRepository warehouseRepo,
            BinRepository binRepo,
            BinStockService binStockService,
            InventoryBranchScopeResolver branchScopeResolver,
            BranchAccessService branchAccessService,
            AuditLogService auditLogService) {
        this.productService = productService;
        this.stockMovementRepo = stockMovementRepo;
        this.stockMovementService = stockMovementService;
        this.warehouseRepo = warehouseRepo;
        this.binRepo = binRepo;
        this.binStockService = binStockService;
        this.branchScopeResolver = branchScopeResolver;
        this.branchAccessService = branchAccessService;
        this.auditLogService = auditLogService;
    }

    /** Resolved, validated target for the movement. */
    record Target(Long warehouseId, Long binId, Long zoneId, Long locatorId, BigDecimal quantity) {}

    @Transactional
    @Caching(evict = {
        @CacheEvict(value = "stockAvailability", allEntries = true),
        @CacheEvict(value = "productList", allEntries = true)
    })
    public ProductAggregateResponse createWithOpeningStock(ProductAggregateRequest req, MultipartFile file) {
        ProductOpeningStockRequest opening = req.getOpeningStock();
        if (opening == null || !opening.hasQuantity()) {
            return productService.create(req, file);
        }
        // Validate before creating, so a bad request never stores an image or burns a code.
        Product requested = req.getProduct();
        if (requested == null) {
            throw new IllegalArgumentException("Product details are required");
        }
        assertTrackingAllowsOpeningStock(requested);
        Target target = resolveTarget(opening);

        ProductAggregateResponse created = productService.create(req, file);
        post(created, target);
        return created;
    }

    void assertTrackingAllowsOpeningStock(Product product) {
        if (product.isBatch() || product.isSerial() || product.isExpiryEnabled()) {
            throw new IllegalArgumentException(
                    "Opening stock for batch, serial or expiry-tracked products must be entered through "
                            + "Stock Taking, which records the batch or serial numbers.");
        }
    }

    Target resolveTarget(ProductOpeningStockRequest opening) {
        BigDecimal qty = opening.getQuantity();
        if (qty.signum() < 0) {
            throw new IllegalArgumentException("Opening stock cannot be negative");
        }
        if (qty.stripTrailingZeros().scale() > 3) {
            throw new IllegalArgumentException("Opening stock allows at most 3 decimal places");
        }
        if (qty.compareTo(MAX_QUANTITY) > 0) {
            throw new IllegalArgumentException("Opening stock cannot exceed " + MAX_QUANTITY.toPlainString());
        }

        Long warehouseId = opening.getWarehouseId();
        if (warehouseId == null) {
            throw new IllegalArgumentException("Choose the warehouse that holds the opening stock");
        }
        Warehouse warehouse = warehouseRepo.findById(warehouseId)
                .filter(Warehouse::isActive)
                .orElseThrow(() -> new IllegalArgumentException("Warehouse not found or inactive"));

        if (branchScopeResolver.shouldScope()) {
            Long warehouseBranchId = stockMovementService.resolveBranchIdForWarehouse(warehouse.getId());
            branchAccessService.assertTransactionBranchAccessible(warehouseBranchId, "Opening stock warehouse");
        }

        Long binId = opening.getBinId();
        if (binId == null) {
            Long binCount = binRepo.countByWarehouseId(warehouse.getId());
            if (binCount != null && binCount > 0) {
                throw new IllegalArgumentException(
                        "This warehouse has bins: choose the bin that holds the opening stock");
            }
            return new Target(warehouse.getId(), null, null, null, qty);
        }

        Bin bin = binRepo.findByIdEager(binId)
                .filter(Bin::isActive)
                .orElseThrow(() -> new IllegalArgumentException("Bin not found or inactive"));
        Long binWarehouseId = bin.getLocator() != null && bin.getLocator().getZone() != null
                && bin.getLocator().getZone().getWarehouse() != null
                ? bin.getLocator().getZone().getWarehouse().getId() : null;
        if (!warehouse.getId().equals(binWarehouseId)) {
            throw new IllegalArgumentException("The chosen bin is not in the chosen warehouse");
        }
        binStockService.validateBinCapacity(bin.getId(), qty.setScale(0, RoundingMode.CEILING).intValueExact());
        return new Target(warehouse.getId(), bin.getId(),
                bin.getLocator().getZone().getId(), bin.getLocator().getId(), qty);
    }

    void post(ProductAggregateResponse created, Target target) {
        Product product = created.getProduct();
        Long productId = product.getId();
        if (stockMovementRepo.existsBySourceTypeAndSourceIdAndProductId(
                StockSourceType.OPENING_STOCK, productId, productId)) {
            throw new IllegalStateException("Opening stock was already posted for this product");
        }

        StockMovement sm = new StockMovement();
        sm.setSourceType(StockSourceType.OPENING_STOCK);
        sm.setSourceId(productId);
        sm.setProductId(productId);
        sm.setWarehouseId(target.warehouseId());
        sm.setBinId(target.binId());
        sm.setZoneId(target.zoneId());
        sm.setLocatorId(target.locatorId());
        sm.setQuantity(target.quantity());
        sm.setReferenceNo("OPEN-" + product.getCode());
        sm.setMovementDate(LocalDate.now());
        // Valued like a Stock Take gain: at the product's cost, or unvalued when no cost is set.
        BigDecimal cost = created.getPricing() != null ? created.getPricing().getCost() : null;
        if (cost != null && cost.signum() > 0) {
            sm.setUnitCost(cost);
        }
        stockMovementService.stampBranch(sm);
        stockMovementRepo.save(sm);

        auditLogService.logDomainEvent("PRODUCT", String.valueOf(productId), "OPENING_STOCK",
                "qty=" + target.quantity().toPlainString() + " warehouse=" + target.warehouseId()
                        + (target.binId() != null ? " bin=" + target.binId() : "")
                        + (sm.getUnitCost() != null ? " unitCost=" + sm.getUnitCost().toPlainString() : ""));
    }
}
