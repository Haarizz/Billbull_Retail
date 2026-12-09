package com.billbull.backend.purchase.invoice;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.when;

import java.math.BigDecimal;
import java.util.List;
import java.util.Optional;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import com.billbull.backend.common.ownership.OwnershipAccessService;
import com.billbull.backend.inventory.product.ProductMediaRepository;
import com.billbull.backend.inventory.warehouse.Warehouse;
import com.billbull.backend.purchase.payment.PaymentVoucherService;
import com.billbull.backend.purchase.vendor.VendorValidationService;
import com.billbull.backend.settings.branch.BranchAccessService;

/** Purchase Invoice approval workflow: reject sends a pending invoice back to draft with a reason. */
@ExtendWith(MockitoExtension.class)
class PurchaseInvoiceApprovalWorkflowTest {

    @Mock private VendorValidationService vendorValidationService;
    @Mock private BranchAccessService branchAccessService;
    @Mock private OwnershipAccessService ownershipAccessService;
    @Mock private PurchaseInvoiceRepository purchaseInvoiceRepository;
    @Mock private PaymentVoucherService paymentVoucherService;
    @Mock private ProductMediaRepository productMediaRepository;
    @Mock private com.billbull.backend.inventory.warehouse.ReceivingLocationService receivingLocationService;

    @InjectMocks
    private PurchaseInvoiceService service;

    @BeforeEach
    void setUp() {
        lenient().when(paymentVoucherService.getPostedAmountForInvoice(anyLong())).thenReturn(BigDecimal.ZERO);
        lenient().when(paymentVoucherService.getReservedChequeAmountForInvoice(any(), any())).thenReturn(BigDecimal.ZERO);
        lenient().when(productMediaRepository.findPrimaryByProductCodesIn(any())).thenReturn(List.of());
        lenient().when(receivingLocationService.effectiveMode(any()))
                .thenReturn(com.billbull.backend.inventory.warehouse.LocationControlMode.WAREHOUSE_ONLY);
    }

    @Test
    void rejectSendsThePendingInvoiceBackToDraftWithTheReason() {
        PurchaseInvoice inv = invoice(InvoiceStatus.PENDING_APPROVAL);

        PurchaseInvoiceResponse res = service.reject(10L, "approver", "  Vendor invoice amount differs  ");

        assertEquals(InvoiceStatus.DRAFT, inv.getStatus());
        assertEquals("approver", inv.getRejectedBy());
        assertNotNull(inv.getRejectedAt());
        assertEquals("Vendor invoice amount differs", inv.getRejectionReason());
        assertEquals("Vendor invoice amount differs", res.getRejectionReason());
    }

    @Test
    void rejectNeedsAReason() {
        PurchaseInvoice inv = invoice(InvoiceStatus.PENDING_APPROVAL);

        assertThrows(IllegalArgumentException.class, () -> service.reject(10L, "approver", " "));
        assertEquals(InvoiceStatus.PENDING_APPROVAL, inv.getStatus());
    }

    @Test
    void onlyAPendingInvoiceCanBeRejected() {
        invoice(InvoiceStatus.POSTED);

        assertThrows(IllegalStateException.class, () -> service.reject(10L, "approver", "Late"));
    }

    @Test
    void resubmittingClearsTheEarlierRejection() {
        PurchaseInvoice inv = invoice(InvoiceStatus.DRAFT);
        inv.setVendorInvoiceNo("V-1");
        inv.setWarehouse(new Warehouse());
        inv.setSourceType("AGAINST_GRN");
        inv.setGrnId(5L);
        inv.setRejectedBy("approver");
        inv.setRejectionReason("Wrong price");

        service.submitForApproval(10L, "clerk");

        assertEquals(InvoiceStatus.PENDING_APPROVAL, inv.getStatus());
        assertEquals("clerk", inv.getSubmittedBy());
        assertNull(inv.getRejectedBy());
        assertNull(inv.getRejectionReason());
    }

    private PurchaseInvoice invoice(InvoiceStatus status) {
        PurchaseInvoice inv = new PurchaseInvoice();
        inv.setId(10L);
        inv.setInvoiceNumber("PI-1");
        inv.setStatus(status);
        inv.setGrandTotal(BigDecimal.TEN);
        when(purchaseInvoiceRepository.findById(10L)).thenReturn(Optional.of(inv));
        return inv;
    }
}
