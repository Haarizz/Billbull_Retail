package com.billbull.backend.purchase.invoice;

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
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.math.BigDecimal;
import java.util.List;
import java.util.Optional;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InOrder;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import com.billbull.backend.common.ownership.OwnershipAccessService;
import com.billbull.backend.financials.generalledger.postingengine.PostingEngineService;
import com.billbull.backend.inventory.batch.PurchaseBatchCreationService;
import com.billbull.backend.inventory.product.Product;
import com.billbull.backend.inventory.product.ProductPackingRepository;
import com.billbull.backend.inventory.product.ProductPricingRepository;
import com.billbull.backend.inventory.product.ProductRepository;
import com.billbull.backend.inventory.settings.InventorySettingsService;
import com.billbull.backend.inventory.warehouse.Bin;
import com.billbull.backend.inventory.warehouse.BinRepository;
import com.billbull.backend.inventory.warehouse.BinStockRepository;
import com.billbull.backend.inventory.warehouse.LocationControlMode;
import com.billbull.backend.inventory.warehouse.LocatorRepository;
import com.billbull.backend.inventory.warehouse.ReceivingLocationService;
import com.billbull.backend.inventory.warehouse.Warehouse;
import com.billbull.backend.inventory.warehouse.WarehouseRepository;
import com.billbull.backend.inventory.warehouse.ZoneRepository;
import com.billbull.backend.purchase.batch.PurchaseBatchLotService;
import com.billbull.backend.purchase.grn.GrnEntity;
import com.billbull.backend.purchase.grn.GrnRepository;
import com.billbull.backend.purchase.stockmovement.StockMovementService;
import com.billbull.backend.purchase.stockmovement.StockSourceType;
import com.billbull.backend.purchase.vendor.VendorValidationService;
import com.billbull.backend.settings.branch.BranchAccessService;

/**
 * Where direct purchase-invoice stock lands under each LocationControlMode, and that invoices
 * against a GRN (which post no stock) never need a bin. Real ReceivingLocationService.
 */
@ExtendWith(MockitoExtension.class)
class PurchaseInvoiceLocationControlTest {

    @Mock private PurchaseInvoiceRepository repository;
    @Mock private GrnRepository grnRepo;
    @Mock private PostingEngineService postingEngineService;
    @Mock private StockMovementService stockService;
    @Mock private ProductRepository productRepository;
    @Mock private ProductPricingRepository productPricingRepository;
    @Mock private BinStockRepository binStockRepository;
    @Mock private WarehouseRepository warehouseRepository;
    @Mock private ZoneRepository zoneRepository;
    @Mock private LocatorRepository locatorRepository;
    @Mock private BinRepository binRepository;
    @Mock private BranchAccessService branchAccessService;
    @Mock private OwnershipAccessService ownershipAccessService;
    @Mock private ProductPackingRepository packingRepository;
    @Mock private PurchaseBatchCreationService purchaseBatchCreationService;
    @Mock private PurchaseBatchLotService purchaseBatchLotService;
    @Mock private VendorValidationService vendorValidationService;
    @Mock private InventorySettingsService inventorySettingsService;
    @Mock private com.billbull.backend.inventory.warehouse.ProductHomeBinRepository homeBinRepository;
    @Mock private com.billbull.backend.purchase.payment.PaymentVoucherService paymentVoucherService;
    @Mock private com.billbull.backend.inventory.product.ProductMediaRepository productMediaRepository;
    @Mock private com.billbull.backend.inventory.product.ProductBarcodeRepository productBarcodeRepository;

    private PurchaseInvoiceService service;
    private Warehouse main;

    @BeforeEach
    void setUp() {
        ReceivingLocationService receiving = new ReceivingLocationService(
                warehouseRepository, zoneRepository, locatorRepository, binRepository,
                inventorySettingsService, productRepository, homeBinRepository);
        service = new PurchaseInvoiceService(
                repository, grnRepo, postingEngineService, stockService,
                productRepository, productPricingRepository, binStockRepository, warehouseRepository,
                zoneRepository, locatorRepository, binRepository, null, paymentVoucherService,
                productMediaRepository, productBarcodeRepository, branchAccessService, ownershipAccessService, packingRepository,
                purchaseBatchCreationService, null, purchaseBatchLotService, null,
                null, null, vendorValidationService, receiving);
        main = warehouse(7L, "Main");
        lenient().when(packingRepository.findByProductId(anyLong())).thenReturn(List.of());
        lenient().when(binStockRepository.findByProductId(anyLong())).thenReturn(List.of());
        lenient().when(productPricingRepository.findByProductId(anyLong())).thenReturn(Optional.empty());
        lenient().when(paymentVoucherService.getPostedAmountForInvoice(any())).thenReturn(BigDecimal.ZERO);
        lenient().when(paymentVoucherService.getReservedChequeAmountForInvoice(any(), any())).thenReturn(BigDecimal.ZERO);
    }

