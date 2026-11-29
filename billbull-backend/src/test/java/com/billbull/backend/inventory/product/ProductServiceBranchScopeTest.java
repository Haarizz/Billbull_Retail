package com.billbull.backend.inventory.product;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Optional;
import java.util.Set;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.Pageable;
import org.mockito.junit.jupiter.MockitoExtension;

import com.billbull.backend.inventory.brand.BrandRepository;
import com.billbull.backend.inventory.department.DepartmentRepository;
import com.billbull.backend.inventory.scope.InventoryBranchScopeResolver;
import com.billbull.backend.inventory.scope.MasterDataBranchService;
import com.billbull.backend.inventory.subdepartment.SubDepartmentRepository;
import com.billbull.backend.inventory.units.UnitRepository;
import com.billbull.backend.inventory.warehouse.BinRepository;
import com.billbull.backend.inventory.warehouse.LocatorRepository;
import com.billbull.backend.inventory.warehouse.WarehouseRepository;
import com.billbull.backend.inventory.warehouse.ZoneRepository;
import com.billbull.backend.purchase.stockmovement.StockMovementRepository;
import com.billbull.backend.security.AuditLogService;
import com.billbull.backend.security.ModulePermissionService;
import com.billbull.backend.settings.branch.BranchAccessService.ListScope;
import com.billbull.backend.settings.branch.BranchRepository;
import com.billbull.backend.user.UserRepository;

/**
 * Branch-Level Inventory Phase 6 — proves the product CATALOG IDENTITY is branch-scoped only when
 * a scope is present (toggle on + active branch) and byte-identical otherwise, and that exact
 * code/SKU resolution follows the branch-first, global-fallback precedence (mirroring Phase 9A
 * barcode resolution).
 */
@ExtendWith(MockitoExtension.class)
class ProductServiceBranchScopeTest {

    @Mock private ProductRepository productRepo;
    @Mock private ProductPricingRepository pricingRepo;
    @Mock private ProductBranchPricingRepository branchPricingRepo;
    @Mock private ProductTaxRepository taxRepo;
    @Mock private ProductInventoryPolicyRepository inventoryRepo;
    @Mock private ProductMediaRepository mediaRepo;
    @Mock private ProductPackingRepository packingRepo;
    @Mock private ProductBarcodeRepository barcodeRepo;
    @Mock private BrandRepository brandRepo;
    @Mock private DepartmentRepository departmentRepo;
    @Mock private SubDepartmentRepository subDepartmentRepo;
    @Mock private UnitRepository unitRepo;
    @Mock private WarehouseRepository warehouseRepo;
    @Mock private ZoneRepository zoneRepo;
    @Mock private LocatorRepository locatorRepo;
    @Mock private BinRepository binRepo;
    @Mock private ProductPriceChangeRepository priceChangeRepo;
    @Mock private ProductImageStorageService imageStorage;
    @Mock private StockMovementRepository stockMovementRepo;
    @Mock private BranchRepository branchRepo;
    @Mock private AuditLogService auditLogService;
    @Mock private ModulePermissionService modulePermissionService;
    @Mock private UserFavouriteProductRepository favouriteRepo;
    @Mock private UserRepository userRepository;
    @Mock private InventoryBranchScopeResolver branchScopeResolver;
    @Mock private MasterDataBranchService masterBranch;
    @Mock private com.billbull.backend.inventory.warehouse.WarehouseStockService warehouseStockService;
    @Mock private com.billbull.backend.inventory.category.ProductCategoryService categoryService;

    private ProductService service() {
        return new ProductService(productRepo, pricingRepo, branchPricingRepo, priceChangeRepo, taxRepo,
                inventoryRepo, mediaRepo, packingRepo, barcodeRepo, brandRepo, departmentRepo,
                subDepartmentRepo, unitRepo, warehouseRepo, zoneRepo, locatorRepo, binRepo,
                imageStorage, stockMovementRepo, branchRepo, auditLogService,
                modulePermissionService, favouriteRepo, userRepository, branchScopeResolver,
                masterBranch, warehouseStockService, categoryService, null);
    }

    private static ListScope scopeOf(Long branchId) {
        return new ListScope(false, Set.of(branchId));
    }

    // ───────────────────────── catalog identity ─────────────────────────

