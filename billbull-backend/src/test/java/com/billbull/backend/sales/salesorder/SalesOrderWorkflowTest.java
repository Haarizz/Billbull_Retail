package com.billbull.backend.sales.salesorder;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;

import com.billbull.backend.sales.common.VatMode;
import com.billbull.backend.inventory.batch.BatchSelectionService;
import com.billbull.backend.inventory.warehouse.Warehouse;
import com.billbull.backend.sales.delivery.DeliveryNoteRepository;
import com.billbull.backend.sales.settings.SalesDocumentNumberingService;
import com.billbull.backend.sales.settings.SalesSettings;
import com.billbull.backend.sales.settings.SalesSettingsService;
import com.billbull.backend.settings.branch.Branch;
import com.billbull.backend.settings.branch.BranchAccessService;

/**
 * The Sales Order preview's workflow: confirm and cancel, who did them, and what the server
 * refuses (cancelling a delivered/advanced order, editing a cancelled one, forging stamps).
 */
class SalesOrderWorkflowTest {

    private final SalesOrderRepository orderRepo = mock(SalesOrderRepository.class);
    private final BranchAccessService branchAccess = mock(BranchAccessService.class);
    private final SalesSettingsService settings = mock(SalesSettingsService.class);
    private final SalesDocumentNumberingService numbering = mock(SalesDocumentNumberingService.class);
    private final BatchSelectionService batches = mock(BatchSelectionService.class);
    private final DeliveryNoteRepository dnRepo = mock(DeliveryNoteRepository.class);

    private final SalesOrderService service = new SalesOrderService(
            orderRepo,
            mock(com.billbull.backend.sales.quotation.QuotationRepository.class),
            mock(com.billbull.backend.inventory.warehouse.WarehouseStockService.class),
            mock(com.billbull.backend.inventory.product.ProductRepository.class),
            mock(com.billbull.backend.inventory.product.ProductBarcodeRepository.class),
            mock(com.billbull.backend.inventory.product.ProductMediaRepository.class),
            mock(com.billbull.backend.inventory.product.ProductPackingRepository.class),
            branchAccess,
            new com.billbull.backend.common.ownership.OwnershipAccessService(
                    mock(com.billbull.backend.security.RolePermissionRepository.class), false),
            mock(com.billbull.backend.purchase.stockmovement.StockMovementRepository.class),
            mock(com.billbull.backend.inventory.warehouse.BinRepository.class),
            batches,
            settings,
            numbering,
            mock(com.billbull.backend.financials.receiptvoucher.ReceiptVoucherService.class),
            mock(com.billbull.backend.financials.receiptvoucher.ReceiptVoucherRepository.class));

    @BeforeEach
    void setUp() {
        service.setDeliveryNoteRepository(dnRepo);
        Branch branch = new Branch();
        branch.setDefaultWarehouse(new Warehouse());
        when(branchAccess.getRequiredCurrentUserBranch()).thenReturn(branch);
        when(settings.getSettings()).thenReturn(new SalesSettings());
        when(numbering.resolveNumberForCreate(any(), any())).thenReturn("SO-1");
        when(numbering.resolveNumberForUpdate(any(), any(), any())).thenReturn("SO-1");
        when(orderRepo.save(any())).thenAnswer(inv -> inv.getArgument(0));
        SecurityContextHolder.getContext().setAuthentication(
                new UsernamePasswordAuthenticationToken("sales1", "n/a", new ArrayList<>()));
    }

    @AfterEach
    void signOut() {
        SecurityContextHolder.clearContext();
    }

    // ------------------------------------------------------------------ confirm

    @Test
    void confirmingADraftStampsWhoConfirmed() {
        SalesOrder draft = order(SalesOrderStatus.DRAFT, null);
        stub(draft);
        SalesOrder out = service.confirm(5L);
        assertEquals(SalesOrderStatus.CONFIRMED, out.getStatus());
        assertEquals("sales1", out.getConfirmedBy());
        assertNotNull(out.getConfirmedAt());
    }

    @Test
    void onlyDraftsConfirm() {
        stub(order(SalesOrderStatus.INVOICED, null));
        assertThrows(IllegalStateException.class, () -> service.confirm(5L));
    }

    @Test
    void savingANewOrderConfirmedStampsIt() {
        SalesOrder fresh = order(SalesOrderStatus.CONFIRMED, null);
        fresh.setId(null);
        SalesOrder out = service.save(fresh);
        assertEquals("sales1", out.getConfirmedBy());
    }

