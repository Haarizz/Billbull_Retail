package com.billbull.backend.purchase.lpo;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.when;

import java.util.Optional;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import com.billbull.backend.inventory.warehouse.LocationControlMode;
import com.billbull.backend.inventory.warehouse.ReceivingLocationService;
import com.billbull.backend.inventory.warehouse.Warehouse;
import com.billbull.backend.inventory.warehouse.WarehouseLocationFixtures;

/** An LPO only names a delivery location; only BIN_DIRECT still demands a header bin. */
@ExtendWith(MockitoExtension.class)
class LpoLocationControlTest {

    @Mock private LpoRepository repository;
    @Mock private ReceivingLocationService receivingLocationService;
    @Mock private com.billbull.backend.purchase.lpo.workflow.ApprovalWorkflowService approvalWorkflowService;
    @Mock private com.billbull.backend.settings.branch.BranchAccessService branchAccessService;
    @Mock private com.billbull.backend.common.ownership.OwnershipAccessService ownershipAccessService;
    @Mock private com.billbull.backend.purchase.vendor.VendorValidationService vendorValidationService;
    @Mock private com.billbull.backend.notification.NotificationEventPublisher notifPublisher;

    @InjectMocks private LpoService service;

    private Warehouse main;

    @BeforeEach
    void setUp() {
        main = WarehouseLocationFixtures.warehouse(7L, "Main");
    }

    @Test
    void binManagedLpoCanBeSubmittedWithTheWarehouseOnly() {
        Lpo lpo = draftLpo();
        when(receivingLocationService.effectiveMode(main)).thenReturn(LocationControlMode.BIN_MANAGED);

        assertDoesNotThrow(() -> service.submitForApproval(1L));
        assertEquals(LpoStatus.PENDING_APPROVAL, lpo.getStatus());
    }

    @Test
    void warehouseOnlyLpoCanBeSubmittedWithTheWarehouseOnly() {
        draftLpo();
        when(receivingLocationService.effectiveMode(main)).thenReturn(LocationControlMode.WAREHOUSE_ONLY);
        assertDoesNotThrow(() -> service.submitForApproval(1L));
    }

    @Test
    void binDirectLpoStillNeedsTheFullLocation() {
        draftLpo();
        when(receivingLocationService.effectiveMode(main)).thenReturn(LocationControlMode.BIN_DIRECT);

        IllegalArgumentException ex = assertThrows(IllegalArgumentException.class, () -> service.submitForApproval(1L));
        assertEquals("Zone is required before submitting LPO for approval", ex.getMessage());
    }

    private Lpo draftLpo() {
        Lpo lpo = new Lpo();
        lpo.setId(1L);
        lpo.setStatus(LpoStatus.DRAFT);
        lpo.setWarehouse(main);
        when(repository.findById(1L)).thenReturn(Optional.of(lpo));
        return lpo;
    }
}