    @Test
    void getAllToggleOffUsesUnscopedQuery() {
        when(branchScopeResolver.activeListScope()).thenReturn(Optional.empty());
        when(productRepo.findAllByIsActiveTrue()).thenReturn(List.of());

        service().getAll();

        verify(productRepo).findAllByIsActiveTrue();
        verify(productRepo, never()).findAllActiveInBranchScope(any());
    }

    @Test
    void getAllToggleOnUsesBranchScopedQuery() {
        ListScope scope = scopeOf(3L);
        when(branchScopeResolver.activeListScope()).thenReturn(Optional.of(scope));
        when(productRepo.findAllActiveInBranchScope(scope.branchIds())).thenReturn(List.of());

        service().getAll();

        verify(productRepo).findAllActiveInBranchScope(scope.branchIds());
        verify(productRepo, never()).findAllByIsActiveTrue();
    }

    // ─────────────────── barcode bulk print by classification ───────────────────

    @Test
    void classificationWithNoFilterReturnsNothingAndSkipsTheQuery() {
        java.util.Map<String, Object> out = service().findByClassification(null, null, "  ", 200);

        assertThat((List<?>) out.get("content")).isEmpty();
        assertThat(out.get("totalElements")).isEqualTo(0L);
        verify(productRepo, never()).findActiveByClassification(any(), any(), any(), any());
        verify(productRepo, never()).findActiveByClassificationInBranchScope(any(), any(), any(), any(), any());
    }

    @Test
    void classificationToggleOffUsesUnscopedQueryAndCapsTheSize() {
        when(branchScopeResolver.activeListScope()).thenReturn(Optional.empty());
        when(productRepo.findActiveByClassification(eq(5L), isNull(), eq("Input Devices"), any()))
                .thenReturn(new PageImpl<>(List.of()));

        service().findByClassification(5L, null, " Input Devices ", 10_000);

        ArgumentCaptor<Pageable> page = ArgumentCaptor.forClass(Pageable.class);
        verify(productRepo).findActiveByClassification(eq(5L), isNull(), eq("Input Devices"), page.capture());
        assertThat(page.getValue().getPageSize()).isEqualTo(ProductService.CLASSIFICATION_MAX_SIZE);
        verify(productRepo, never()).findActiveByClassificationInBranchScope(any(), any(), any(), any(), any());
    }

    @Test
    void classificationToggleOnUsesBranchScopedQuery() {
        ListScope scope = scopeOf(3L);
        when(branchScopeResolver.activeListScope()).thenReturn(Optional.of(scope));
        when(productRepo.findActiveByClassificationInBranchScope(isNull(), eq(7L), eq(""), eq(scope.branchIds()), any()))
                .thenReturn(new PageImpl<>(List.of()));

        service().findByClassification(null, 7L, null, 50);

        verify(productRepo, never()).findActiveByClassification(any(), any(), any(), any());
    }

    // ─────────────────── branch-first code/SKU resolution ───────────────────

    @Test
    void resolveByCodeToggleOffUsesGlobalLookups() {
        when(branchScopeResolver.activeListScope()).thenReturn(Optional.empty());
        Product global = new Product();
        when(productRepo.findFirstByCodeIgnoreCaseAndIsActiveTrue("P1")).thenReturn(Optional.of(global));

        Optional<Product> hit = service().resolveActiveByCodeOrSku("P1");

        assertThat(hit).containsSame(global);
        verify(productRepo, never()).findActiveByCodeInBranches(any(), any());
    }

    @Test
    void resolveByCodeToggleOnBranchProductWins() {
        ListScope scope = scopeOf(3L);
        when(branchScopeResolver.activeListScope()).thenReturn(Optional.of(scope));
        Product branchOwned = new Product();
        when(productRepo.findActiveByCodeInBranches("P1", scope.branchIds()))
                .thenReturn(List.of(branchOwned));

        Optional<Product> hit = service().resolveActiveByCodeOrSku("P1");

        assertThat(hit).containsSame(branchOwned);
        verify(productRepo, never()).findActiveGlobalByCode(any());
        verify(productRepo, never()).findFirstByCodeIgnoreCaseAndIsActiveTrue(any());
    }

