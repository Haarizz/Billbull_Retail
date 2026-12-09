package com.billbull.backend.inventory.putaway;

import static com.billbull.backend.inventory.warehouse.WarehouseLocationFixtures.bin;
import static com.billbull.backend.inventory.warehouse.WarehouseLocationFixtures.warehouse;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicLong;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import com.billbull.backend.inventory.balance.InventoryBalanceRefreshScheduler;
import com.billbull.backend.inventory.batch.BatchMaster;
import com.billbull.backend.inventory.batch.BatchMasterRepository;
import com.billbull.backend.inventory.batch.BatchStatus;
import com.billbull.backend.inventory.product.Product;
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

@ExtendWith(MockitoExtension.class)
class BinMoveServiceTest {

    @Mock private BinMoveRepository binMoveRepository;
    @Mock private WarehouseRepository warehouseRepository;
    @Mock private BinRepository binRepository;
    @Mock private BinStockService binStockService;
    @Mock private StockMovementRepository stockMovementRepository;
    @Mock private StockMovementService stockMovementService;
    @Mock private ProductRepository productRepository;
    @Mock private com.billbull.backend.inventory.warehouse.ProductHomeBinService homeBinService;
    @Mock private BatchMasterRepository batchMasterRepository;
    @Mock private SerialMasterRepository serialMasterRepository;
    @Mock private PurchaseBatchLotService lotService;
    @Mock private ReceivingLocationService receivingLocationService;
    @Mock private BranchAccessService branchAccessService;
    @Mock private InventoryBalanceRefreshScheduler balanceRefreshScheduler;
    @Mock private com.billbull.backend.inventory.settings.InventorySettingsService inventorySettingsService;

    private BinMoveService service;
    private Warehouse main;
    private Bin receiving;
    private Bin target;
    private final AtomicLong ids = new AtomicLong(100);

    @BeforeEach
    void setUp() {
        service = new BinMoveService(binMoveRepository, warehouseRepository, binRepository, binStockService,
                stockMovementRepository, stockMovementService, productRepository, homeBinService,
                batchMasterRepository, serialMasterRepository, lotService, receivingLocationService,
                branchAccessService, balanceRefreshScheduler, inventorySettingsService);
        main = warehouse(7L, "Main");
        receiving = bin(500L, "RCV-7", main);
        target = bin(102L, "H-1", main);
        main.setReceivingBin(receiving);

        lenient().when(warehouseRepository.findById(7L)).thenReturn(Optional.of(main));
        lenient().when(warehouseRepository.lockById(7L)).thenReturn(Optional.of(main));
        lenient().when(binRepository.findByIdEager(500L)).thenReturn(Optional.of(receiving));
        lenient().when(receivingLocationService.belongsTo(any(), any())).thenAnswer(inv -> {
            Bin b = inv.getArgument(0);
            Warehouse w = inv.getArgument(1);
            return b.getLocator().getZone().getWarehouse().getId().equals(w.getId());
        });
        lenient().when(receivingLocationService.requireBinInWarehouse(102L, main, "Line 1 destination")).thenReturn(target);
        lenient().when(receivingLocationService.requireBinInWarehouse(102L, main, "Line 2 destination")).thenReturn(target);
        lenient().when(binMoveRepository.saveAndFlush(any())).thenAnswer(inv -> {
            BinMove m = inv.getArgument(0);
            m.setId(ids.incrementAndGet());
            m.getLines().forEach(l -> l.setId(ids.incrementAndGet()));
            return m;
        });
        lenient().when(binMoveRepository.save(any())).thenAnswer(inv -> inv.getArgument(0));
    }

    /* ================= UNTRACKED STOCK ================= */

    @Test
    void putawayPostsACostlessOutInPairAndLeavesNoValueBehind() {
        Product p = product(1L, "A1");
        stock(500L, row(1L, "A1", null, null, 10, 0));

        BinMoveDtos.MoveResponse res = service.move(request(line(1L, null, null, 4, 500L, 102L, false)), "keeper");

        assertEquals(BinMove.TYPE_PUTAWAY, res.moveType());
        assertTrue(res.moveNo().startsWith("BM-"));
        List<StockMovement> rows = savedMovements(2);
        StockMovement out = rows.get(0);
        StockMovement in = rows.get(1);
        assertEquals(StockSourceType.BIN_MOVE, out.getSourceType());
        assertEquals(-4, out.getQuantity().intValue());
        assertEquals(500L, out.getBinId());
        assertEquals(4, in.getQuantity().intValue());
        assertEquals(102L, in.getBinId());
        assertEquals(target.getLocator().getId(), in.getLocatorId());
        assertEquals(target.getLocator().getZone().getId(), in.getZoneId());
        assertNull(in.getUnitCost(), "a move must not add costed inbound stock (WAC / valuation)");
        assertEquals(res.lines().get(0).id(), out.getSourceId());
        assertEquals(out.getSourceId(), in.getSourceId());
        verify(balanceRefreshScheduler).scheduleRefresh(1L, 7L);
        assertEquals("keeper", res.movedBy());
        assertSame(p.getId(), res.lines().get(0).productId());
    }