    /* ================= SUBMIT ================= */

    @Test
    void invoiceAgainstAGrnNeedsNoBinEvenInBinDirect() {
        // A GRN posted under BIN_MANAGED has no header bin, and the invoice copies its header.
        // The invoice posts no stock, so it must still be submittable.
        main.setLocationControl(LocationControlMode.BIN_DIRECT);
        PurchaseInvoice invoice = draft("AGAINST_GRN", null);
        invoice.setGrnId(55L);

        assertDoesNotThrow(() -> service.submitForApproval(invoice.getId(), "admin"));
        assertEquals(InvoiceStatus.PENDING_APPROVAL, invoice.getStatus());
    }

    @Test
    void directInvoiceInBinDirectStillRequiresTheHeaderBin() {
        main.setLocationControl(LocationControlMode.BIN_DIRECT);
        PurchaseInvoice invoice = draft("DIRECT", null);

        IllegalArgumentException ex = assertThrows(IllegalArgumentException.class,
                () -> service.submitForApproval(invoice.getId(), "admin"));
        assertEquals("Zone is required before submitting invoice for approval", ex.getMessage());
    }

    @Test
    void directInvoiceInBinManagedNeedsOnlyTheWarehouse() {
        main.setLocationControl(LocationControlMode.BIN_MANAGED);
        PurchaseInvoice invoice = draft("DIRECT", null);
        assertDoesNotThrow(() -> service.submitForApproval(invoice.getId(), "admin"));
    }

    /* ================= APPROVE / POST ================= */

    @Test
    void managedPostsEachLineToItsHomeBinPickedBinOrReceivingBinAndRelocatesBatches() {
        main.setLocationControl(LocationControlMode.BIN_MANAGED);
        Bin home = bin(102L, "H-1", main);
        Bin picked = bin(101L, "P-1", main);
        Bin receivingBin = bin(500L, "RCV-7", main);

        PurchaseInvoice invoice = pending("DIRECT", null);
        PurchaseInvoiceItem homeLine = line(invoice, 1L, "A1", productWithHomeBin(home), 4);
        PurchaseInvoiceItem pickedLine = line(invoice, 2L, "B2", productWithHomeBin(home), 2);
        pickedLine.setBin(picked);
        pickedLine.setBinSource("MANUAL");
        PurchaseInvoiceItem noHomeLine = line(invoice, 3L, "C3", new Product(), 5);

        when(warehouseRepository.lockById(7L)).thenReturn(Optional.of(main));
        when(warehouseRepository.findReceivingBinId(7L)).thenReturn(500L);
        when(binRepository.findByIdEager(500L)).thenReturn(Optional.of(receivingBin));

        service.approve(invoice.getId(), "approver");

        verifyInbound(1L, home, 4);
        verifyInbound(2L, picked, 2);
        verifyInbound(3L, receivingBin, 5);
        assertEquals("HOME_BIN", homeLine.getBinSource());
        assertEquals("MANUAL", pickedLine.getBinSource());
        assertEquals("RECEIVING", noHomeLine.getBinSource());
        assertSame(receivingBin, noHomeLine.getBin());

        // Batches are minted (ensure) and then pointed at the line bins (relocate), in that order.
        InOrder order = inOrder(purchaseBatchCreationService);
        order.verify(purchaseBatchCreationService).ensureForPurchaseInvoice(invoice);
        order.verify(purchaseBatchCreationService).relocatePurchaseInvoiceBatches(invoice);
    }