    @Test
    void resolveByCodeToggleOnFallsBackToGlobal() {
        ListScope scope = scopeOf(3L);
        when(branchScopeResolver.activeListScope()).thenReturn(Optional.of(scope));
        Product global = new Product();
        when(productRepo.findActiveByCodeInBranches("P1", scope.branchIds())).thenReturn(List.of());
        when(productRepo.findActiveBySkuInBranches("P1", scope.branchIds())).thenReturn(List.of());
        when(productRepo.findActiveGlobalByCode("P1")).thenReturn(List.of(global));

        Optional<Product> hit = service().resolveActiveByCodeOrSku("P1");

        assertThat(hit).containsSame(global);
    }

    @Test
    void resolveByCodeToggleOnNoMatchAnywhereIsEmpty() {
        ListScope scope = scopeOf(3L);
        when(branchScopeResolver.activeListScope()).thenReturn(Optional.of(scope));
        when(productRepo.findActiveByCodeInBranches("P1", scope.branchIds())).thenReturn(List.of());
        when(productRepo.findActiveBySkuInBranches("P1", scope.branchIds())).thenReturn(List.of());
        when(productRepo.findActiveGlobalByCode("P1")).thenReturn(List.of());
        when(productRepo.findActiveGlobalBySku("P1")).thenReturn(List.of());

        assertThat(service().resolveActiveByCodeOrSku("P1")).isEmpty();
    }

    // ───────────────── empty-query preview ─────────────────

    /**
     * The global search modal's empty-query suggestion list. It is the one place a
     * product read happens with nothing to match on, so what matters is that it stays
     * capped in the database and keeps the same branch scope as every other catalog read.
     */
    @Test
    void previewIsBoundedAndUsesTheUnscopedListWhenNoScopeIsActive() {
        when(branchScopeResolver.activeListScope()).thenReturn(Optional.empty());
        when(productRepo.findAllActiveForList(any(org.springframework.data.domain.Pageable.class)))
                .thenReturn(org.springframework.data.domain.Page.empty());
        org.mockito.ArgumentCaptor<org.springframework.data.domain.Pageable> pageable =
                org.mockito.ArgumentCaptor.forClass(org.springframework.data.domain.Pageable.class);

        service().previewProducts(2);

        verify(productRepo).findAllActiveForList(pageable.capture());
        assertThat(pageable.getValue().getPageSize()).isEqualTo(2);
        assertThat(pageable.getValue().getPageNumber()).isZero();
        verify(productRepo, never()).findAllActiveForListInBranchScope(any(), any());
    }

    @Test
    void previewUsesTheBranchScopedListWhenAScopeIsActive() {
        when(branchScopeResolver.activeListScope()).thenReturn(Optional.of(scopeOf(3L)));
        when(productRepo.findAllActiveForListInBranchScope(any(), any(org.springframework.data.domain.Pageable.class)))
                .thenReturn(org.springframework.data.domain.Page.empty());

        service().previewProducts(2);

        verify(productRepo).findAllActiveForListInBranchScope(org.mockito.ArgumentMatchers.eq(Set.of(3L)),
                any(org.springframework.data.domain.Pageable.class));
        verify(productRepo, never()).findAllActiveForList(any());
    }

    @Test
    void previewSizeIsCappedServerSide() {
        when(branchScopeResolver.activeListScope()).thenReturn(Optional.empty());
        when(productRepo.findAllActiveForList(any(org.springframework.data.domain.Pageable.class)))
                .thenReturn(org.springframework.data.domain.Page.empty());
        org.mockito.ArgumentCaptor<org.springframework.data.domain.Pageable> pageable =
                org.mockito.ArgumentCaptor.forClass(org.springframework.data.domain.Pageable.class);

        service().previewProducts(10_000);

        verify(productRepo).findAllActiveForList(pageable.capture());
        assertThat(pageable.getValue().getPageSize())
                .isEqualTo(com.billbull.backend.util.SearchLimit.MAX_SIZE);
    }

    @Test
    void searchWithABlankTermStillReadsNothingAtAll() {
        // The preview is opt-in. Without it an empty term must not become a table read.
        assertThat(service().searchProducts("")).isEmpty();

        verify(productRepo, never()).findAllActiveForList(any());
        verify(productRepo, never()).findAllActiveBySearch(any(), any());
    }

}
