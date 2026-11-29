package com.billbull.backend.inventory.warehouse;

import static org.junit.jupiter.api.Assertions.assertEquals;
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
import com.billbull.backend.inventory.settings.InventorySettingsService;

@ExtendWith(MockitoExtension.class)
class ReceivingLocationServiceTest {

    @Mock private WarehouseRepository warehouseRepository;
    @Mock private ZoneRepository zoneRepository;
    @Mock private LocatorRepository locatorRepository;
    @Mock private BinRepository binRepository;
    @Mock private InventorySettingsService inventorySettingsService;
    @Mock private com.billbull.backend.inventory.warehouse.ProductHomeBinRepository homeBinRepository;
    @Mock private com.billbull.backend.inventory.product.ProductRepository productRepository;

    private ReceivingLocationService service;

    private Warehouse main;
    private Warehouse other;

    @BeforeEach
    void setUp() {
        service = new ReceivingLocationService(
                warehouseRepository, zoneRepository, locatorRepository, binRepository, inventorySettingsService,
                productRepository, homeBinRepository);
        main = warehouse(7L, "Main");
        other = warehouse(8L, "Other");
    }

    /* ================= MODE ================= */

    @Test
    void warehouseOverrideWinsOverTenantDefault() {
        main.setLocationControl(LocationControlMode.WAREHOUSE_ONLY);
        assertEquals(LocationControlMode.WAREHOUSE_ONLY, service.effectiveMode(main));
        verify(inventorySettingsService, never()).getDefaultLocationControl();
    }

    @Test
    void warehouseWithoutOverrideInheritsTenantDefault() {
        when(inventorySettingsService.getDefaultLocationControl()).thenReturn(LocationControlMode.BIN_MANAGED);
        assertEquals(LocationControlMode.BIN_MANAGED, service.effectiveMode(main));
    }

    /* ================= BIN_MANAGED ================= */

    @Test
    void managedPrefersThePickedBinOverEverythingElse() {
        Bin picked = bin(101L, "P-1", main);
        Product product = productWithHomeBin(bin(102L, "H-1", main));

        var r = service.resolve(LocationControlMode.BIN_MANAGED, main, picked, product, bin(103L, "HDR", main), true);

        assertSame(picked, r.bin());
        assertEquals(LineLocationSource.MANUAL, r.source());
    }

    @Test
    void managedUsesTheProductHomeBinBeforeTheHeaderBin() {
        Bin home = bin(102L, "H-1", main);
        var r = service.resolve(LocationControlMode.BIN_MANAGED, main, null,
                productWithHomeBin(home), bin(103L, "HDR", main), true);

        assertSame(home, r.bin());
        assertEquals(LineLocationSource.HOME_BIN, r.source());
        assertEquals(home.getLocator().getId(), r.locatorId());
        assertEquals(home.getLocator().getZone().getId(), r.zoneId());
    }

    @Test
    void theWarehousesOwnHomeBinWinsOverTheProductFormBin() {
        Bin formBin = bin(102L, "H-1", main);
        Bin perWarehouse = bin(104L, "H-MAIN", main);
        Product product = productWithHomeBin(formBin);
        product.setId(1L);
        ProductHomeBin row = new ProductHomeBin();
        row.setBin(perWarehouse);
        when(homeBinRepository.findByProductIdAndWarehouse_Id(1L, 7L)).thenReturn(Optional.of(row));

        var r = service.resolve(LocationControlMode.BIN_MANAGED, main, null, product, null, true);

        assertSame(perWarehouse, r.bin());
        assertEquals(LineLocationSource.HOME_BIN, r.source());
    }

    @Test
    void eachWarehouseUsesItsOwnHomeBin() {
        // Form bin lives in "Other"; Main has its own row. Receiving into Other uses the form bin.
        Bin formBinInOther = bin(201L, "O-1", other);
        Product product = productWithHomeBin(formBinInOther);
        product.setId(1L);
        ProductHomeBin mainRow = new ProductHomeBin();
        mainRow.setBin(bin(104L, "H-MAIN", main));
        lenient().when(homeBinRepository.findByProductIdAndWarehouse_Id(1L, 7L)).thenReturn(Optional.of(mainRow));

        assertEquals(104L, service.homeBinFor(product, main).getId());
        assertEquals(201L, service.homeBinFor(product, other).getId());
    }