    @Test
    void binDirectDefaultPostsToTheHeaderBinAndIgnoresHomeBins() {
        when(inventorySettingsService.getDefaultLocationControl()).thenReturn(LocationControlMode.BIN_DIRECT);
        Bin header = bin(103L, "HDR", main);
        PurchaseInvoice invoice = pending("DIRECT", header);
        PurchaseInvoiceItem item = line(invoice, 1L, "A1", productWithHomeBin(bin(102L, "H-1", main)), 3);

        service.approve(invoice.getId(), "approver");

        verifyInbound(1L, header, 3);
        assertEquals("HEADER", item.getBinSource());
    }

    @Test
    void warehouseOnlyPostsUnlocatedStock() {
        main.setLocationControl(LocationControlMode.WAREHOUSE_ONLY);
        PurchaseInvoice invoice = pending("DIRECT", bin(103L, "HDR", main));
        PurchaseInvoiceItem item = line(invoice, 1L, "A1", productWithHomeBin(bin(102L, "H-1", main)), 6);

        service.approve(invoice.getId(), "approver");

        verify(stockService).postInboundStock(
                eq(StockSourceType.DIRECT_PURCHASE), eq(20L), eq(1L), eq(7L),
                eq(null), eq(null), eq(null), eq(6), eq("PINV-1"));
        assertNull(invoice.getBin());
        assertNull(item.getBin());
        assertEquals("NONE", item.getBinSource());
    }

    @Test
    void invoiceAgainstAGrnPostsNoStockAndResolvesNoLocation() {
        main.setLocationControl(LocationControlMode.BIN_MANAGED);
        PurchaseInvoice invoice = pending("AGAINST_GRN", null);
        invoice.setGrnId(55L);
        PurchaseInvoiceItem item = line(invoice, 1L, "A1", new Product(), 3);
        when(grnRepo.findById(55L)).thenReturn(Optional.of(new GrnEntity()));

        service.approve(invoice.getId(), "approver");

        verify(stockService, never()).postInboundStock(any(), any(), any(), any(), any(), any(), any(), any(Integer.class), any());
        verify(warehouseRepository, never()).lockById(any());
        verify(purchaseBatchCreationService, never()).relocatePurchaseInvoiceBatches(any());
        assertNull(item.getBin());
    }

    /* ================= FIXTURES ================= */

    private void verifyInbound(Long productId, Bin bin, int qty) {
        verify(stockService).postInboundStock(
                eq(StockSourceType.DIRECT_PURCHASE), eq(20L), eq(productId), eq(7L),
                eq(bin.getLocator().getZone().getId()), eq(bin.getLocator().getId()), eq(bin.getId()),
                eq(qty), eq("PINV-1"));
    }

    private PurchaseInvoice draft(String sourceType, Bin headerBin) {
        PurchaseInvoice invoice = base(sourceType, headerBin);
        invoice.setStatus(InvoiceStatus.DRAFT);
        return invoice;
    }

    private PurchaseInvoice pending(String sourceType, Bin headerBin) {
        PurchaseInvoice invoice = base(sourceType, headerBin);
        invoice.setStatus(InvoiceStatus.PENDING_APPROVAL);
        return invoice;
    }

    private PurchaseInvoice base(String sourceType, Bin headerBin) {
        PurchaseInvoice invoice = new PurchaseInvoice();
        invoice.setId(20L);
        invoice.setInvoiceNumber("PINV-1");
        invoice.setVendorInvoiceNo("V-1");
        invoice.setSourceType(sourceType);
        invoice.setWarehouse(main);
        invoice.setStockPosted(false);
        if (headerBin != null) {
            invoice.setBin(headerBin);
            invoice.setLocator(headerBin.getLocator());
            invoice.setZone(headerBin.getLocator().getZone());
        }
        when(repository.findById(20L)).thenReturn(Optional.of(invoice));
        return invoice;
    }

    private PurchaseInvoiceItem line(PurchaseInvoice invoice, Long productId, String code, Product product, int qty) {
        product.setId(productId);
        product.setCode(code);
        lenient().when(productRepository.findByCodeAndIsActiveTrue(code)).thenReturn(Optional.of(product));
        PurchaseInvoiceItem item = new PurchaseInvoiceItem();
        item.setId(productId * 100);
        item.setItemCode(code);
        item.setQty(qty);
        item.setFocQty(0);
        item.setUom("PCS");
        item.setUnitCost(BigDecimal.ZERO);
        item.setInvoice(invoice);
        invoice.getItems().add(item);
        return item;
    }
}