    @Test
    void saveCarriesStampsForwardAndIgnoresForgedOnes() {
        SalesOrder stored = order(SalesOrderStatus.CONFIRMED, null);
        stored.setConfirmedBy("boss");
        when(orderRepo.findById(5L)).thenReturn(Optional.of(stored));

        SalesOrder incoming = order(SalesOrderStatus.CONFIRMED, null);
        incoming.setConfirmedBy("mallory");
        incoming.setCancellationReason("forged");
        SalesOrder out = service.save(incoming);

        assertEquals("boss", out.getConfirmedBy());
        assertNull(out.getCancellationReason());
    }

    @Test
    void aCancelledOrderCannotBeEdited() {
        when(orderRepo.findById(5L)).thenReturn(Optional.of(order(SalesOrderStatus.CANCELLED, null)));
        IllegalStateException ex = assertThrows(IllegalStateException.class,
                () -> service.save(order(SalesOrderStatus.DRAFT, null)));
        assertTrue(ex.getMessage().contains("cancelled"));
    }

    @Test
    void savingADispatchedOrderAsDraftKeepsItDispatched() {
        when(orderRepo.findById(5L)).thenReturn(Optional.of(order(SalesOrderStatus.DISPATCHED, null)));
        SalesOrder out = service.save(order(SalesOrderStatus.DRAFT, null));
        assertEquals(SalesOrderStatus.DISPATCHED, out.getStatus());
    }

    // ------------------------------------------------------------------ cancel

    @Test
    void cancelReleasesBatchesAndStampsTheReason() {
        stub(order(SalesOrderStatus.CONFIRMED, null));
        SalesOrder out = service.cancel(5L, " Customer changed supplier ");
        assertEquals(SalesOrderStatus.CANCELLED, out.getStatus());
        assertEquals("sales1", out.getCancelledBy());
        assertEquals("Customer changed supplier", out.getCancellationReason());
        verify(batches).releaseSalesOrder(5L);
    }

    @Test
    void cancelIsRefusedWhileAnAdvanceIsHeld() {
        stub(order(SalesOrderStatus.PARTIALLY_PAID, "50"));
        IllegalStateException ex = assertThrows(IllegalStateException.class, () -> service.cancel(5L, "x"));
        assertTrue(ex.getMessage().contains("advance"));
        verify(batches, never()).releaseSalesOrder(any());
    }

    @Test
    void cancelIsRefusedWhileADeliveryNoteIsLive() {
        stub(order(SalesOrderStatus.CONFIRMED, null));
        when(dnRepo.existsActiveBySalesOrderNo("SO-1")).thenReturn(true);
        assertThrows(IllegalStateException.class, () -> service.cancel(5L, "x"));
    }

    @Test
    void deliveredInvoicedAndCancelledOrdersCannotBeCancelled() {
        for (SalesOrderStatus s : List.of(SalesOrderStatus.DELIVERED, SalesOrderStatus.INVOICED,
                SalesOrderStatus.DISPATCHED, SalesOrderStatus.PARTIALLY_DELIVERED, SalesOrderStatus.CANCELLED)) {
            stub(order(s, null));
            assertThrows(IllegalStateException.class, () -> service.cancel(5L, "x"), s.name());
        }
    }

    @Test
    void convertingACancelledOrderIsRefused() {
        SalesOrder dead = order(SalesOrderStatus.CANCELLED, null);
        when(orderRepo.findBySoNumber("SO-1")).thenReturn(Optional.of(dead));
        assertThrows(IllegalStateException.class, () -> service.assertNotCancelled("SO-1"));
        service.assertNotCancelled(null);
        service.assertNotCancelled("  ");
    }

    // ------------------------------------------------------------------ fixtures

    private void stub(SalesOrder o) {
        when(orderRepo.findById(5L)).thenReturn(Optional.of(o));
    }

    private static SalesOrder order(SalesOrderStatus status, String advance) {
        SalesOrder order = new SalesOrder();
        order.setId(5L);
        order.setSoNumber("SO-1");
        order.setStatus(status);
        order.setVatMode(VatMode.EXCLUSIVE);
        order.setAdvanceAmount(advance != null ? new BigDecimal(advance) : null);
        SalesOrderItem item = new SalesOrderItem();
        item.setQuantity(1);
        item.setPrice(new BigDecimal("100"));
        item.setDiscount(0d);
        item.setTaxRate(5d);
        order.setItems(new ArrayList<>(List.of(item)));
        return order;
    }
}
