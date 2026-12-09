package com.billbull.backend.purchase.lpo;

import com.billbull.backend.common.tax.PurchaseTaxResolutionService;
import com.billbull.backend.inventory.product.*;
import com.billbull.backend.inventory.warehouse.Warehouse;
import com.billbull.backend.inventory.warehouse.WarehouseRepository;
import com.billbull.backend.purchase.grn.GrnRepository;
import com.billbull.backend.purchase.stockmovement.StockMovementRepository;
import com.billbull.backend.purchase.vendor.Vendor;
import com.billbull.backend.settings.branch.Branch;
import com.billbull.backend.settings.branch.BranchAccessService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class LpoSuggestionServiceTest {

    @Mock ProductInventoryPolicyRepository policyRepo;
    @Mock StockMovementRepository stockRepo;
    @Mock WarehouseRepository warehouseRepo;
    @Mock LpoItemRepository lpoItemRepo;
    @Mock GrnRepository grnRepo;
    @Mock ProductPackingRepository packingRepo;
    @Mock ProductPricingRepository pricingRepo;
    @Mock ProductTaxRepository taxRepo;
    @Mock PurchaseTaxResolutionService taxResolution;
    @Mock BranchAccessService branchAccessService;

    @InjectMocks LpoSuggestionService service;

    private final List<Object[]> stock = new ArrayList<>();
    private final List<Object[]> openLines = new ArrayList<>();
    private final List<Object[]> received = new ArrayList<>();
    private final List<Object[]> lastVendors = new ArrayList<>();

    @BeforeEach
    void setUp() {
        when(branchAccessService.currentListScope()).thenReturn(new BranchAccessService.ListScope(false, Set.of(1L)));
        when(warehouseRepo.findAll()).thenReturn(List.of(warehouse(10L, 1L), warehouse(20L, 2L)));
        when(stockRepo.findAllStockGroupedByProductAndWarehouse()).thenReturn(stock);
        when(lpoItemRepo.findOpenOrderLines(anyList(), anyList(), anyBoolean(), any())).thenReturn(openLines);
        when(grnRepo.sumAcceptedQtyByLpoAndProduct(any())).thenReturn(received);
        when(lpoItemRepo.findLastVendorsForProducts(anyList())).thenReturn(lastVendors);
        when(packingRepo.findByProductIdIn(anyList())).thenReturn(List.of());
        when(pricingRepo.findByProductIdIn(anyList())).thenReturn(List.of());
        when(taxRepo.findByProductIdIn(anyList())).thenReturn(List.of());
        when(taxResolution.resolvePurchaseTaxRate(any(), any())).thenReturn(BigDecimal.valueOf(5));
    }

    // ---------------------------------------------------------------- plan()

    @Test
    void planSkipsProductsAboveTrigger() {
        assertThat(LpoSuggestionService.plan(policy(product(1L), 10, null, null, null, null),
                BigDecimal.valueOf(11), BigDecimal.ZERO)).isNull();
    }

    @Test
    void planFillsUpToMaxStock() {
        var plan = LpoSuggestionService.plan(policy(product(1L), 10, null, 50, null, null),
                BigDecimal.valueOf(4), BigDecimal.ZERO);
        assertThat(plan.quantity()).isEqualTo(46);
        assertThat(plan.urgency()).isEqualTo("High");
        assertThat(plan.reason()).isEqualTo("Below reorder level");
    }

    @Test
    void planUsesReorderQtyAsFloorAndMinStockAsFallbackTrigger() {
        var plan = LpoSuggestionService.plan(policy(product(1L), null, 8, null, 24, null),
                BigDecimal.valueOf(6), BigDecimal.ZERO);
        assertThat(plan.quantity()).isEqualTo(24);
        assertThat(plan.urgency()).isEqualTo("Normal");
        assertThat(plan.reason()).isEqualTo("Below min stock");
    }

    @Test
    void planCountsStockOnOrder() {
        // 2 on hand + 5 on order = 7 <= 10 → still reorder, but only up to max 20 → 13
        var plan = LpoSuggestionService.plan(policy(product(1L), 10, null, 20, null, null),
                BigDecimal.valueOf(2), BigDecimal.valueOf(5));
        assertThat(plan.quantity()).isEqualTo(13);
        // 2 on hand + 9 on order = 11 > 10 → nothing
        assertThat(LpoSuggestionService.plan(policy(product(1L), 10, null, 20, null, null),
                BigDecimal.valueOf(2), BigDecimal.valueOf(9))).isNull();
    }

    @Test
    void planOutOfStockIsCriticalAndNeverZeroQty() {
        var plan = LpoSuggestionService.plan(policy(product(1L), 10, null, null, null, null),
                BigDecimal.ZERO, BigDecimal.valueOf(10));
        assertThat(plan.urgency()).isEqualTo("Critical");
        assertThat(plan.quantity()).isEqualTo(10);
    }

    // -------------------------------------------------------- getSuggestions()

    @Test
    void groupsLowProductsByVendorWithinBranchScope() {
        Vendor acme = vendor(7L, "Acme", "V-7");
        Product a = product(1L), b = product(2L), c = product(3L), d = product(4L);
        when(policyRepo.findReorderCandidates()).thenReturn(List.of(
                policy(a, 10, null, 30, null, acme),
                policy(b, 5, null, null, 12, acme),
                policy(c, 10, null, null, null, null),   // vendor from last LPO
                policy(d, 10, null, null, null, acme))); // well stocked
        stock.add(new Object[]{1L, 10L, 3L});
        stock.add(new Object[]{1L, 20L, 100L});               // other branch: ignored
        stock.add(new Object[]{2L, 10L, 5L});
        stock.add(new Object[]{4L, 10L, 50L});
        lastVendors.add(new Object[]{3L, 9L, "Beta Traders", "V-9"});
        lastVendors.add(new Object[]{3L, 7L, "Acme", "V-7"});  // older, ignored

        List<LpoSuggestionResponse> out = service.getSuggestions();

        assertThat(out).hasSize(2);
        LpoSuggestionResponse beta = out.get(0);               // product 3 has no stock → Critical first
        assertThat(beta.vendor()).isEqualTo("Beta Traders");
        assertThat(beta.urgency()).isEqualTo("Critical");
        assertThat(beta.lines()).extracting(LpoSuggestionResponse.Line::productId).containsExactly(3L);

        LpoSuggestionResponse acmeCard = out.get(1);
        assertThat(acmeCard.id()).isEqualTo("SUG-V7");
        assertThat(acmeCard.vendorId()).isEqualTo(7L);
        assertThat(acmeCard.items()).isEqualTo(2);
        assertThat(acmeCard.lines()).extracting(LpoSuggestionResponse.Line::productId).containsExactly(1L, 2L);
        assertThat(acmeCard.lines().get(0).quantity()).isEqualTo(27);   // 30 - 3
        assertThat(acmeCard.lines().get(1).quantity()).isEqualTo(12);   // reorderQty floor
        assertThat(acmeCard.lines().get(0).purchaseTax()).isEqualByComparingTo("5");
    }

    @Test
    void openLpoNetOfReceivedGrnSuppressesSuggestion() {
        Product a = product(1L);
        when(policyRepo.findReorderCandidates()).thenReturn(List.of(policy(a, 10, null, null, null, null)));
        stock.add(new Object[]{1L, 10L, 2L});
        openLines.add(new Object[]{1L, 100L, 20, "PCS"});

        assertThat(service.getSuggestions()).isEmpty();

        // 18 of the 20 already received → only 2 still on order → 4 <= 10, suggest again
        received.add(new Object[]{100L, 1L, 18L});
        assertThat(service.getSuggestions()).hasSize(1);
    }

    // -------------------------------------------------------------- fixtures

    private static Product product(Long id) {
        Product p = new Product();
        p.setId(id);
        p.setCode("P" + id);
        p.setName("Product " + id);
        return p;
    }

    private static ProductInventoryPolicy policy(Product p, Integer reorderLevel, Integer minStock, Integer maxStock,
                                                 Integer reorderQty, Vendor vendor) {
        ProductInventoryPolicy pi = new ProductInventoryPolicy();
        pi.setProduct(p);
        pi.setReorderLevel(reorderLevel);
        pi.setMinStock(minStock);
        pi.setMaxStock(maxStock);
        pi.setReorderQty(reorderQty);
        pi.setDefaultVendor(vendor);
        return pi;
    }

    private static Vendor vendor(Long id, String name, String code) {
        Vendor v = new Vendor();
        v.setId(id);
        v.setName(name);
        v.setCode(code);
        return v;
    }

    private static Warehouse warehouse(Long id, Long branchId) {
        Branch b = new Branch();
        b.setId(branchId);
        Warehouse w = new Warehouse();
        w.setId(id);
        w.setName("WH" + id);
        w.setBranch(b);
        return w;
    }
}
