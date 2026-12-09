package com.billbull.backend.purchase.lpo;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.LocalDateTime;
import java.util.Optional;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

/** APPROVED -> SENT_TO_VENDOR, and only approved LPOs may be emailed to the vendor. */
@ExtendWith(MockitoExtension.class)
class LpoSentToVendorTest {

    @Mock private LpoRepository repository;
    @Mock private com.billbull.backend.settings.branch.BranchAccessService branchAccessService;
    @Mock private com.billbull.backend.common.ownership.OwnershipAccessService ownershipAccessService;

    @InjectMocks private LpoService service;

    @Test
    void emailingAnApprovedLpoMarksItSentWithTheStamp() {
        Lpo lpo = lpo(LpoStatus.APPROVED);

        assertTrue(service.markSentToVendor(1L, "buyer1", "EMAIL", " vendor@example.com "));

        assertEquals(LpoStatus.SENT_TO_VENDOR, lpo.getStatus());
        assertEquals("buyer1", lpo.getSentToVendorBy());
        assertEquals("EMAIL", lpo.getSentToVendorVia());
        assertEquals("vendor@example.com", lpo.getSentToVendorEmail());
        assertNotNull(lpo.getSentToVendorAt());
        verify(repository).save(lpo);
    }

    @Test
    void manualMarkRecordsNoRecipient() {
        Lpo lpo = lpo(LpoStatus.APPROVED);

        assertTrue(service.markSentToVendor(1L, "buyer1", "MANUAL", null));

        assertEquals(LpoStatus.SENT_TO_VENDOR, lpo.getStatus());
        assertEquals("MANUAL", lpo.getSentToVendorVia());
        assertNull(lpo.getSentToVendorEmail());
    }

    @Test
    void reSendingKeepsTheFirstStampAndStatusButUpdatesTheRecipient() {
        Lpo lpo = lpo(LpoStatus.PARTIALLY_RECEIVED);
        LocalDateTime first = LocalDateTime.of(2026, 12, 1, 9, 0);
        lpo.setSentToVendorAt(first);
        lpo.setSentToVendorBy("buyer1");
        lpo.setSentToVendorVia("MANUAL");

        assertFalse(service.markSentToVendor(1L, "buyer2", "EMAIL", "new@example.com"));

        assertEquals(LpoStatus.PARTIALLY_RECEIVED, lpo.getStatus());
        assertSame(first, lpo.getSentToVendorAt());
        assertEquals("buyer1", lpo.getSentToVendorBy());
        assertEquals("new@example.com", lpo.getSentToVendorEmail());
    }

    @Test
    void manualMarkOnAnAlreadySentLpoChangesNothing() {
        lpo(LpoStatus.SENT_TO_VENDOR);
        assertFalse(service.markSentToVendor(1L, "buyer1", "MANUAL", null));
        verify(repository, never()).save(any());
    }

    @ParameterizedTest
    @EnumSource(value = LpoStatus.class, names = {"DRAFT", "PENDING_APPROVAL", "CANCELLED"})
    void unapprovedLpoCannotBeSentOrEmailed(LpoStatus status) {
        Lpo lpo = lpo(status);

        assertThrows(IllegalStateException.class, () -> service.markSentToVendor(1L, "buyer1", "MANUAL", null));
        assertThrows(IllegalStateException.class, () -> service.getForVendorEmail(1L));
        assertEquals(status, lpo.getStatus());
        verify(repository, never()).save(any());
    }

    @ParameterizedTest
    @EnumSource(value = LpoStatus.class, names = {"APPROVED", "SENT_TO_VENDOR", "PARTIALLY_RECEIVED", "COMPLETED"})
    void approvedOnwardCanBeEmailed(LpoStatus status) {
        Lpo lpo = lpo(status);
        assertSame(lpo, service.getForVendorEmail(1L));
    }

    private Lpo lpo(LpoStatus status) {
        Lpo lpo = new Lpo();
        lpo.setLpoNumber("LPO-2026-0002");
        lpo.setStatus(status);
        when(repository.findById(1L)).thenReturn(Optional.of(lpo));
        return lpo;
    }
}