    @Test
    void anInactivePerWarehouseHomeBinFallsBackToTheFormBin() {
        Bin formBin = bin(102L, "H-1", main);
        Bin stale = bin(104L, "H-OLD", main);
        stale.setStatus("Inactive");
        Product product = productWithHomeBin(formBin);
        product.setId(1L);
        ProductHomeBin row = new ProductHomeBin();
        row.setBin(stale);
        when(homeBinRepository.findByProductIdAndWarehouse_Id(1L, 7L)).thenReturn(Optional.of(row));

        assertSame(formBin, service.homeBinFor(product, main));
    }

    @Test
    void managedIgnoresAHomeBinThatBelongsToAnotherWarehouse() {
        Bin header = bin(103L, "HDR", main);
        var r = service.resolve(LocationControlMode.BIN_MANAGED, main, null,
                productWithHomeBin(bin(102L, "H-OTHER", other)), header, true);

        assertSame(header, r.bin());
        assertEquals(LineLocationSource.HEADER, r.source());
    }

    @Test
    void managedIgnoresAnInactiveHomeBin() {
        Bin home = bin(102L, "H-1", main);
        home.setStatus("Inactive");
        Bin header = bin(103L, "HDR", main);

        var r = service.resolve(LocationControlMode.BIN_MANAGED, main, null, productWithHomeBin(home), header, true);

        assertSame(header, r.bin());
    }

    @Test
    void managedFallsBackToTheExistingReceivingBin() {
        Bin receiving = bin(500L, "RCV-7", main);
        when(warehouseRepository.lockById(7L)).thenReturn(Optional.of(main));
        when(warehouseRepository.findReceivingBinId(7L)).thenReturn(500L);
        when(binRepository.findByIdEager(500L)).thenReturn(Optional.of(receiving));

        var r = service.resolve(LocationControlMode.BIN_MANAGED, main, null, new Product(), null, true);

        assertSame(receiving, r.bin());
        assertEquals(LineLocationSource.RECEIVING, r.source());
        verify(zoneRepository, never()).save(any());
    }

    @Test
    void managedCreatesTheReceivingBinWhenMissing() {
        when(warehouseRepository.lockById(7L)).thenReturn(Optional.of(main));
        when(warehouseRepository.findReceivingBinId(7L)).thenReturn(null);
        when(zoneRepository.existsByCodeAndWarehouseId("RECEIVING", 7L)).thenReturn(false);
        stubSavesAssignIds();

        var r = service.resolve(LocationControlMode.BIN_MANAGED, main, null, new Product(), null, true);

        assertEquals(LineLocationSource.RECEIVING, r.source());
        Bin created = r.bin();
        assertEquals("RCV-7", created.getCode());
        assertEquals("Receiving", created.getBinType());
        assertEquals("RCV", created.getLocator().getCode());
        Zone zone = created.getLocator().getZone();
        assertEquals("RECEIVING", zone.getCode());
        assertEquals("Receiving", zone.getZoneType());
        assertSame(main, zone.getWarehouse());
        assertSame(created, main.getReceivingBin());
        verify(warehouseRepository).save(main);
    }

    @Test
    void receivingZoneCodeAvoidsAnExistingZoneCode() {
        when(warehouseRepository.lockById(7L)).thenReturn(Optional.of(main));
        when(warehouseRepository.findReceivingBinId(7L)).thenReturn(null);
        when(zoneRepository.existsByCodeAndWarehouseId("RECEIVING", 7L)).thenReturn(true);
        when(zoneRepository.existsByCodeAndWarehouseId("RECEIVING-2", 7L)).thenReturn(false);
        stubSavesAssignIds();

        service.getOrCreateReceivingBin(main);

        ArgumentCaptor<Zone> zone = ArgumentCaptor.forClass(Zone.class);
        verify(zoneRepository).save(zone.capture());
        assertEquals("RECEIVING-2", zone.getValue().getCode());
    }

