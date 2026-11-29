package com.billbull.backend.purchase.grn;

import static com.billbull.backend.inventory.warehouse.WarehouseLocationFixtures.bin;
import static com.billbull.backend.inventory.warehouse.WarehouseLocationFixtures.productWithHomeBin;
import static com.billbull.backend.inventory.warehouse.WarehouseLocationFixtures.warehouse;
import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Optional;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import com.billbull.backend.common.ownership.OwnershipAccessService;
import com.billbull.backend.financials.generalledger.postingengine.PostingEngineService;
import com.billbull.backend.inventory.batch.PurchaseBatchCreationService;
import com.billbull.backend.inventory.product.Product;
import com.billbull.backend.inventory.product.ProductPackingRepository;
import com.billbull.backend.inventory.settings.InventorySettingsService;
import com.billbull.backend.inventory.warehouse.Bin;
import com.billbull.backend.inventory.warehouse.BinRepository;
import com.billbull.backend.inventory.warehouse.LocationControlMode;
import com.billbull.backend.inventory.warehouse.LocatorRepository;
import com.billbull.backend.inventory.warehouse.ReceivingLocationService;
import com.billbull.backend.inventory.warehouse.Warehouse;
import com.billbull.backend.inventory.warehouse.WarehouseRepository;
import com.billbull.backend.inventory.warehouse.ZoneRepository;
import com.billbull.backend.notification.NotificationEventPublisher;
import com.billbull.backend.purchase.batch.PurchaseBatchLotService;
import com.billbull.backend.purchase.stockmovement.StockMovementService;
import com.billbull.backend.purchase.stockmovement.StockSourceType;
import com.billbull.backend.purchase.vendor.VendorValidationService;
import com.billbull.backend.settings.branch.BranchAccessService;

/**
 * Where GRN stock lands under each LocationControlMode. Uses the real ReceivingLocationService
 * so the resolution rules and GrnService's use of them are tested together.
 */
@ExtendWith(MockitoExtension.class)
class GrnServiceLocationControlTest {

    @Mock private StockMovementService stockMovementService;
    @Mock private GrnRepository grnRepo;
    @Mock private WarehouseRepository warehouseRepo;
    @Mock private BinRepository binRepo;
    @Mock private ZoneRepository zoneRepo;
    @Mock private LocatorRepository locatorRepo;
    @Mock private PostingEngineService postingEngineService;
    @Mock private BranchAccessService branchAccessService;
    @Mock private OwnershipAccessService ownershipAccessService;
    @Mock private ProductPackingRepository packingRepository;
    @Mock private PurchaseBatchCreationService purchaseBatchCreationService;
    @Mock private PurchaseBatchLotService purchaseBatchLotService;
    @Mock private NotificationEventPublisher notifPublisher;
    @Mock private VendorValidationService vendorValidationService;
    @Mock private InventorySettingsService inventorySettingsService;
    @Mock private com.billbull.backend.inventory.warehouse.ProductHomeBinRepository homeBinRepository;
    @Mock private com.billbull.backend.inventory.product.ProductRepository productRepository;

    private GrnService service;
    private Warehouse main;

    @BeforeEach
    void setUp() {
        ReceivingLocationService receiving = new ReceivingLocationService(
                warehouseRepo, zoneRepo, locatorRepo, binRepo, inventorySettingsService, productRepository, homeBinRepository);
        service = new GrnService(
                stockMovementService, grnRepo, warehouseRepo, null, null,
                binRepo, zoneRepo, locatorRepo, null, postingEngineService,
                null, null, branchAccessService, ownershipAccessService, packingRepository,
                purchaseBatchCreationService, purchaseBatchLotService, null, null, notifPublisher,
                null, null, vendorValidationService, receiving);
        main = warehouse(7L, "Main");
        lenient().when(packingRepository.findByProductId(anyLong())).thenReturn(List.of());
    }

    @Test
    void managedPostsEachLineToItsHomeBinPickedBinOrReceivingBin() {
        main.setLocationControl(LocationControlMode.BIN_MANAGED);
        Bin home = bin(102L, "H-1", main);
        Bin picked = bin(101L, "P-1", main);
        Bin receivingBin = bin(500L, "RCV-7", main);

        GrnEntity grn = qcCompletedGrn(null);
        GrnItemEntity homeLine = line(grn, 1L, productWithHomeBin(home), 4);
        GrnItemEntity pickedLine = line(grn, 2L, productWithHomeBin(home), 2);
        pickedLine.setBin(picked);
        pickedLine.setBinSource("MANUAL");
        GrnItemEntity noHomeLine = line(grn, 3L, new Product(), 5);

        when(warehouseRepo.lockById(7L)).thenReturn(Optional.of(main));
        when(warehouseRepo.findReceivingBinId(7L)).thenReturn(500L);
        when(binRepo.findByIdEager(500L)).thenReturn(Optional.of(receivingBin));

        service.postGrn(grn.getId(), null);

        verifyInbound(1L, home, 4);
        verifyInbound(2L, picked, 2);
        verifyInbound(3L, receivingBin, 5);
        assertEquals("HOME_BIN", homeLine.getBinSource());
        assertEquals("MANUAL", pickedLine.getBinSource());
        assertEquals("RECEIVING", noHomeLine.getBinSource());
        assertSame(receivingBin, noHomeLine.getBin());
    }

