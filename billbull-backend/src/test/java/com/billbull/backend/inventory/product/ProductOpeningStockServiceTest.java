package com.billbull.backend.inventory.product;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.math.BigDecimal;
import java.util.Optional;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import com.billbull.backend.inventory.scope.InventoryBranchScopeResolver;
import com.billbull.backend.inventory.warehouse.Bin;
import com.billbull.backend.inventory.warehouse.BinRepository;
import com.billbull.backend.inventory.warehouse.BinStockService;
import com.billbull.backend.inventory.warehouse.Locator;
import com.billbull.backend.inventory.warehouse.Warehouse;
import com.billbull.backend.inventory.warehouse.WarehouseRepository;
import com.billbull.backend.inventory.warehouse.Zone;
import com.billbull.backend.purchase.stockmovement.StockMovement;
import com.billbull.backend.purchase.stockmovement.StockMovementRepository;
import com.billbull.backend.purchase.stockmovement.StockMovementService;
import com.billbull.backend.purchase.stockmovement.StockSourceType;
import com.billbull.backend.security.AuditLogService;
import com.billbull.backend.settings.branch.BranchAccessService;

@ExtendWith(MockitoExtension.class)
class ProductOpeningStockServiceTest {

    @Mock ProductService productService;
    @Mock StockMovementRepository stockMovementRepo;
    @Mock StockMovementService stockMovementService;
    @Mock WarehouseRepository warehouseRepo;
    @Mock BinRepository binRepo;
    @Mock BinStockService binStockService;
    @Mock InventoryBranchScopeResolver branchScopeResolver;
    @Mock BranchAccessService branchAccessService;
    @Mock AuditLogService auditLogService;
    @InjectMocks ProductOpeningStockService service;

    @Test
    void withoutOpeningStockItOnlyCreatesTheProduct() {
        ProductAggregateRequest req = request(product(false), null);
        ProductAggregateResponse created = created(50L, "10");
        when(productService.create(req, null)).thenReturn(created);

        assertThat(service.createWithOpeningStock(req, null)).isSameAs(created);
        verify(stockMovementRepo, never()).save(any());
    }

    @Test
    void postsOneOpeningMovementIntoTheBinAtProductCost() {
        Warehouse wh = warehouse(3L);
        Bin bin = bin(77L, wh);
        when(warehouseRepo.findById(3L)).thenReturn(Optional.of(wh));
        when(binRepo.findByIdEager(77L)).thenReturn(Optional.of(bin));
        ProductAggregateRequest req = request(product(false), opening(3L, 77L, "12.5"));
        when(productService.create(req, null)).thenReturn(created(50L, "10"));

        service.createWithOpeningStock(req, null);

        verify(binStockService).validateBinCapacity(77L, 13);
        ArgumentCaptor<StockMovement> sm = ArgumentCaptor.forClass(StockMovement.class);
        verify(stockMovementRepo).save(sm.capture());
        StockMovement m = sm.getValue();
        assertThat(m.getSourceType()).isEqualTo(StockSourceType.OPENING_STOCK);
        assertThat(m.getSourceId()).isEqualTo(50L);
        assertThat(m.getProductId()).isEqualTo(50L);
        assertThat(m.getWarehouseId()).isEqualTo(3L);
        assertThat(m.getBinId()).isEqualTo(77L);
        assertThat(m.getLocatorId()).isEqualTo(bin.getLocator().getId());
        assertThat(m.getZoneId()).isEqualTo(bin.getLocator().getZone().getId());
        assertThat(m.getQuantity()).isEqualByComparingTo("12.5");
        assertThat(m.getUnitCost()).isEqualByComparingTo("10");
        assertThat(m.getReferenceNo()).isEqualTo("OPEN-QA1");
        verify(stockMovementService).stampBranch(m);
    }

    @Test
    void zeroCostLeavesTheMovementUnvalued() {
        Warehouse wh = warehouse(3L);
        when(warehouseRepo.findById(3L)).thenReturn(Optional.of(wh));
        when(binRepo.countByWarehouseId(3L)).thenReturn(0L);
        ProductAggregateRequest req = request(product(false), opening(3L, null, "4"));
        when(productService.create(req, null)).thenReturn(created(50L, "0"));

        service.createWithOpeningStock(req, null);

        ArgumentCaptor<StockMovement> sm = ArgumentCaptor.forClass(StockMovement.class);
        verify(stockMovementRepo).save(sm.capture());
        assertThat(sm.getValue().getUnitCost()).isNull();
        assertThat(sm.getValue().getBinId()).isNull();
    }

