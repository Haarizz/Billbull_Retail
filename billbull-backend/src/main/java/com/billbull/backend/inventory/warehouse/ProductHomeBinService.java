package com.billbull.backend.inventory.warehouse;

import java.util.List;
import java.util.Objects;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.billbull.backend.inventory.product.Product;
import com.billbull.backend.inventory.product.ProductInventoryPolicy;
import com.billbull.backend.inventory.product.ProductInventoryPolicyRepository;
import com.billbull.backend.inventory.product.ProductRepository;
import com.billbull.backend.settings.branch.BranchAccessService;

/**
 * A product's home bin per warehouse (product_home_bins). The product form's single
 * warehouse/zone/locator/bin stays the "primary" home location and is kept in step: setting the
 * home bin in the primary warehouse (or when there is no primary yet) also updates the form's
 * fields, so the product screen and the resolver never disagree.
 */
@Service
public class ProductHomeBinService {

    public record HomeBinView(Long warehouseId, String warehouseName, Long binId, String binLabel, boolean primary) {
    }

    private final ProductHomeBinRepository repository;
    private final ProductRepository productRepository;
    private final ProductInventoryPolicyRepository policyRepository;
    private final WarehouseRepository warehouseRepository;
    private final ReceivingLocationService receivingLocationService;
    private final BranchAccessService branchAccessService;

    public ProductHomeBinService(
            ProductHomeBinRepository repository,
            ProductRepository productRepository,
            ProductInventoryPolicyRepository policyRepository,
            WarehouseRepository warehouseRepository,
            ReceivingLocationService receivingLocationService,
            BranchAccessService branchAccessService) {
        this.repository = repository;
        this.productRepository = productRepository;
        this.policyRepository = policyRepository;
        this.warehouseRepository = warehouseRepository;
        this.receivingLocationService = receivingLocationService;
        this.branchAccessService = branchAccessService;
    }

    /** productId → home bin id in one warehouse, for the products that have one there. */
    @Transactional(readOnly = true)
    public java.util.Map<Long, Long> homeBinIds(java.util.Collection<Long> productIds, Long warehouseId) {
        java.util.Map<Long, Long> out = new java.util.HashMap<>();
        if (warehouseId == null || productIds == null || productIds.isEmpty()) return out;
        for (Object[] row : repository.findBinIdsForProductsInWarehouse(productIds, warehouseId)) {
            out.putIfAbsent((Long) row[0], (Long) row[1]);
        }
        return out;
    }

    @Transactional(readOnly = true)
    public List<HomeBinView> list(Long productId) {
        Product product = requireProduct(productId);
        Bin primary = product.getInventory() != null ? product.getInventory().getBin() : null;
        return repository.findAllForProduct(productId).stream()
                .map(h -> new HomeBinView(
                        h.getWarehouse().getId(), h.getWarehouse().getName(),
                        h.getBin().getId(), label(h.getBin()),
                        primary != null && Objects.equals(primary.getId(), h.getBin().getId())))
                .toList();
    }

    /** Set (binId != null) or clear (binId == null) the product's home bin in one warehouse. */
    @Transactional
    public List<HomeBinView> set(Long productId, Long warehouseId, Long binId) {
        Product product = requireProduct(productId);
        Warehouse warehouse = warehouseRepository.findById(warehouseId)
                .orElseThrow(() -> new IllegalArgumentException("Warehouse not found: " + warehouseId));
        if (warehouse.getBranch() != null) {
            branchAccessService.assertTransactionBranchAccessible(warehouse.getBranch().getId(), "Warehouse");
        }
        Bin bin = binId != null
                ? receivingLocationService.requireBinInWarehouse(binId, warehouse, "Home bin")
                : null;
        apply(product, warehouse, bin);
        return list(productId);
    }

    /**
     * Upsert/delete the row for {@code warehouse} and mirror it onto the product form's primary
     * home location when that location is empty or already in this warehouse.
     */
    @Transactional
    public void apply(Product product, Warehouse warehouse, Bin bin) {
        if (bin != null && warehouse.getReceivingBin() != null
                && Objects.equals(warehouse.getReceivingBin().getId(), bin.getId())) {
            throw new IllegalArgumentException("The Receiving area cannot be a product's home bin");
        }
        ProductHomeBin row = repository.findByProductIdAndWarehouse_Id(product.getId(), warehouse.getId()).orElse(null);
        if (bin == null) {
            if (row != null) {
                repository.delete(row);
            }
        } else {
            if (row == null) {
                row = new ProductHomeBin();
                row.setProductId(product.getId());
                row.setWarehouse(warehouse);
            }
            row.setBin(bin);
            repository.save(row);
        }

        ProductInventoryPolicy policy = product.getInventory();
        if (policy == null) {
            return;
        }
        Bin primary = policy.getBin();
        boolean primaryIsHere = primary != null && receivingLocationService.belongsTo(primary, warehouse);
        if (bin != null && (primary == null || primaryIsHere)) {
            policy.setWarehouse(warehouse);
            policy.setZone(bin.getLocator() != null ? bin.getLocator().getZone() : null);
            policy.setLocator(bin.getLocator());
            policy.setBin(bin);
            policyRepository.save(policy);
        } else if (bin == null && primaryIsHere) {
            policy.setZone(null);
            policy.setLocator(null);
            policy.setBin(null);
            policyRepository.save(policy);
        }
    }

    /**
     * Called after the product form saves its primary home location: record it as the home bin
     * of its warehouse, and drop the row that held the previous primary bin if the user cleared
     * or moved it (rows for other warehouses, managed separately, are left alone).
     */
    @Transactional
    public void syncPrimary(Product product, Bin previousBin, Bin newBin) {
        if (product == null || product.getId() == null) {
            return;
        }
        if (previousBin != null && (newBin == null || !Objects.equals(previousBin.getId(), newBin.getId()))) {
            Warehouse previousWarehouse = warehouseOf(previousBin);
            if (previousWarehouse != null) {
                repository.findByProductIdAndWarehouse_Id(product.getId(), previousWarehouse.getId())
                        .filter(r -> Objects.equals(r.getBin().getId(), previousBin.getId()))
                        .ifPresent(repository::delete);
            }
        }
        Warehouse warehouse = warehouseOf(newBin);
        if (newBin == null || warehouse == null) {
            return;
        }
        ProductHomeBin row = repository.findByProductIdAndWarehouse_Id(product.getId(), warehouse.getId())
                .orElseGet(() -> {
                    ProductHomeBin r = new ProductHomeBin();
                    r.setProductId(product.getId());
                    r.setWarehouse(warehouse);
                    return r;
                });
        row.setBin(newBin);
        repository.save(row);
    }

    private static Warehouse warehouseOf(Bin bin) {
        return bin != null && bin.getLocator() != null && bin.getLocator().getZone() != null
                ? bin.getLocator().getZone().getWarehouse()
                : null;
    }

    private Product requireProduct(Long productId) {
        return productRepository.findById(productId)
                .orElseThrow(() -> new IllegalArgumentException("Product not found: " + productId));
    }

    private static String label(Bin bin) {
        String zone = ReceivingLocationService.zoneName(bin);
        String locator = ReceivingLocationService.locatorName(bin);
        StringBuilder sb = new StringBuilder();
        if (zone != null) sb.append(zone).append(" / ");
        if (locator != null) sb.append(locator).append(" / ");
        sb.append(bin.getName() != null ? bin.getName() : bin.getCode());
        return sb.toString();
    }
}
