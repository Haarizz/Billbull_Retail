package com.billbull.backend.sales.invoice;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.MockitoAnnotations;
import org.springframework.http.HttpStatus;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.server.ResponseStatusException;

import com.billbull.backend.common.ownership.OwnershipAccessService;
import com.billbull.backend.financials.generalledger.postingengine.PostingEngineService;
import com.billbull.backend.inventory.batch.BatchSelectionService;
import com.billbull.backend.pos.dayclose.PosDayCloseRepository;
import com.billbull.backend.sales.delivery.DeliveryNoteService;
import com.billbull.backend.sales.invoice.history.SalesInvoiceHistoryService;
import com.billbull.backend.sales.returns.SalesReturn;
import com.billbull.backend.sales.returns.SalesReturnRepository;
import com.billbull.backend.sales.returns.SalesReturnStatus;
import com.billbull.backend.sales.settings.SalesSettingsService;
import com.billbull.backend.settings.branch.BranchAccessService;

/**
 * The invoice preview's Cancel step: who cancelled it and why, what it reverses, and what the
 * server refuses (payments, returns, till sales, invoiced orders / delivery notes, closed days,
 * re-editing a cancelled invoice, cancelling through save()).
 */
class SalesInvoiceWorkflowTest {

    @Mock private SalesInvoiceRepository invoiceRepo;
    @Mock private BranchAccessService branchAccessService;
    @Mock private OwnershipAccessService ownershipAccessService;
    @Mock private BatchSelectionService batchSelectionService;
    @Mock private DeliveryNoteService deliveryNoteService;
    @Mock private PostingEngineService postingEngineService;
    @Mock private PosDayCloseRepository dayCloseRepository;
    @Mock private SalesSettingsService settingsService;
    @Mock private SalesInvoiceHistoryService historyService;
    @Mock private SalesReturnRepository salesReturnRepository;
    @Mock private com.billbull.backend.sales.salesorder.SalesOrderRepository salesOrderRepository;
    @Mock private com.billbull.backend.sales.delivery.DeliveryNoteRepository deliveryNoteRepository;

    @InjectMocks private SalesInvoiceService service;

    private AutoCloseable mocks;

    @BeforeEach
    void setUp() {
        mocks = MockitoAnnotations.openMocks(this);
        service.setSalesReturnRepository(salesReturnRepository);
        when(salesReturnRepository.findByLinkedInvoiceWithItems(anyString())).thenReturn(List.of());
        SecurityContextHolder.getContext().setAuthentication(
                new UsernamePasswordAuthenticationToken("sales1", "n/a", new ArrayList<>()));
    }

    @AfterEach
    void tearDown() throws Exception {
        SecurityContextHolder.clearContext();
        mocks.close();
    }

    // ------------------------------------------------------------------ cancel

    @Test
    void cancellingAConfirmedInvoiceReversesItAndStampsWhoAndWhy() {
        SalesInvoice inv = stub(invoice(SalesInvoiceStatus.POSTED));
        SalesInvoice out = service.cancel(5L, "  Raised to the wrong customer ");

        assertEquals(SalesInvoiceStatus.CANCELLED, out.getStatus());
        assertEquals("sales1", out.getCancelledBy());
        assertNotNull(out.getCancelledAt());
        assertEquals("Raised to the wrong customer", out.getCancellationReason());
        assertEquals(DeliveryStatus.CANCELLED, inv.getDeliveryStatus());
        verify(deliveryNoteService).cancelBySourceDocument("SALES_INVOICE", 5L);
        verify(batchSelectionService).releaseSalesInvoice(5L);
        verify(postingEngineService).reverseJournalFromInvoiceCancellation(inv);
    }

    @Test
    void cancellingADraftWithdrawsItsPickingNoteWithoutTouchingTheLedger() {
        stub(invoice(SalesInvoiceStatus.DRAFT));
        SalesInvoice out = service.cancel(5L, "Duplicate");
        assertEquals(SalesInvoiceStatus.CANCELLED, out.getStatus());
        verify(deliveryNoteService).cancelBySourceDocument("SALES_INVOICE", 5L);
        verify(postingEngineService, never()).reverseJournalFromInvoiceCancellation(any());
    }

    @Test
    void cancelNeedsAReason() {
        stub(invoice(SalesInvoiceStatus.POSTED));
        assertThrows(IllegalArgumentException.class, () -> service.cancel(5L, null));
        assertThrows(IllegalArgumentException.class, () -> service.cancel(5L, "  "));
        verify(postingEngineService, never()).reverseJournalFromInvoiceCancellation(any());
    }

    @Test
    void cancelIsRefusedWhenItWouldNotUndoEverything() {
        SalesInvoice paid = invoice(SalesInvoiceStatus.PARTIALLY_PAID);
        paid.setAmountPaid(new BigDecimal("10"));
        assertRefused(paid, "payments");

        SalesInvoice till = invoice(SalesInvoiceStatus.PAID);
        till.setPosSessionId(3L);
        assertRefused(till, "till");

        SalesInvoice fast = invoice(SalesInvoiceStatus.CONFIRMED);
        fast.setSalesType(SalesType.DIRECT_SALE);
        fast.setFastSale(true);
        assertRefused(fast, "fast sale");

        SalesInvoice credited = invoice(SalesInvoiceStatus.POSTED);
        credited.setReturnCredited(new BigDecimal("5"));
        assertRefused(credited, "sales returns");

        SalesInvoice fromOrder = invoice(SalesInvoiceStatus.POSTED);
        fromOrder.setLinkedSalesOrder("SO-9");
        assertRefused(fromOrder, "SO-9");

        SalesInvoice fromDn = invoice(SalesInvoiceStatus.POSTED);
        fromDn.setLinkedDeliveryNote("DN-9");
        assertRefused(fromDn, "DN-9");

        assertRefused(invoice(SalesInvoiceStatus.CANCELLED), "already cancelled");
    }