    @Test
    void reservedStockCannotBeMoved() {
        product(1L, "A1");
        stock(500L, row(1L, "A1", null, null, 10, 7));

        IllegalStateException ex = assertThrows(IllegalStateException.class,
                () -> service.move(request(line(1L, null, null, 4, 500L, 102L, false)), "keeper"));
        assertTrue(ex.getMessage().contains("only 3"), ex.getMessage());
        verify(binMoveRepository, never()).saveAndFlush(any());
    }

    @Test
    void aWarehouseLevelReservationDoesNotPinStockInTheReceivingBin() {
        // A sales order reserves 5 of the warehouse's stock. BinStockService shares that claim out
        // to the smallest bin that can hold it, which is often RECEIVING, so the row shows 5
        // reserved. None of it is held in this bin, and the move keeps the warehouse total.
        product(1L, "A1");
        stock(500L, row(1L, "A1", null, null, 5, 5, 0));

        BinMoveDtos.MoveResponse res = service.move(request(line(1L, null, null, 5, 500L, 102L, false)), "keeper");

        assertEquals(BinMove.TYPE_PUTAWAY, res.moveType());
        List<StockMovement> rows = savedMovements(2);
        assertEquals(-5, rows.get(0).getQuantity().intValue());
        assertEquals(5, rows.get(1).getQuantity().intValue());
    }

    @Test
    void onlyTheBinHeldPartOfAMixedReservationBlocks() {
        // 10 on hand: 3 on a delivery note naming this bin, plus 4 of a sales order shared here.
        product(1L, "A1");
        stock(500L, row(1L, "A1", null, null, 10, 7, 3));

        assertThrows(IllegalStateException.class,
                () -> service.move(request(line(1L, null, null, 8, 500L, 102L, false)), "keeper"));
        service.move(request(line(1L, null, null, 7, 500L, 102L, false)), "keeper");
        savedMovements(2);
    }

    @Test
    void pendingPutawayOffersStockOnlyAWarehouseClaimTouches() {
        Product a = product(1L, "A1");
        when(binStockService.getStockByBin(500L)).thenReturn(List.of(row(1L, "A1", null, null, 6, 6, 0)));
        when(stockMovementRepository.findFirstInboundDatesByBin(500L)).thenReturn(List.of());
        when(productRepository.findAllById(any())).thenReturn(List.of(a));
        when(receivingLocationService.effectiveMode(main))
                .thenReturn(com.billbull.backend.inventory.warehouse.LocationControlMode.BIN_MANAGED);

        BinMoveDtos.BinStockRow r = service.pendingPutaway(7L).rows().get(0);

        assertEquals(0, r.reservedQuantity());
        assertEquals(6, r.availableQuantity());
    }

    @Test
    void twoLinesCannotSpendTheSameStockTwice() {
        product(1L, "A1");
        stock(500L, row(1L, "A1", null, null, 5, 0));

        assertThrows(IllegalStateException.class, () -> service.move(request(
                line(1L, null, null, 3, 500L, 102L, false),
                line(1L, null, null, 3, 500L, 102L, false)), "keeper"));
        verify(stockMovementRepository, never()).save(any());
    }

    @Test
    void sourceAndDestinationMustDiffer() {
        product(1L, "A1");
        when(receivingLocationService.requireBinInWarehouse(500L, main, "Line 1 destination")).thenReturn(receiving);
        assertThrows(IllegalArgumentException.class,
                () -> service.move(request(line(1L, null, null, 1, 500L, 500L, false)), "keeper"));
    }

    @Test
    void aSourceBinOfAnotherWarehouseIsRefused() {
        Bin foreign = bin(900L, "X", warehouse(8L, "Other"));
        when(binRepository.findByIdEager(900L)).thenReturn(Optional.of(foreign));
        assertThrows(IllegalArgumentException.class,
                () -> service.move(request(line(1L, null, null, 1, 900L, 102L, false)), "keeper"));
    }

    @Test
    void movingBetweenOrdinaryBinsIsABinMove() {
        product(1L, "A1");
        Bin other = bin(103L, "B-2", main);
        when(binRepository.findByIdEager(103L)).thenReturn(Optional.of(other));
        stock(103L, row(1L, "A1", null, null, 2, 0));

        BinMoveDtos.MoveResponse res = service.move(request(line(1L, null, null, 2, 103L, 102L, false)), "keeper");
        assertEquals(BinMove.TYPE_BIN_MOVE, res.moveType());
    }

