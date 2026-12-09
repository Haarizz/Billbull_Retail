package com.billbull.backend.sales.proforma;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Optional;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.server.ResponseStatusException;

import com.billbull.backend.inventory.product.ProductBarcodeRepository;
import com.billbull.backend.inventory.product.ProductMediaRepository;
import com.billbull.backend.inventory.product.ProductRepository;
import com.billbull.backend.inventory.warehouse.Warehouse;
import com.billbull.backend.inventory.warehouse.WarehouseStockService;
import com.billbull.backend.sales.delivery.DeliveryNoteRepository;
import com.billbull.backend.sales.settings.SalesDocumentNumberingService;
import com.billbull.backend.settings.branch.Branch;
import com.billbull.backend.settings.branch.BranchAccessService;

/**
 * The Proforma preview's workflow: issue and cancel, who did them, and what the server refuses
 * (cancelling without a reason or under a live delivery note, editing or delivering a cancelled
 * proforma, acting on another branch's proforma).
 */
class ProformaWorkflowTest {

    private final ProformaRepository repo = mock(ProformaRepository.class);
    private final BranchAccessService branchAccess = mock(BranchAccessService.class);
    private final DeliveryNoteRepository dnRepo = mock(DeliveryNoteRepository.class);

    private final ProformaService service = new ProformaService(
            repo,
            mock(ProductRepository.class),
            mock(ProductBarcodeRepository.class),
            mock(ProductMediaRepository.class),
            branchAccess,
            new com.billbull.backend.common.ownership.OwnershipAccessService(
                    mock(com.billbull.backend.security.RolePermissionRepository.class), false),
            mock(WarehouseStockService.class),
            mock(SalesDocumentNumberingService.class),
            mock(com.billbull.backend.inventory.product.ProductPackingRepository.class));

    @BeforeEach
    void setUp() {
        service.setDeliveryNoteRepository(dnRepo);
        Branch branch = new Branch();
        branch.setDefaultWarehouse(new Warehouse());
        when(branchAccess.getCurrentUserBranchOrNull()).thenReturn(branch);
        when(repo.save(any())).thenAnswer(inv -> inv.getArgument(0));
        SecurityContextHolder.getContext().setAuthentication(
                new UsernamePasswordAuthenticationToken("sales1", "n/a", new ArrayList<>()));
    }

    @AfterEach
    void signOut() {
        SecurityContextHolder.clearContext();
    }

    // ------------------------------------------------------------------ issue

    @Test
    void issuingAPaidDraftStampsWhoIssued() {
        stub(proforma(ProformaStatus.DRAFT, "0"));
        ProformaResponse out = service.issue(7L);
        assertEquals(ProformaStatus.ISSUED, out.getStatus());
        assertEquals("sales1", out.getIssuedBy());
        assertNotNull(out.getIssuedAt());
    }

    @Test
    void issueStillNeedsFullPayment() {
        stub(proforma(ProformaStatus.DRAFT, "40"));
        IllegalStateException ex = assertThrows(IllegalStateException.class, () -> service.issue(7L));
        assertTrue(ex.getMessage().contains("Full payment"));
    }

    @Test
    void aCancelledProformaCannotBeIssued() {
        stub(proforma(ProformaStatus.CANCELLED, "0"));
        assertThrows(IllegalStateException.class, () -> service.issue(7L));
    }

    @Test
    void issueAndCancelCheckTheBranch() {
        stub(proforma(ProformaStatus.DRAFT, "0"));
        doThrow(new ResponseStatusException(HttpStatus.FORBIDDEN)).when(branchAccess)
                .assertTransactionBranchAccessible(any(), any());
        assertThrows(ResponseStatusException.class, () -> service.issue(7L));
        assertThrows(ResponseStatusException.class, () -> service.cancel(7L, "x"));
        verify(repo, never()).save(any());
    }

    // ------------------------------------------------------------------ cancel

    @Test
    void cancelStampsWhoAndWhy() {
        stub(proforma(ProformaStatus.ISSUED, "0"));
        ProformaResponse out = service.cancel(7L, "  Customer went with another supplier ");
        assertEquals(ProformaStatus.CANCELLED, out.getStatus());
        assertEquals("sales1", out.getCancelledBy());
        assertNotNull(out.getCancelledAt());
        assertEquals("Customer went with another supplier", out.getCancellationReason());
    }

    @Test
    void cancelNeedsAReason() {
        stub(proforma(ProformaStatus.DRAFT, "0"));
        assertThrows(IllegalArgumentException.class, () -> service.cancel(7L, null));
        assertThrows(IllegalArgumentException.class, () -> service.cancel(7L, "   "));
        verify(repo, never()).save(any());
    }

    @Test
    void cancelIsRefusedWhileADeliveryNoteIsLive() {
        stub(proforma(ProformaStatus.ISSUED, "0"));
        when(dnRepo.existsActiveByProformaNo("PI-7")).thenReturn(true);
        IllegalStateException ex = assertThrows(IllegalStateException.class, () -> service.cancel(7L, "x"));
        assertTrue(ex.getMessage().contains("delivery note"));
    }

    @Test
    void cancellingTwiceIsRefused() {
        stub(proforma(ProformaStatus.CANCELLED, "0"));
        assertThrows(IllegalStateException.class, () -> service.cancel(7L, "x"));
    }

    @Test
    void aCancelledProformaCannotBeEdited() {
        stub(proforma(ProformaStatus.CANCELLED, "0"));
        IllegalStateException ex = assertThrows(IllegalStateException.class,
                () -> service.update(7L, new ProformaRequest()));
        assertTrue(ex.getMessage().contains("Cancelled"));
    }

    @Test
    void deliveringACancelledProformaIsRefused() {
        when(repo.findFirstByPiNumberOrderByIdDesc("PI-7"))
                .thenReturn(Optional.of(proforma(ProformaStatus.CANCELLED, "0")));
        assertThrows(IllegalStateException.class, () -> service.assertNotCancelled("PI-7"));
        service.assertNotCancelled(null);
        service.assertNotCancelled("-");
    }

    // ------------------------------------------------------------------ fixtures

    private void stub(ProformaInvoice pi) {
        when(repo.findById(7L)).thenReturn(Optional.of(pi));
    }

    private static ProformaInvoice proforma(ProformaStatus status, String balanceDue) {
        ProformaInvoice pi = new ProformaInvoice();
        pi.setId(7L);
        pi.setPiNumber("PI-7");
        pi.setStatus(status);
        pi.setGrandTotal(new BigDecimal("100"));
        pi.setBalanceDue(new BigDecimal(balanceDue));
        return pi;
    }
}