    @Test
    void managedSubmitQcNeedsNoHeaderBin() {
        main.setLocationControl(LocationControlMode.BIN_MANAGED);
        GrnEntity grn = draftGrn();
        assertDoesNotThrow(() -> service.submitQc(grn.getId()));
        assertEquals(GrnStatus.QC_PENDING, grn.getStatus());
    }

    @Test
    void directSubmitQcStillRequiresTheHeaderBin() {
        main.setLocationControl(LocationControlMode.BIN_DIRECT);
        GrnEntity grn = draftGrn();
        IllegalArgumentException ex = assertThrows(IllegalArgumentException.class, () -> service.submitQc(grn.getId()));
        assertEquals("Zone is required before submitting GRN for QC", ex.getMessage());
    }

    @Test
    void tenantDefaultBinDirectKeepsTodaysBehaviourAndIgnoresHomeBins() {
        // No warehouse override: the tenant default (BIN_DIRECT out of the box) applies.
        when(inventorySettingsService.getDefaultLocationControl()).thenReturn(LocationControlMode.BIN_DIRECT);
        Bin header = bin(103L, "HDR", main);
        GrnEntity grn = qcCompletedGrn(header);
        GrnItemEntity homeLine = line(grn, 1L, productWithHomeBin(bin(102L, "H-1", main)), 3);

        service.postGrn(grn.getId(), null);

        verifyInbound(1L, header, 3);
        assertEquals("HEADER", homeLine.getBinSource());
    }

    @Test
    void directRefusesToPostWithoutAHeaderBin() {
        main.setLocationControl(LocationControlMode.BIN_DIRECT);
        GrnEntity grn = qcCompletedGrn(null);
        line(grn, 1L, new Product(), 3);

        assertThrows(IllegalArgumentException.class, () -> service.postGrn(grn.getId(), null));
        verify(stockMovementService, never()).postInboundStock(any(), any(), any(), any(), any(), any(), any(), any(Integer.class), any());
    }

    @Test
    void warehouseOnlyPostsUnlocatedStockEvenIfAStaleHeaderBinRemains() {
        main.setLocationControl(LocationControlMode.WAREHOUSE_ONLY);
        GrnEntity grn = qcCompletedGrn(bin(103L, "HDR", main));
        GrnItemEntity item = line(grn, 1L, productWithHomeBin(bin(102L, "H-1", main)), 6);
        item.setBin(bin(101L, "P-1", main));
        item.setBinSource("MANUAL");

        service.postGrn(grn.getId(), null);

        verify(stockMovementService).postInboundStock(
                eq(StockSourceType.GRN), eq(9L), eq(1L), eq(7L), eq(null), eq(null), eq(null), eq(6), eq("GRN-1"));
        assertNull(grn.getBin());
        assertNull(item.getBin());
        assertEquals("NONE", item.getBinSource());
    }

    @Test
    void legacyBinMappingByCodeIsLimitedToTheGrnWarehouse() {
        main.setLocationControl(LocationControlMode.BIN_DIRECT);
        Bin header = bin(103L, "HDR", main);
        Bin sameCodeElsewhere = bin(201L, "A-01", warehouse(8L, "Other"));
        Bin mapped = bin(202L, "A-01", main);
        GrnEntity grn = qcCompletedGrn(header);
        Product product = new Product();
        product.setId(1L);
        line(grn, 1L, product, 2);
        when(binRepo.findAllByCode("A-01")).thenReturn(List.of(sameCodeElsewhere, mapped));

        service.postGrn(grn.getId(), new GrnPostRequest(List.of(new GrnPostRequest.ItemBinMapping(1L, "A-01", null))));

        verifyInbound(1L, mapped, 2);
    }

    /* ================= FIXTURES ================= */

    private void verifyInbound(Long productId, Bin bin, int qty) {
        verify(stockMovementService).postInboundStock(
                eq(StockSourceType.GRN), eq(9L), eq(productId), eq(7L),
                eq(bin.getLocator().getZone().getId()), eq(bin.getLocator().getId()), eq(bin.getId()),
                eq(qty), eq("GRN-1"));
    }

    private GrnEntity draftGrn() {
        GrnEntity grn = baseGrn();
        grn.setStatus(GrnStatus.DRAFT);
        grn.setQcStatus(QcStatus.NOT_STARTED);
        return grn;
    }

    private GrnEntity qcCompletedGrn(Bin headerBin) {
        GrnEntity grn = baseGrn();
        grn.setStatus(GrnStatus.QC_COMPLETED);
        grn.setQcStatus(QcStatus.COMPLETED);
        if (headerBin != null) {
            grn.setBin(headerBin);
            grn.setLocator(headerBin.getLocator());
            grn.setZone(headerBin.getLocator().getZone());
        }
        return grn;
    }

    private GrnEntity baseGrn() {
        GrnEntity grn = new GrnEntity();
        grn.setId(9L);
        grn.setGrnNo("GRN-1");
        grn.setWarehouse(main);
        grn.setStockPosted(false);
        when(grnRepo.findById(9L)).thenReturn(Optional.of(grn));
        return grn;
    }

    private GrnItemEntity line(GrnEntity grn, Long productId, Product product, int accepted) {
        product.setId(productId);
        product.setCode("P" + productId);
        GrnItemEntity item = new GrnItemEntity();
        item.setId(productId * 100);
        item.setGrn(grn);
        item.setProduct(product);
        item.setProductCode(product.getCode());
        item.setAcceptedQty(accepted);
        item.setFocQty(0);
        item.setUom("PCS");
        grn.getItems().add(item);
        return item;
    }
}