    @Test
    void setAsHomeBinSetsThisWarehousesHomeBinOnly() {
        Product p = product(1L, "A1");
        stock(500L, row(1L, "A1", null, null, 1, 0));

        service.move(request(line(1L, null, null, 1, 500L, 102L, true)), "keeper");

        verify(homeBinService).apply(p, main, target);
    }

    /* ================= BATCH / SERIAL ================= */

    @Test
    void batchUnitsAreRepointedAtTheDestinationBin() {
        product(1L, "A1");
        stock(500L, row(1L, "A1", "LOT-1-1", null, 1, 0));
        BatchMaster unit = batch(1L, "LOT-1-1", 500L, BatchStatus.AVAILABLE);
        BatchMaster elsewhere = batch(1L, "LOT-1-1", 999L, BatchStatus.AVAILABLE);
        when(batchMasterRepository.findAllByBatchNumberIgnoreCase("LOT-1-1")).thenReturn(List.of(elsewhere, unit));

        service.move(request(line(1L, "LOT-1-1", null, 1, 500L, 102L, false)), "keeper");

        assertEquals(102L, unit.getBinId());
        assertEquals(target.getLocator().getId(), unit.getLocatorId());
        assertEquals(999L, elsewhere.getBinId(), "a unit in another bin is left alone");
        List<StockMovement> rows = savedMovements(2);
        assertEquals("LOT-1-1", rows.get(0).getBatchNumber());
        assertEquals("LOT-1-1", rows.get(1).getBatchNumber());
    }

    @Test
    void aReservedBatchUnitCannotMove() {
        product(1L, "A1");
        stock(500L, row(1L, "A1", "LOT-1-1", null, 1, 0));
        when(batchMasterRepository.findAllByBatchNumberIgnoreCase("LOT-1-1"))
                .thenReturn(List.of(batch(1L, "LOT-1-1", 500L, BatchStatus.RESERVED)));

        assertThrows(IllegalStateException.class,
                () -> service.move(request(line(1L, "LOT-1-1", null, 1, 500L, 102L, false)), "keeper"));
    }

    @Test
    void anAvailableSerialMovesAndItsRecordFollows() {
        Product p = product(1L, "A1");
        p.setSerial(true);
        stock(500L, row(1L, "A1", null, "SN-1", 1, 0));
        SerialMaster sn = serial(1L, "SN-1", null, SerialStatus.AVAILABLE);
        when(serialMasterRepository.findBySerialNumberForUpdate("SN-1")).thenReturn(Optional.of(sn));

        service.move(request(line(1L, null, "SN-1", 1, 500L, 102L, false)), "keeper");

        assertEquals(102L, sn.getBinId());
        List<StockMovement> rows = savedMovements(2);
        assertEquals("SN-1", rows.get(0).getSerialNumber());
        assertEquals("SN-1", rows.get(1).getSerialNumber());
    }

    @Test
    void aSoldSerialCannotMove() {
        Product p = product(1L, "A1");
        p.setSerial(true);
        stock(500L, row(1L, "A1", null, "SN-1", 1, 0));
        when(serialMasterRepository.findBySerialNumberForUpdate("SN-1"))
                .thenReturn(Optional.of(serial(1L, "SN-1", 500L, SerialStatus.SOLD)));

        assertThrows(IllegalStateException.class,
                () -> service.move(request(line(1L, null, "SN-1", 1, 500L, 102L, false)), "keeper"));
    }

    @Test
    void pendingPutawayHidesSoldSerialsAndSuggestsTheHomeBin() {
        Product a = product(1L, "A1");
        Product s = product(2L, "S2");
        s.setSerial(true);
        when(binStockService.getStockByBin(500L)).thenReturn(List.of(
                row(1L, "A1", null, null, 6, 2),
                row(2L, "S2", null, "SN-SOLD", 1, 0)));
        when(stockMovementRepository.findFirstInboundDatesByBin(500L)).thenReturn(List.of());
        when(productRepository.findAllById(any())).thenReturn(List.of(a, s));
        when(receivingLocationService.homeBinFor(a, main)).thenReturn(target);
        when(receivingLocationService.effectiveMode(main))
                .thenReturn(com.billbull.backend.inventory.warehouse.LocationControlMode.BIN_MANAGED);
        when(serialMasterRepository.findFirstBySerialNumberIgnoreCase("SN-SOLD"))
                .thenReturn(Optional.of(serial(2L, "SN-SOLD", 500L, SerialStatus.SOLD)));

        BinMoveDtos.BinContents pending = service.pendingPutaway(7L);

        assertTrue(pending.receiving());
        assertEquals(1, pending.rows().size());
        BinMoveDtos.BinStockRow r = pending.rows().get(0);
        assertEquals(4, r.availableQuantity());
        assertEquals(102L, r.homeBinId());
    }

