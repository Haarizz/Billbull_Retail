package com.billbull.backend.purchase.grn;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Optional;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;

import com.billbull.backend.common.ownership.OwnershipAccessService;
import com.billbull.backend.inventory.warehouse.LocationControlMode;
import com.billbull.backend.inventory.warehouse.ReceivingLocationService;
import com.billbull.backend.purchase.vendor.VendorValidationService;
import com.billbull.backend.settings.branch.BranchAccessService;

/** GRN QC approval workflow: submit -> approve / reject (back to draft), with who/when stamps. */
@ExtendWith(MockitoExtension.class)
class GrnQcWorkflowTest {

    @Mock private GrnRepository grnRepo;
    @Mock private BranchAccessService branchAccessService;
    @Mock private OwnershipAccessService ownershipAccessService;
    @Mock private VendorValidationService vendorValidationService;
    @Mock private ReceivingLocationService receivingLocationService;

    private GrnService service;

    @BeforeEach
    void setUp() {
        service = new GrnService(
                null, grnRepo, null, null, null,
                null, null, null, null, null,
                null, null, branchAccessService, ownershipAccessService, null,
                null, null, null, null, null,
                null, null, vendorValidationService, receivingLocationService);
        lenient().when(receivingLocationService.effectiveMode(any())).thenReturn(LocationControlMode.WAREHOUSE_ONLY);
        SecurityContextHolder.getContext().setAuthentication(
                new UsernamePasswordAuthenticationToken("qc.user", null, List.of()));
    }

    @AfterEach
    void clearAuth() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void submitStampsSubmitterAndClearsAnEarlierRejection() {
        GrnEntity grn = grn(GrnStatus.DRAFT, QcStatus.NOT_STARTED);
        grn.setQcRejected(true);
        grn.setQcRemarks("Short by 2");

        service.submitQc(9L);

        assertEquals(GrnStatus.QC_PENDING, grn.getStatus());
        assertEquals("qc.user", grn.getQcSubmittedBy());
        assertNotNull(grn.getQcSubmittedAt());
        assertNull(grn.getQcRejected());
        assertNull(grn.getQcRemarks());
    }

    @Test
    void approveStampsApproverAndRemarks() {
        GrnEntity grn = grn(GrnStatus.QC_PENDING, QcStatus.IN_PROGRESS);

        service.approveQc(9L, "  Counted and checked  ");

        assertEquals(GrnStatus.QC_COMPLETED, grn.getStatus());
        assertEquals(QcStatus.COMPLETED, grn.getQcStatus());
        assertEquals("qc.user", grn.getQcDecidedBy());
        assertEquals("Counted and checked", grn.getQcRemarks());
        assertFalse(grn.getQcRejected());
    }

    @Test
    void rejectSendsTheGrnBackToDraftWithTheReason() {
        GrnEntity grn = grn(GrnStatus.QC_PENDING, QcStatus.IN_PROGRESS);

        service.rejectQc(9L, "Two cartons damaged");

        assertEquals(GrnStatus.DRAFT, grn.getStatus());
        assertEquals(QcStatus.NOT_STARTED, grn.getQcStatus());
        assertTrue(grn.getQcRejected());
        assertEquals("Two cartons damaged", grn.getQcRemarks());
        assertEquals("qc.user", grn.getQcDecidedBy());
    }

    @Test
    void rejectNeedsAReason() {
        GrnEntity grn = grn(GrnStatus.QC_PENDING, QcStatus.IN_PROGRESS);

        assertThrows(IllegalArgumentException.class, () -> service.rejectQc(9L, "  "));
        assertEquals(GrnStatus.QC_PENDING, grn.getStatus());
    }

    @Test
    void onlyAGrnAwaitingQcCanBeRejected() {
        grn(GrnStatus.QC_COMPLETED, QcStatus.COMPLETED);

        assertThrows(IllegalStateException.class, () -> service.rejectQc(9L, "Late"));
    }

    private GrnEntity grn(GrnStatus status, QcStatus qcStatus) {
        GrnEntity grn = new GrnEntity();
        grn.setId(9L);
        grn.setGrnNo("GRN-1");
        grn.setStatus(status);
        grn.setQcStatus(qcStatus);
        when(grnRepo.findById(9L)).thenReturn(Optional.of(grn));
        return grn;
    }
}
