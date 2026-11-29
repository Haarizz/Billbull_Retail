package com.billbull.backend.inventory.warehouse;

import static com.billbull.backend.inventory.warehouse.WarehouseLocationFixtures.bin;
import static com.billbull.backend.inventory.warehouse.WarehouseLocationFixtures.warehouse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.Optional;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import com.billbull.backend.inventory.product.Product;
import com.billbull.backend.inventory.product.ProductInventoryPolicy;
import com.billbull.backend.inventory.product.ProductInventoryPolicyRepository;
import com.billbull.backend.inventory.product.ProductRepository;
import com.billbull.backend.settings.branch.BranchAccessService;

@ExtendWith(MockitoExtension.class)
class ProductHomeBinServiceTest {

    @Mock private ProductHomeBinRepository repository;
    @Mock private ProductRepository productRepository;
    @Mock private ProductInventoryPolicyRepository policyRepository;
    @Mock private WarehouseRepository warehouseRepository;
    @Mock private ReceivingLocationService receivingLocationService;
    @Mock private BranchAccessService branchAccessService;

    private ProductHomeBinService service;
    private Warehouse main;
    private Warehouse other;
    private Product product;
    private ProductInventoryPolicy policy;

    @BeforeEach
    void setUp() {
        service = new ProductHomeBinService(repository, productRepository, policyRepository,
                warehouseRepository, receivingLocationService, branchAccessService);
        main = warehouse(7L, "Main");
        other = warehouse(8L, "Other");
        product = new Product();
        product.setId(1L);
        policy = new ProductInventoryPolicy();
        product.setInventory(policy);
        lenient().when(receivingLocationService.belongsTo(any(), any())).thenAnswer(inv -> {
            Bin b = inv.getArgument(0);
            Warehouse w = inv.getArgument(1);
            return b.getLocator().getZone().getWarehouse().getId().equals(w.getId());
        });
    }

    @Test
    void settingAHomeBinWithNoPrimaryAlsoFillsTheProductForm() {
        Bin b = bin(102L, "H-1", main);
        service.apply(product, main, b);

        ArgumentCaptor<ProductHomeBin> row = ArgumentCaptor.forClass(ProductHomeBin.class);
        verify(repository).save(row.capture());
        assertSame(b, row.getValue().getBin());
        assertSame(main, row.getValue().getWarehouse());
        assertSame(b, policy.getBin());
        assertSame(main, policy.getWarehouse());
    }

    @Test
    void aHomeBinInAnotherWarehouseLeavesThePrimaryAlone() {
        Bin primary = bin(201L, "O-1", other);
        policy.setBin(primary);
        policy.setWarehouse(other);

        service.apply(product, main, bin(102L, "H-1", main));

        verify(repository).save(any(ProductHomeBin.class));
        assertSame(primary, policy.getBin());
        verify(policyRepository, never()).save(any());
    }

    @Test
    void clearingTheHomeBinOfThePrimaryWarehouseClearsTheFormBin() {
        Bin primary = bin(102L, "H-1", main);
        policy.setBin(primary);
        ProductHomeBin existing = new ProductHomeBin();
        existing.setBin(primary);
        when(repository.findByProductIdAndWarehouse_Id(1L, 7L)).thenReturn(Optional.of(existing));

        service.apply(product, main, null);

        verify(repository).delete(existing);
        assertNull(policy.getBin());
    }

    @Test
    void theReceivingAreaCannotBeAHomeBin() {
        Bin receiving = bin(500L, "RCV-7", main);
        main.setReceivingBin(receiving);
        assertThrows(IllegalArgumentException.class, () -> service.apply(product, main, receiving));
        verify(repository, never()).save(any());
    }

    @Test
    void movingThePrimaryOnTheFormMovesItsRow() {
        Bin before = bin(102L, "H-1", main);
        Bin after = bin(201L, "O-1", other);
        ProductHomeBin oldRow = new ProductHomeBin();
        oldRow.setBin(before);
        when(repository.findByProductIdAndWarehouse_Id(1L, 7L)).thenReturn(Optional.of(oldRow));
        when(repository.findByProductIdAndWarehouse_Id(1L, 8L)).thenReturn(Optional.empty());

        service.syncPrimary(product, before, after);

        verify(repository).delete(oldRow);
        ArgumentCaptor<ProductHomeBin> saved = ArgumentCaptor.forClass(ProductHomeBin.class);
        verify(repository).save(saved.capture());
        assertSame(after, saved.getValue().getBin());
        assertSame(other, saved.getValue().getWarehouse());
    }

    @Test
    void aRowSetSeparatelyIsNotDroppedWhenThePrimaryChanges() {
        Bin before = bin(102L, "H-1", main);
        ProductHomeBin separatelySet = new ProductHomeBin();
        separatelySet.setBin(bin(104L, "H-2", main)); // not the old primary
        when(repository.findByProductIdAndWarehouse_Id(1L, 7L)).thenReturn(Optional.of(separatelySet));

        service.syncPrimary(product, before, null);

        verify(repository, never()).delete(any());
    }
}