    @Test
    void anApprovedReturnBlocksCancelButACancelledOneDoesNot() {
        stub(invoice(SalesInvoiceStatus.POSTED));
        SalesReturn approved = new SalesReturn();
        approved.setStatus(SalesReturnStatus.APPROVED);
        when(salesReturnRepository.findByLinkedInvoiceWithItems("INV-5")).thenReturn(List.of(approved));
        assertThrows(IllegalStateException.class, () -> service.cancel(5L, "x"));

        approved.setStatus(SalesReturnStatus.CANCELLED);
        assertEquals(SalesInvoiceStatus.CANCELLED, service.cancel(5L, "x").getStatus());
    }

    @Test
    void aClosedBusinessDayBlocksCancel() {
        stub(invoice(SalesInvoiceStatus.POSTED));
        when(dayCloseRepository.existsByBranchIdAndCloseDate(1L, LocalDate.of(2026, 12, 1))).thenReturn(true);
        IllegalStateException ex = assertThrows(IllegalStateException.class, () -> service.cancel(5L, "x"));
        assertTrue(ex.getMessage().contains("closed"));
    }

    @Test
    void cancelChecksTheBranch() {
        stub(invoice(SalesInvoiceStatus.POSTED));
        doThrow(new ResponseStatusException(HttpStatus.FORBIDDEN)).when(branchAccessService)
                .assertTransactionBranchAccessible(any(), anyString());
        assertThrows(ResponseStatusException.class, () -> service.cancel(5L, "x"));
        verify(postingEngineService, never()).reverseJournalFromInvoiceCancellation(any());
    }

    @Test
    void aTillProformaOutForDeliveryCannotBeCancelledHere() {
        SalesInvoice pi = invoice(SalesInvoiceStatus.DRAFT);
        pi.setPosProformaPending(true);
        stub(pi);
        ResponseStatusException ex = assertThrows(ResponseStatusException.class, () -> service.cancel(5L, "x"));
        assertEquals(HttpStatus.CONFLICT, ex.getStatusCode());
    }

    // ------------------------------------------------------------------ save guards

    @Test
    void aCancelledInvoiceCannotBeEdited() {
        stub(invoice(SalesInvoiceStatus.CANCELLED));
        SalesInvoice edit = invoice(SalesInvoiceStatus.DRAFT);
        IllegalStateException ex = assertThrows(IllegalStateException.class, () -> service.save(edit));
        assertTrue(ex.getMessage().contains("Cancelled"));
    }

    @Test
    void saveCannotCancelBehindTheReversal() {
        stub(invoice(SalesInvoiceStatus.POSTED));
        assertThrows(IllegalArgumentException.class, () -> service.save(invoice(SalesInvoiceStatus.CANCELLED)));
        SalesInvoice fresh = invoice(SalesInvoiceStatus.CANCELLED);
        fresh.setId(null);
        assertThrows(IllegalArgumentException.class, () -> service.save(fresh));
    }

    @Test
    void stampsComeFromTheStoredRowNotThePayload() {
        SalesInvoice stored = invoice(SalesInvoiceStatus.POSTED);
        stored.setPostedBy("boss");
        SalesInvoice incoming = invoice(SalesInvoiceStatus.POSTED);
        incoming.setPostedBy("mallory");
        incoming.setCancellationReason("forged");

        incoming.copyWorkflowStampsFrom(stored);
        assertEquals("boss", incoming.getPostedBy());
        assertNull(incoming.getCancellationReason());

        incoming.copyWorkflowStampsFrom(null);
        assertNull(incoming.getPostedBy());
    }

    // ------------------------------------------------------------------ fixtures

    private void assertRefused(SalesInvoice inv, String why) {
        stub(inv);
        IllegalStateException ex = assertThrows(IllegalStateException.class, () -> service.cancel(5L, "x"),
                inv.getStatus().name());
        assertTrue(ex.getMessage().contains(why), ex.getMessage());
        verify(postingEngineService, never()).reverseJournalFromInvoiceCancellation(any());
    }

    private SalesInvoice stub(SalesInvoice inv) {
        when(invoiceRepo.findById(5L)).thenReturn(Optional.of(inv));
        return inv;
    }

    private static SalesInvoice invoice(SalesInvoiceStatus status) {
        SalesInvoice inv = new SalesInvoice();
        inv.setId(5L);
        inv.setInvoiceNumber("INV-5");
        inv.setBranchId(1L);
        inv.setInvoiceDate(LocalDate.of(2026, 12, 1));
        inv.setStatus(status);
        inv.setSalesType(SalesType.STANDARD_FLOW);
        inv.setItems(new ArrayList<>());
        return inv;
    }
}
