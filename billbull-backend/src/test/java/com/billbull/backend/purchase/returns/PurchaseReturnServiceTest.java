package com.billbull.backend.purchase.returns;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import com.billbull.backend.financials.generalledger.JournalEntry;
import com.billbull.backend.financials.generalledger.postingengine.PostingEngineService;
import com.billbull.backend.inventory.batch.BatchMasterRepository;
import com.billbull.backend.inventory.serial.SerialMaster;
import com.billbull.backend.inventory.serial.SerialMasterRepository;
import com.billbull.backend.inventory.serial.SerialStatus;
import com.billbull.backend.inventory.warehouse.BinRepository;
import com.billbull.backend.purchase.invoice.PurchaseInvoice;
import com.billbull.backend.purchase.returns.GrvSourceLoader.GrvSource;
import com.billbull.backend.purchase.returns.GrvSourceLoader.GrvSourceLine;
import com.billbull.backend.purchase.settings.PurchaseDocumentNumberingService;
import com.billbull.backend.purchase.settings.PurchaseDocumentType;
import com.billbull.backend.purchase.stockmovement.StockMovementRepository;
import com.billbull.backend.purchase.stockmovement.StockMovementService;
import com.billbull.backend.purchase.stockmovement.StockSourceType;
import com.billbull.backend.purchase.vendor.VendorRepository;
import com.billbull.backend.settings.branch.BranchAccessService;
import com.billbull.backend.settings.branch.BranchRepository;