    @Test
    void receivingOverviewCountsWhatHasWaitedPastTheAlertThreshold() {
        com.billbull.backend.inventory.settings.InventorySettings settings =
                new com.billbull.backend.inventory.settings.InventorySettings();
        settings.setReceivingAgeAlertDays(3);
        when(inventorySettingsService.getSettings()).thenReturn(settings);
        when(warehouseRepository.findAll()).thenReturn(List.of(main));
        when(branchAccessService.filterBranchScopedByBranch(any(), any())).thenAnswer(inv -> inv.getArgument(0));
        Product a = product(1L, "A1");
        Product b = product(2L, "B2");
        when(productRepository.findAllById(any())).thenReturn(List.of(a, b));
        when(binStockService.getStockByBin(500L)).thenReturn(List.of(row(1L, "A1", null, null, 6, 0), row(2L, "B2", null, null, 2, 0)));
        java.time.LocalDate today = java.time.LocalDate.now();
        when(stockMovementRepository.findFirstInboundDatesByBin(500L)).thenReturn(List.of(
                new Object[] { 1L, null, null, null, today.minusDays(10) },
                new Object[] { 2L, null, null, null, today.minusDays(1) }));
        when(receivingLocationService.effectiveMode(main))
                .thenReturn(com.billbull.backend.inventory.warehouse.LocationControlMode.BIN_MANAGED);

        BinMoveDtos.ReceivingOverview overview = service.receivingOverview();

        assertEquals(3, overview.alertDays());
        BinMoveDtos.ReceivingSummary s = overview.warehouses().get(0);
        assertEquals(2, s.lines());
        assertEquals(8, s.units());
        assertEquals(1, s.overdueLines());
        assertEquals(6, s.overdueUnits());
        assertEquals(10, s.oldestDays());
    }

    /* ================= FIXTURES ================= */

    private List<StockMovement> savedMovements(int expected) {
        ArgumentCaptor<StockMovement> captor = ArgumentCaptor.forClass(StockMovement.class);
        verify(stockMovementRepository, times(expected)).save(captor.capture());
        return new ArrayList<>(captor.getAllValues());
    }

    private void stock(Long binId, BinStockResponse... rows) {
        lenient().when(binStockService.getStockByBin(binId)).thenReturn(List.of(rows));
    }

    private Product product(Long id, String code) {
        Product p = new Product();
        p.setId(id);
        p.setCode(code);
        p.setName("Product " + code);
        lenient().when(productRepository.findById(id)).thenReturn(Optional.of(p));
        return p;
    }

    /** A bin row whose reserved units are all held in this bin (e.g. a delivery note naming it). */
    private static BinStockResponse row(Long productId, String code, String batch, String serial, int qty, int reserved) {
        return row(productId, code, batch, serial, qty, reserved, reserved);
    }

    /** {@code reserved} = what BinStockService shows; {@code pinned} = the part held in this bin. */
    private static BinStockResponse row(Long productId, String code, String batch, String serial, int qty,
            int reserved, int pinned) {
        BinStockResponse r = new BinStockResponse();
        r.setBinPinnedReservedQuantity(pinned);
        r.setId(productId);
        r.setProductCode(code);
        r.setBatchNumber(batch != null ? batch : "-");
        r.setSerialNumber(serial);
        r.setQuantity(qty);
        r.setReservedQuantity(reserved);
        return r;
    }

    private static BatchMaster batch(Long productId, String number, Long binId, BatchStatus status) {
        BatchMaster b = new BatchMaster();
        b.setProductId(productId);
        b.setBatchNumber(number);
        b.setWarehouseId(7L);
        b.setBinId(binId);
        b.setStatus(status);
        return b;
    }

    private static SerialMaster serial(Long productId, String number, Long binId, SerialStatus status) {
        SerialMaster s = new SerialMaster();
        s.setProductId(productId);
        s.setSerialNumber(number);
        s.setBinId(binId);
        s.setStatus(status);
        return s;
    }

    private static BinMoveDtos.MoveLineRequest line(Long productId, String batch, String serial, int qty,
            Long from, Long to, boolean home) {
        return new BinMoveDtos.MoveLineRequest(productId, batch, serial, null, qty, from, to, home);
    }

    private static BinMoveDtos.MoveRequest request(BinMoveDtos.MoveLineRequest... lines) {
        return new BinMoveDtos.MoveRequest(7L, "test", List.of(lines));
    }
}
