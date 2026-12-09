package com.billbull.backend.pos.offline;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.transaction.PlatformTransactionManager;

import com.billbull.backend.pos.audit.PosAuditService;
import com.billbull.backend.settings.branch.BranchAccessService;
import com.fasterxml.jackson.databind.ObjectMapper;

@ExtendWith(MockitoExtension.class)
class PosOfflineReviewServiceTest {

    @Mock PosOfflineRepository repo;
    @Mock PosOfflineIngestService ingest;
    @Mock PosOfflineLeaseService leaseService;
    @Mock BranchAccessService branchAccess;
    @Mock PosAuditService audit;
    @Mock PlatformTransactionManager transactions;

    private final UUID id = UUID.randomUUID();
    private PosOfflineReviewService service;

    @BeforeEach
    void setUp() {
        service = new PosOfflineReviewService(repo, ingest, leaseService, branchAccess, audit, new ObjectMapper(), transactions);
        lenient().when(branchAccess.currentUserHasRole(any(String[].class))).thenReturn(true);
        lenient().when(leaseService.currentBranchId()).thenReturn(1L);
    }

    @Test
    void aHeldSaleIsApprovedThenSentThroughTheOrdinaryPostStep() {
        stored("HELD", 1L);
        when(ingest.post(id)).thenReturn(new PosOfflineIngestService.Result(id.toString(), 1L, "POSTED", null, null, 9L, "INV-9"));

        assertEquals("POSTED", service.post(id, " checked with cashier ").get("status"));

        var order = inOrder(repo, ingest);
        order.verify(repo).markApproved(org.mockito.ArgumentMatchers.eq(id), anyString(),
                org.mockito.ArgumentMatchers.eq("checked with cashier"));
        order.verify(ingest).post(id);
    }

    @Test
    void aBlockedSaleCanBeResolvedWithoutPosting() {
        stored("BLOCKED", 1L);
        assertEquals("RESOLVED", service.resolve(id, "rung again online, INV-12").get("status"));
        verify(repo).markResolved(org.mockito.ArgumentMatchers.eq(id), anyString(),
                org.mockito.ArgumentMatchers.eq("rung again online, INV-12"));
        verify(ingest, never()).post(any());
    }

    @Test
    void aSaleStillWaitingToPostCannotBeResolved() {
        stored("RECEIVED", 1L);
        assertCode("OFFLINE_RECORD_NOT_RESOLVABLE", () -> service.resolve(id, "x"));
        verify(repo, never()).markResolved(any(), any(), any());
    }

    @Test
    void aPostedSaleIsClosedToBothActions() {
        stored("POSTED", 1L);
        assertCode("OFFLINE_RECORD_CLOSED", () -> service.post(id, "x"));
        assertCode("OFFLINE_RECORD_CLOSED", () -> service.resolve(id, "x"));
        verify(ingest, never()).post(any());
    }

    @Test
    void anotherBranchsSaleIsRefused() {
        stored("HELD", 2L);
        assertCode("BRANCH_CONTEXT", () -> service.post(id, "x"));
        verify(ingest, never()).post(any());
    }

    @Test
    void onlyAnAdministratorWithAReasonMayAct() {
        assertCode("REASON_REQUIRED", () -> service.resolve(id, "  "));
        when(branchAccess.currentUserHasRole(any(String[].class))).thenReturn(false);
        assertCode("OFFLINE_REVIEW_ADMIN_ONLY", () -> service.post(id, "x"));
        verify(repo, never()).lockSale(any());
    }

    @Test
    void statesLeaveOutOtherBranchesAndUnknownRecords() {
        UUID other = UUID.randomUUID();
        UUID unknown = UUID.randomUUID();
        when(repo.findSale(id)).thenReturn(Optional.of(sale(id, "RESOLVED", 1L)));
        when(repo.findSale(other)).thenReturn(Optional.of(sale(other, "HELD", 2L)));
        when(repo.findSale(unknown)).thenReturn(Optional.empty());

        var states = service.states(List.of(id, other, unknown));

        assertEquals(1, states.size());
        assertEquals("RESOLVED", states.get(0).get("status"));
    }

    // PosAuditService saves an unknown action name as SUPERVISOR_OVERRIDE without complaint.
    @Test
    void reviewEventsAreKnownAuditActions() {
        stored("HELD", 1L);
        when(ingest.post(id)).thenReturn(new PosOfflineIngestService.Result(id.toString(), 1L, "POSTED", null, null, 9L, "INV-9"));
        service.post(id, "x");
        service.resolve(id, "x");

        var events = org.mockito.ArgumentCaptor.forClass(String.class);
        verify(audit, org.mockito.Mockito.times(2)).logSessionEvent(any(), any(), any(), events.capture(), any());
        events.getAllValues().forEach(com.billbull.backend.pos.audit.PosAuditAction::valueOf);
    }

    private void assertCode(String code, org.junit.jupiter.api.function.Executable action) {
        var refusal = assertThrows(PosOfflineRefusal.class, action);
        assertEquals(code, refusal.body().get("code"));
    }

    private void stored(String state, Long branchId) {
        when(repo.lockSale(id)).thenReturn(Optional.of(sale(id, state, branchId)));
    }

    private static PosOfflineRepository.OfflineSale sale(UUID id, String state, Long branchId) {
        return new PosOfflineRepository.OfflineSale(id, UUID.randomUUID(), UUID.randomUUID(), 1L, "off-" + id, "sha",
                "{}", "sig", branchId, "T1", 58L, 10000L, Instant.now(), Instant.now(), state, null, null, null, null, 0, "cashier");
    }
}
