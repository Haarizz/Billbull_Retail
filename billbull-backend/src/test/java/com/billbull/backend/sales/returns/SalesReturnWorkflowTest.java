package com.billbull.backend.sales.returns;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Optional;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.http.HttpStatus;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.server.ResponseStatusException;

import com.billbull.backend.common.ownership.OwnershipAccessService;
import com.billbull.backend.security.AuditLogService;

/**
 * The Sales Return preview's workflow: who approved / cancelled a return, and which status
 * changes the server accepts. Approval's posting side effects are covered by the
 * SalesReturnApproval* tests; these cover the transitions around it.
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class SalesReturnWorkflowTest {

    @Mock private SalesReturnRepository salesReturnRepository;
    @Mock private OwnershipAccessService ownershipAccessService;
    @Mock private AuditLogService auditLogService;

    @InjectMocks private SalesReturnService service;

    @BeforeEach
    void signIn() {
        SecurityContextHolder.getContext().setAuthentication(
                new UsernamePasswordAuthenticationToken("clerk1", "n/a", new ArrayList<>()));
        when(salesReturnRepository.save(any(SalesReturn.class))).thenAnswer(inv -> inv.getArgument(0));
    }

    @AfterEach
    void signOut() {
        SecurityContextHolder.clearContext();
    }

    // ------------------------------------------------------------------ transitions

    @Test
    void reversedIsNeverAStatusChange() {
        IllegalStateException ex = assertThrows(IllegalStateException.class,
                () -> SalesReturnService.assertStatusTransitionAllowed(ret(SalesReturnStatus.DRAFT), SalesReturnStatus.REVERSED));
        assertTrue(ex.getMessage().contains("Reverse"));
    }

    @Test
    void aReversedReturnCannotBeApprovedAgain() {
        assertThrows(IllegalStateException.class,
                () -> SalesReturnService.assertStatusTransitionAllowed(ret(SalesReturnStatus.REVERSED), SalesReturnStatus.APPROVED));
        assertThrows(IllegalStateException.class,
                () -> SalesReturnService.assertStatusTransitionAllowed(ret(SalesReturnStatus.REVERSED), SalesReturnStatus.DRAFT));
    }

    @Test
    void aCancelledReturnMustBeReopenedBeforeApproval() {
        IllegalStateException ex = assertThrows(IllegalStateException.class,
                () -> SalesReturnService.assertStatusTransitionAllowed(ret(SalesReturnStatus.CANCELLED), SalesReturnStatus.APPROVED));
        assertTrue(ex.getMessage().contains("Reopen"));
    }

    @Test
    void draftsApproveAndCancel() {
        SalesReturnService.assertStatusTransitionAllowed(ret(SalesReturnStatus.DRAFT), SalesReturnStatus.APPROVED);
        SalesReturnService.assertStatusTransitionAllowed(ret(SalesReturnStatus.DRAFT), SalesReturnStatus.CANCELLED);
        SalesReturnService.assertStatusTransitionAllowed(ret(SalesReturnStatus.CANCELLED), SalesReturnStatus.DRAFT);
    }

    // ------------------------------------------------------------------ stamps

    @Test
    void approvalStampsTheApproverAndRemark() {
        SalesReturn r = ret(SalesReturnStatus.DRAFT);
        SalesReturnService.stampTransition(r, SalesReturnStatus.APPROVED, "boss", "  Checked the box  ");
        assertEquals("boss", r.getApprovedBy());
        assertNotNull(r.getApprovedAt());
        assertEquals("Checked the box", r.getApprovalRemarks());
    }

    @Test
    void saveCarriesStampsForwardAndIgnoresForgedOnes() {
        SalesReturn stored = ret(SalesReturnStatus.CANCELLED);
        stored.setCancelledBy("clerk1");
        stored.setCancellationReason("Wrong invoice");

        SalesReturn incoming = ret(SalesReturnStatus.DRAFT);
        incoming.setApprovedBy("mallory");
        incoming.setReversedBy("mallory");
        incoming.setAuthorizedByUsername("mallory");
        incoming.setCancellationReason("forged");
        incoming.setAuthorizationReason("RETURN_WINDOW_EXPIRED");

        incoming.copyWorkflowStampsFrom(stored);
        assertNull(incoming.getApprovedBy());
        assertNull(incoming.getReversedBy());
        assertNull(incoming.getAuthorizedByUsername());
        assertEquals("Wrong invoice", incoming.getCancellationReason());
        // The advisory policy hint the screen sends is kept: the authorization gate reads it.
        assertEquals("RETURN_WINDOW_EXPIRED", incoming.getAuthorizationReason());

        SalesReturn fresh = ret(SalesReturnStatus.DRAFT);
        fresh.setApprovedBy("mallory");
        fresh.copyWorkflowStampsFrom(null);
        assertNull(fresh.getApprovedBy());
    }

    // ------------------------------------------------------------------ service

    @Test
    void cancelNeedsAReason() {
        assertThrows(IllegalArgumentException.class, () -> service.cancel(7L, "   "));
        verify(salesReturnRepository, never()).save(any());
    }

    @Test
    void cancelStampsAndAudits() {
        stub(ret(SalesReturnStatus.DRAFT));
        SalesReturn out = service.cancel(7L, " Customer changed mind ");
        assertEquals(SalesReturnStatus.CANCELLED, out.getStatus());
        assertEquals("clerk1", out.getCancelledBy());
        assertNotNull(out.getCancelledAt());
        assertEquals("Customer changed mind", out.getCancellationReason());
        verify(auditLogService).logDomainEvent(eq("SALES_RETURN"), eq("SR-7"), eq("RETURN_CANCELLED"), anyString());
    }

    @Test
    void cancellingACancelledReturnConflicts() {
        stub(ret(SalesReturnStatus.CANCELLED));
        assertThrows(IllegalStateException.class, () -> service.cancel(7L, "again"));
    }

    @Test
    void reopenKeepsTheCancellationHistory() {
        SalesReturn r = ret(SalesReturnStatus.CANCELLED);
        r.setCancelledBy("clerk1");
        r.setCancelledAt(LocalDateTime.now().minusDays(1));
        r.setCancellationReason("Wrong invoice");
        stub(r);

        SalesReturn out = service.reopen(7L);
        assertEquals(SalesReturnStatus.DRAFT, out.getStatus());
        assertEquals("Wrong invoice", out.getCancellationReason());
        verify(auditLogService).logDomainEvent(eq("SALES_RETURN"), eq("SR-7"), eq("RETURN_REOPENED"), anyString());
    }

    @Test
    void onlyCancelledReturnsReopen() {
        stub(ret(SalesReturnStatus.DRAFT));
        assertThrows(IllegalStateException.class, () -> service.reopen(7L));
    }

    @Test
    void approvedReturnsStillRefuseEveryChangeWithTheOriginalMessage() {
        stub(ret(SalesReturnStatus.APPROVED));
        ResponseStatusException ex = assertThrows(ResponseStatusException.class, () -> service.cancel(7L, "late"));
        assertEquals(HttpStatus.BAD_REQUEST, ex.getStatusCode());
    }

    @Test
    void reversedReturnsCannotBeDeleted() {
        stub(ret(SalesReturnStatus.REVERSED));
        ResponseStatusException ex = assertThrows(ResponseStatusException.class, () -> service.deleteReturn(7L));
        assertEquals(HttpStatus.CONFLICT, ex.getStatusCode());
        verify(salesReturnRepository, never()).deleteById(any());
    }

    // ------------------------------------------------------------------ fixtures

    private void stub(SalesReturn r) {
        when(salesReturnRepository.findByIdForUpdate(7L)).thenReturn(Optional.of(r));
        when(salesReturnRepository.findByIdWithItems(7L)).thenReturn(Optional.of(r));
    }

    private static SalesReturn ret(SalesReturnStatus status) {
        SalesReturn r = new SalesReturn();
        r.setId(7L);
        r.setReturnNumber("SR-7");
        r.setStatus(status);
        r.setItems(new ArrayList<>());
        return r;
    }
}