    @Test
    void previewNeverCreatesTheReceivingBin() {
        var r = service.resolve(LocationControlMode.BIN_MANAGED, main, null, new Product(), null, false);

        assertNull(r.bin());
        assertEquals(LineLocationSource.RECEIVING, r.source());
        verify(warehouseRepository, never()).lockById(any());
        verify(zoneRepository, never()).save(any());
    }

    /* ================= BIN_DIRECT / WAREHOUSE_ONLY ================= */

    @Test
    void directUsesTheHeaderBinAndIgnoresTheHomeBin() {
        Bin header = bin(103L, "HDR", main);
        var r = service.resolve(LocationControlMode.BIN_DIRECT, main, null,
                productWithHomeBin(bin(102L, "H-1", main)), header, true);

        assertSame(header, r.bin());
        assertEquals(LineLocationSource.HEADER, r.source());
    }

    @Test
    void directStillHonoursAPickedBin() {
        Bin picked = bin(101L, "P-1", main);
        var r = service.resolve(LocationControlMode.BIN_DIRECT, main, picked, new Product(), bin(103L, "HDR", main), true);
        assertSame(picked, r.bin());
        assertEquals(LineLocationSource.MANUAL, r.source());
    }

    @Test
    void warehouseOnlyNeverUsesABin() {
        var r = service.resolve(LocationControlMode.WAREHOUSE_ONLY, main, bin(101L, "P-1", main),
                productWithHomeBin(bin(102L, "H-1", main)), bin(103L, "HDR", main), true);

        assertNull(r.bin());
        assertNull(r.zoneId());
        assertEquals(LineLocationSource.NONE, r.source());
    }

    /* ================= VALIDATION / GUARDS ================= */

    @Test
    void requireBinInWarehouseRejectsABinOfAnotherWarehouse() {
        when(binRepository.findByIdEager(102L)).thenReturn(Optional.of(bin(102L, "H-OTHER", other)));
        IllegalArgumentException ex = assertThrows(IllegalArgumentException.class,
                () -> service.requireBinInWarehouse(102L, main, "GRN line X"));
        assertEquals("GRN line X: bin H-OTHER is not in warehouse Main", ex.getMessage());
    }

    @Test
    void requireBinInWarehouseRejectsAnInactiveBin() {
        Bin inactive = bin(101L, "P-1", main);
        inactive.setStatus("Inactive");
        when(binRepository.findByIdEager(101L)).thenReturn(Optional.of(inactive));
        assertThrows(IllegalArgumentException.class, () -> service.requireBinInWarehouse(101L, main, "GRN line X"));
    }

    @Test
    void theReceivingBinAndItsParentsCannotBeDeleted() {
        when(warehouseRepository.existsByReceivingBin_Id(500L)).thenReturn(true);
        when(warehouseRepository.existsByReceivingBin_Locator_Id(50L)).thenReturn(true);
        when(warehouseRepository.existsByReceivingBin_Locator_Zone_Id(5L)).thenReturn(true);

        assertThrows(IllegalStateException.class, () -> service.assertBinDeletable(500L));
        assertThrows(IllegalStateException.class, () -> service.assertLocatorDeletable(50L));
        assertThrows(IllegalStateException.class, () -> service.assertZoneDeletable(5L));
    }

    /* ================= FIXTURES ================= */

    private void stubSavesAssignIds() {
        lenient().when(zoneRepository.save(any(Zone.class))).thenAnswer(inv -> {
            Zone z = inv.getArgument(0);
            z.setId(900L);
            return z;
        });
        lenient().when(locatorRepository.save(any(Locator.class))).thenAnswer(inv -> {
            Locator l = inv.getArgument(0);
            l.setId(901L);
            return l;
        });
        lenient().when(binRepository.save(any(Bin.class))).thenAnswer(inv -> {
            Bin b = inv.getArgument(0);
            b.setId(902L);
            return b;
        });
    }

    private static Warehouse warehouse(Long id, String name) {
        return WarehouseLocationFixtures.warehouse(id, name);
    }

    private static Bin bin(Long id, String code, Warehouse warehouse) {
        return WarehouseLocationFixtures.bin(id, code, warehouse);
    }

    private static Product productWithHomeBin(Bin home) {
        return WarehouseLocationFixtures.productWithHomeBin(home);
    }
}