@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class PurchaseReturnServiceTest {

    private static final long GRN_ID = 10L;
    private static final long WAREHOUSE = 3L;
    private static final long PRODUCT = 500L;
    private static final long SOURCE_BIN = 71L;
    private static final long OTHER_BIN = 72L;

    @Mock private PurchaseReturnRepository repository;
    @Mock private GrvSourceLoader sourceLoader;
    @Mock private StockMovementService stockMovementService;
    @Mock private StockMovementRepository stockMovementRepository;
    @Mock private SerialMasterRepository serialMasterRepository;
    @Mock private BatchMasterRepository batchMasterRepository;
    @Mock private BinRepository binRepository;
    @Mock private BranchRepository branchRepository;
    @Mock private BranchAccessService branchAccessService;
    @Mock private PostingEngineService postingEngineService;
    @Mock private PurchaseDocumentNumberingService numberingService;
    @Mock private VendorRepository vendorRepository;

    private PurchaseReturnService service;

    @BeforeEach
    void setUp() {
        service = new PurchaseReturnService(repository, sourceLoader, stockMovementService, stockMovementRepository,
                serialMasterRepository, batchMasterRepository, binRepository, branchRepository, branchAccessService,
                postingEngineService, numberingService, vendorRepository);
        when(numberingService.resolveNumberForCreate(eq(PurchaseDocumentType.GRV), any())).thenReturn("GRV-2026-0001");
        when(repository.save(any())).thenAnswer(inv -> {
            PurchaseReturn r = inv.getArgument(0);
            if (r.getId() == null) r.setId(1L);
            return r;
        });
        when(repository.sumQuantityBySourceLine(any(), any(), any(), anyLong())).thenReturn(List.of());
        when(repository.findPostedInvoicesForGrn(anyLong())).thenReturn(List.of());
        when(sourceLoader.toBase(anyLong(), any(), anyInt())).thenAnswer(inv -> inv.getArgument(2));
        when(binRepository.findById(anyLong())).thenReturn(Optional.empty());
        when(stockMovementRepository.getAvailableStock(anyLong(), anyLong())).thenReturn(new BigDecimal("1000"));
        JournalEntry je = new JournalEntry();
        je.setEntryNumber("GRV-HO-2026-000001");
        when(postingEngineService.createJournalFromGoodsReturn(any())).thenReturn(je);
    }

    // ------------------------------------------------------------------ drafts

    @Test
    void draftIsValuedAtVendorPriceAndCarriedCost() {
        // 10 received + 2 free in the same unit: 1000 ex-VAT spread over 12 units.
        GrvSource source = grnSource(false, line(10, 2, "100.00", "1000.00", "5"));
        when(sourceLoader.load(GrvSourceType.GRN, GRN_ID)).thenReturn(source);

        GrvDetailResponse out = service.create(request(line -> line.quantity = new BigDecimal("3")));

        assertEquals("DRAFT", out.status);
        assertEquals("GRV-2026-0001", out.grvNumber);
        assertEquals(0, new BigDecimal("300.00").compareTo(out.subTotal));
        assertEquals(0, new BigDecimal("15.00").compareTo(out.taxTotal));
        assertEquals(0, new BigDecimal("315.00").compareTo(out.grandTotal));
        // 1000 / 12 = 83.333333 per unit carried; 3 units → 250.00
        assertEquals(0, new BigDecimal("250.00").compareTo(out.inventoryCost));
        assertEquals("GRN_CLEARING", out.settlementMode);
    }

    @Test
    void draftCannotExceedWhatIsStillReturnable() {
        GrvSource source = grnSource(false, line(5, 0, "10.00", "50.00", "5"));
        when(sourceLoader.load(GrvSourceType.GRN, GRN_ID)).thenReturn(source);
        // 4 already on a posted or draft GRV
        when(repository.sumQuantityBySourceLine(any(), any(), any(), anyLong()))
                .thenReturn(List.<Object[]>of(new Object[] {1L, new BigDecimal("4")}));

        IllegalArgumentException ex = assertThrows(IllegalArgumentException.class,
                () -> service.create(request(l -> l.quantity = new BigDecimal("2"))));
        assertTrue(ex.getMessage().contains("only 1"), ex.getMessage());
    }

    @Test
    void draftRejectsFractionalQuantity() {
        when(sourceLoader.load(GrvSourceType.GRN, GRN_ID)).thenReturn(grnSource(false, line(5, 0, "10.00", "50.00", "5")));
        assertThrows(IllegalArgumentException.class,
                () -> service.create(request(l -> l.quantity = new BigDecimal("1.5"))));
    }

    @Test
    void serialTrackedDraftNeedsExactlyTheReceivedSerials() {
        GrvSourceLine l = line(2, 0, "10.00", "20.00", "5");
        l.serialTracked = true;
        l.receivedSerials.addAll(List.of("SN-1", "SN-2"));
        when(sourceLoader.load(GrvSourceType.GRN, GRN_ID)).thenReturn(grnSource(false, l));

        assertThrows(IllegalArgumentException.class, () -> service.create(request(r -> {
            r.quantity = BigDecimal.ONE;
            r.serialNumbers = List.of("SN-9");
        })));
        GrvDetailResponse ok = service.create(request(r -> {
            r.quantity = BigDecimal.ONE;
            r.serialNumbers = List.of("SN-2");
        }));
        assertEquals(List.of("SN-2"), ok.lines.get(0).serialNumbers);
    }

    // ------------------------------------------------------------------ posting

    @Test
    void postTakesStockFromTheReceivingBinFirstAndReleasesGrnClearing() {
        GrvSource source = grnSource(false, line(10, 0, "10.00", "100.00", "5"));
        when(sourceLoader.load(GrvSourceType.GRN, GRN_ID)).thenReturn(source);
        PurchaseReturn draft = draftOf(source, 6);
        stubLock(draft);
        when(repository.findOnHandIdentities(PRODUCT, WAREHOUSE)).thenReturn(List.of(
                new Object[] {OTHER_BIN, null, null, new BigDecimal("50")},
                new Object[] {SOURCE_BIN, null, null, new BigDecimal("4")}));

        GrvDetailResponse out = service.post(1L);

        assertEquals("POSTED", out.status);
        assertEquals("GRN_CLEARING", out.settlementMode);
        assertEquals("GRV-HO-2026-000001", out.journalReference);
        verify(stockMovementService).postOutboundStock(eq(StockSourceType.PURCHASE_RETURN), eq(1L), eq(PRODUCT),
                eq(WAREHOUSE), eq(SOURCE_BIN), isNull(), isNull(), isNull(), isNull(), eq(4), eq("GRV-2026-0001"));
        verify(stockMovementService).postOutboundStock(eq(StockSourceType.PURCHASE_RETURN), eq(1L), eq(PRODUCT),
                eq(WAREHOUSE), eq(OTHER_BIN), isNull(), isNull(), isNull(), isNull(), eq(2), eq("GRV-2026-0001"));
        verify(postingEngineService).createJournalFromGoodsReturn(draft);
    }

    @Test
    void postAgainstInvoicedGrnBecomesADebitNote() {
        GrvSource source = grnSource(true, line(10, 0, "10.00", "100.00", "5"));
        when(sourceLoader.load(GrvSourceType.GRN, GRN_ID)).thenReturn(source);
        stubLock(draftOf(source, 1));
        when(repository.findOnHandIdentities(PRODUCT, WAREHOUSE))
                .thenReturn(List.<Object[]>of(new Object[] {SOURCE_BIN, null, null, new BigDecimal("5")}));

        GrvDetailResponse out = service.post(1L);

        assertEquals("DEBIT_NOTE", out.settlementMode);
        assertEquals("PINV-2026-0007", out.linkedInvoiceNumber);
    }

    @Test
    void postFailsWithoutEnoughStockAndPostsNothing() {
        GrvSource source = grnSource(false, line(10, 0, "10.00", "100.00", "5"));
        when(sourceLoader.load(GrvSourceType.GRN, GRN_ID)).thenReturn(source);
        stubLock(draftOf(source, 6));
        when(repository.findOnHandIdentities(PRODUCT, WAREHOUSE))
                .thenReturn(List.<Object[]>of(new Object[] {SOURCE_BIN, null, null, new BigDecimal("2")}));

        IllegalStateException ex = assertThrows(IllegalStateException.class, () -> service.post(1L));
        assertTrue(ex.getMessage().contains("only 2"), ex.getMessage());
        verifyNoInteractions(stockMovementService);
        verify(postingEngineService, never()).createJournalFromGoodsReturn(any());
    }

    @Test
    void postIsCappedByNetWarehouseStockNotJustPositiveBins() {
        // Bin 71 shows +3, but a warehouse-level sale left another identity at -3: net is 0.
        GrvSource source = grnSource(false, line(10, 0, "10.00", "100.00", "5"));
        when(sourceLoader.load(GrvSourceType.GRN, GRN_ID)).thenReturn(source);
        stubLock(draftOf(source, 1));
        when(repository.findOnHandIdentities(PRODUCT, WAREHOUSE))
                .thenReturn(List.<Object[]>of(new Object[] {SOURCE_BIN, null, null, new BigDecimal("3")}));
        when(stockMovementRepository.getAvailableStock(WAREHOUSE, PRODUCT)).thenReturn(BigDecimal.ZERO);

        IllegalStateException ex = assertThrows(IllegalStateException.class, () -> service.post(1L));
        assertTrue(ex.getMessage().contains("only 0"), ex.getMessage());
        verifyNoInteractions(stockMovementService);
    }

    @Test
    void lotTrackedPostOnlyTakesBatchesTheSourceReceived() {
        GrvSourceLine l = line(10, 0, "10.00", "100.00", "5");
        l.lotTracked = true;
        l.receivedBatches.add("B-OURS");
        GrvSource source = grnSource(false, l);
        when(sourceLoader.load(GrvSourceType.GRN, GRN_ID)).thenReturn(source);
        stubLock(draftOf(source, 2));
        when(batchMasterRepository.findAllByBatchNumberIgnoreCase(any())).thenReturn(List.of());
        LocalDate exp = LocalDate.of(2027, 1, 1);
        when(repository.findOnHandIdentities(PRODUCT, WAREHOUSE)).thenReturn(List.of(
                new Object[] {SOURCE_BIN, "B-OTHER", exp, new BigDecimal("20")},
                new Object[] {SOURCE_BIN, "B-OURS", exp, new BigDecimal("3")}));
        when(stockMovementRepository.getOnHandByBatch(any(), any(), any())).thenReturn(BigDecimal.ONE);

        service.post(1L);

        verify(stockMovementService).postOutboundStock(eq(StockSourceType.PURCHASE_RETURN), eq(1L), eq(PRODUCT),
                eq(WAREHOUSE), eq(SOURCE_BIN), isNull(), isNull(), eq("B-OURS"), eq(exp), eq(2), any());
        verify(stockMovementService, never()).postOutboundStock(any(), any(), any(), any(), any(), any(), any(),
                eq("B-OTHER"), any(), any(), any());
    }

    @Test
    void serialPostRefusesASerialThatIsNoLongerInStock() {
        GrvSourceLine l = line(2, 0, "10.00", "20.00", "5");
        l.serialTracked = true;
        l.receivedSerials.add("SN-1");
        GrvSource source = grnSource(false, l);
        when(sourceLoader.load(GrvSourceType.GRN, GRN_ID)).thenReturn(source);
        PurchaseReturn draft = draftOf(source, 1);
        PurchaseReturnAllocation a = new PurchaseReturnAllocation();
        a.setSerialNumber("SN-1");
        a.setQuantity(1);
        draft.getItems().get(0).addAllocation(a);
        stubLock(draft);
        SerialMaster sold = new SerialMaster();
        sold.setSerialNumber("SN-1");
        sold.setStatus(SerialStatus.SOLD);
        when(serialMasterRepository.findBySerialNumberForUpdate("SN-1")).thenReturn(Optional.of(sold));

        IllegalStateException ex = assertThrows(IllegalStateException.class, () -> service.post(1L));
        assertTrue(ex.getMessage().contains("sold"), ex.getMessage());
    }

    @Test
    void serialPostMarksTheSerialReturnedToVendor() {
        GrvSourceLine l = line(2, 0, "10.00", "20.00", "5");
        l.serialTracked = true;
        l.receivedSerials.add("SN-1");
        GrvSource source = grnSource(false, l);
        when(sourceLoader.load(GrvSourceType.GRN, GRN_ID)).thenReturn(source);
        PurchaseReturn draft = draftOf(source, 1);
        PurchaseReturnAllocation a = new PurchaseReturnAllocation();
        a.setSerialNumber("SN-1");
        a.setQuantity(1);
        draft.getItems().get(0).addAllocation(a);
        stubLock(draft);
        SerialMaster serial = new SerialMaster();
        serial.setSerialNumber("SN-1");
        serial.setStatus(SerialStatus.AVAILABLE);
        serial.setBinId(SOURCE_BIN);
        when(serialMasterRepository.findBySerialNumberForUpdate("SN-1")).thenReturn(Optional.of(serial));
        when(repository.findOnHandIdentities(PRODUCT, WAREHOUSE))
                .thenReturn(List.<Object[]>of(new Object[] {SOURCE_BIN, null, null, new BigDecimal("2")}));

        service.post(1L);

        assertEquals(SerialStatus.RETURNED_TO_VENDOR, serial.getStatus());
        verify(stockMovementService).postOutboundStock(eq(StockSourceType.PURCHASE_RETURN), eq(1L), eq(PRODUCT),
                eq(WAREHOUSE), eq(SOURCE_BIN), isNull(), isNull(), isNull(), isNull(), eq(1), any());
    }

    // ------------------------------------------------------------------ reversal

    @Test
    void reversalPutsBackExactlyWhatWasTakenAndMirrorsTheJournal() {
        GrvSource source = grnSource(true, line(10, 0, "10.00", "100.00", "5"));
        PurchaseReturn grv = draftOf(source, 3);
        grv.setStatus(PurchaseReturnStatus.POSTED);
        grv.setSettlementMode(GrvSettlementMode.DEBIT_NOTE);
        PurchaseReturnAllocation a = new PurchaseReturnAllocation();
        a.setBinId(SOURCE_BIN);
        a.setQuantity(3);
        grv.getItems().get(0).addAllocation(a);
        stubLock(grv);

        GrvDetailResponse out = service.reverse(1L, "Vendor refused the goods");

        assertEquals("REVERSED", out.status);
        verify(stockMovementService).reverseOutboundStock(eq(StockSourceType.PURCHASE_RETURN), eq(1L), eq(PRODUCT),
                eq(WAREHOUSE), eq(SOURCE_BIN), isNull(), isNull(), isNull(), isNull(), eq(3),
                eq("REV-GRV-2026-0001"), any(), any());
        verify(postingEngineService).reverseJournalFromGoodsReturn(eq(grv), any());
    }

    @Test
    void grnClearingReturnCannotBeReversedOnceTheGrnIsInvoiced() {
        GrvSource source = grnSource(false, line(10, 0, "10.00", "100.00", "5"));
        PurchaseReturn grv = draftOf(source, 3);
        grv.setStatus(PurchaseReturnStatus.POSTED);
        grv.setSettlementMode(GrvSettlementMode.GRN_CLEARING);
        stubLock(grv);
        PurchaseInvoice inv = new PurchaseInvoice();
        inv.setInvoiceNumber("PINV-2026-0009");
        when(repository.findPostedInvoicesForGrn(GRN_ID)).thenReturn(List.of(inv));

        IllegalStateException ex = assertThrows(IllegalStateException.class,
                () -> service.reverse(1L, "mistake"));
        assertTrue(ex.getMessage().contains("PINV-2026-0009"));
        verifyNoInteractions(stockMovementService);
    }

    @Test
    void reversalNeedsAReason() {
        PurchaseReturn grv = draftOf(grnSource(true, line(10, 0, "10.00", "100.00", "5")), 1);
        grv.setStatus(PurchaseReturnStatus.POSTED);
        stubLock(grv);
        assertThrows(IllegalArgumentException.class, () -> service.reverse(1L, " "));
    }

    // ------------------------------------------------------------------ fixtures

    private static GrvSourceLine line(int paid, int foc, String netUnitCost, String value, String taxRate) {
        GrvSourceLine l = new GrvSourceLine();
        l.sourceLineId = 1L;
        l.productId = PRODUCT;
        l.itemCode = "ITEM-1";
        l.itemName = "Widget";
        l.uom = "PCS";
        l.paidQty = BigDecimal.valueOf(paid);
        l.receivedQty = BigDecimal.valueOf(paid + foc);
        l.receivedBase = paid + foc;
        l.lineValueExVat = new BigDecimal(value);
        l.netUnitCost = new BigDecimal(netUnitCost);
        l.taxRate = new BigDecimal(taxRate);
        l.carryingCostPerBase = new BigDecimal(value)
                .divide(BigDecimal.valueOf(paid + foc), 6, java.math.RoundingMode.HALF_UP);
        l.sourceBinId = SOURCE_BIN;
        return l;
    }

    private static GrvSource grnSource(boolean invoiced, GrvSourceLine... lines) {
        GrvSource s = new GrvSource();
        s.type = GrvSourceType.GRN;
        s.id = GRN_ID;
        s.number = "GRN-2026-0010";
        s.date = LocalDate.of(2026, 11, 1);
        s.vendorName = "Vendor A";
        s.warehouseId = WAREHOUSE;
        s.warehouseName = "Main";
        s.invoiced = invoiced;
        if (invoiced) {
            s.invoiceId = 7L;
            s.invoiceNumber = "PINV-2026-0007";
        }
        s.lines.addAll(List.of(lines));
        return s;
    }

    private static GrvSaveRequest request(java.util.function.Consumer<GrvSaveRequest.Line> lineSetup) {
        GrvSaveRequest req = new GrvSaveRequest();
        req.sourceType = GrvSourceType.GRN;
        req.sourceId = GRN_ID;
        req.returnDate = LocalDate.of(2026, 12, 1);
        req.reasonCode = "DAMAGED";
        GrvSaveRequest.Line l = new GrvSaveRequest.Line();
        l.sourceLineId = 1L;
        l.serialNumbers = new ArrayList<>();
        lineSetup.accept(l);
        req.lines = List.of(l);
        return req;
    }

    /** A saved draft for {@code qty} units of the source's first line. */
    private PurchaseReturn draftOf(GrvSource source, int qty) {
        PurchaseReturn r = new PurchaseReturn();
        r.setId(1L);
        r.setGrvNumber("GRV-2026-0001");
        r.setStatus(PurchaseReturnStatus.DRAFT);
        r.setSourceType(source.type);
        r.setSourceId(source.id);
        r.setSourceNumber(source.number);
        r.setWarehouseId(WAREHOUSE);
        r.setVendorName(source.vendorName);
        r.setReturnDate(LocalDate.of(2026, 12, 1));
        GrvSourceLine sl = source.lines.get(0);
        PurchaseReturnItem item = new PurchaseReturnItem();
        item.setSourceLineId(sl.sourceLineId);
        item.setProductId(sl.productId);
        item.setItemCode(sl.itemCode);
        item.setItemName(sl.itemName);
        item.setQuantity(BigDecimal.valueOf(qty));
        item.setBaseQuantity(qty);
        item.setCostPerBaseUnit(sl.carryingCostPerBase);
        item.setInventoryCost(sl.carryingCostPerBase.multiply(BigDecimal.valueOf(qty)));
        item.setLineTotal(sl.netUnitCost.multiply(BigDecimal.valueOf(qty)));
        r.addItem(item);
        r.setSubTotal(item.getLineTotal());
        r.setTaxTotal(BigDecimal.ZERO);
        r.setGrandTotal(item.getLineTotal());
        return r;
    }

    private void stubLock(PurchaseReturn r) {
        when(repository.findByIdForUpdate(1L)).thenReturn(Optional.of(r));
        when(repository.findByIdWithItems(1L)).thenReturn(Optional.of(r));
    }
}