    @Test
    void warehouseWithBinsNeedsABinAndNothingIsCreated() {
        when(warehouseRepo.findById(3L)).thenReturn(Optional.of(warehouse(3L)));
        when(binRepo.countByWarehouseId(3L)).thenReturn(4L);

        assertThatThrownBy(() -> service.createWithOpeningStock(request(product(false), opening(3L, null, "5")), null))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("choose the bin");
        verify(productService, never()).create(any(), any());
    }

    @Test
    void binFromAnotherWarehouseIsRefused() {
        when(warehouseRepo.findById(3L)).thenReturn(Optional.of(warehouse(3L)));
        when(binRepo.findByIdEager(77L)).thenReturn(Optional.of(bin(77L, warehouse(9L))));

        assertThatThrownBy(() -> service.createWithOpeningStock(request(product(false), opening(3L, 77L, "5")), null))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("not in the chosen warehouse");
        verify(productService, never()).create(any(), any());
        verify(binStockService, never()).validateBinCapacity(anyLong(), anyInt());
    }

    @Test
    void batchTrackedProductsMustUseStockTaking() {
        assertThatThrownBy(() -> service.createWithOpeningStock(request(product(true), opening(3L, null, "5")), null))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("Stock Taking");
        verify(productService, never()).create(any(), any());
    }

    @Test
    void negativeOrOverPreciseQuantitiesAreRefused() {
        assertThatThrownBy(() -> service.createWithOpeningStock(request(product(false), opening(3L, null, "-1")), null))
                .hasMessageContaining("negative");
        assertThatThrownBy(() -> service.createWithOpeningStock(request(product(false), opening(3L, null, "1.2345")), null))
                .hasMessageContaining("3 decimal");
        verify(productService, never()).create(any(), any());
    }

    @Test
    void outOfScopeWarehouseIsRefusedBeforeCreate() {
        when(warehouseRepo.findById(3L)).thenReturn(Optional.of(warehouse(3L)));
        when(branchScopeResolver.shouldScope()).thenReturn(true);
        when(stockMovementService.resolveBranchIdForWarehouse(3L)).thenReturn(2L);
        org.mockito.Mockito.doThrow(new IllegalStateException("branch not accessible"))
                .when(branchAccessService).assertTransactionBranchAccessible(2L, "Opening stock warehouse");

        assertThatThrownBy(() -> service.createWithOpeningStock(request(product(false), opening(3L, null, "5")), null))
                .hasMessageContaining("branch not accessible");
        verify(productService, never()).create(any(), any());
    }

    // ── fixtures ──────────────────────────────────────────────────────────────

    private static ProductAggregateRequest request(Product product, ProductOpeningStockRequest opening) {
        ProductAggregateRequest req = new ProductAggregateRequest();
        req.setProduct(product);
        req.setOpeningStock(opening);
        return req;
    }

    private static Product product(boolean batch) {
        Product p = new Product();
        p.setCode("QA1");
        p.setBatch(batch);
        return p;
    }

    private static ProductOpeningStockRequest opening(Long warehouseId, Long binId, String qty) {
        ProductOpeningStockRequest o = new ProductOpeningStockRequest();
        o.setWarehouseId(warehouseId);
        o.setBinId(binId);
        o.setQuantity(new BigDecimal(qty));
        return o;
    }

    private static ProductAggregateResponse created(Long id, String cost) {
        Product p = new Product();
        p.setId(id);
        p.setCode("QA1");
        ProductPricing pricing = new ProductPricing();
        pricing.setCost(new BigDecimal(cost));
        ProductAggregateResponse res = new ProductAggregateResponse();
        res.setProduct(p);
        res.setPricing(pricing);
        return res;
    }

    private static Warehouse warehouse(Long id) {
        Warehouse w = new Warehouse();
        w.setId(id);
        w.setActive(true);
        return w;
    }

    private static Bin bin(Long id, Warehouse warehouse) {
        Zone zone = new Zone();
        zone.setId(id + 1000);
        zone.setWarehouse(warehouse);
        Locator locator = new Locator();
        locator.setId(id + 2000);
        locator.setZone(zone);
        Bin bin = new Bin();
        bin.setId(id);
        bin.setCode("B" + id);
        bin.setLocator(locator);
        bin.setActive(true);
        return bin;
    }
}
