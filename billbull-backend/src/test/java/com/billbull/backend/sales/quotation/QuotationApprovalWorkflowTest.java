package com.billbull.backend.sales.quotation;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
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
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/**
 * Quotation approval workflow (Transaction Preview): strict submit / approve / reject / reopen
 * transitions and the workflow stamps every status path records.
 */
class QuotationApprovalWorkflowTest {

    private QuotationRepository repo;
    private QuotationService service;

    @BeforeEach
    void setUp() {
        repo = mock(QuotationRepository.class);
        com.billbull.backend.sales.settings.SalesSettingsService settings =
                mock(com.billbull.backend.sales.settings.SalesSettingsService.class);
        service = new QuotationService(
                repo,
                new com.fasterxml.jackson.databind.ObjectMapper(),
                mock(com.billbull.backend.inventory.product.ProductRepository.class),
                mock(com.billbull.backend.inventory.product.ProductPricingRepository.class),
                mock(com.billbull.backend.inventory.product.ProductTaxRepository.class),
                mock(com.billbull.backend.inventory.product.ProductInventoryPolicyRepository.class),
                mock(com.billbull.backend.purchase.stockmovement.StockMovementRepository.class),
                mock(com.billbull.backend.sales.salesorder.SalesOrderRepository.class),
                mock(com.billbull.backend.sales.invoice.SalesInvoiceRepository.class),
                mock(com.billbull.backend.inventory.product.ProductPackingRepository.class),
                mock(com.billbull.backend.inventory.product.ProductMediaRepository.class),
                mock(com.billbull.backend.inventory.product.ProductBarcodeRepository.class),
                mock(com.billbull.backend.customer.inquiries.CustomerInquiryRepository.class),
                mock(com.billbull.backend.customer.inquiries.InquiryFollowUpRepository.class),
                settings,
                mock(com.billbull.backend.sales.settings.SalesDocumentNumberingService.class),
                mock(com.billbull.backend.settings.branch.BranchAccessService.class),
                new com.billbull.backend.common.ownership.OwnershipAccessService(
                        mock(com.billbull.backend.security.RolePermissionRepository.class), false));
        when(repo.save(any(Quotation.class))).thenAnswer(inv -> inv.getArgument(0));
    }

    @Test
    void submitMovesADraftToPendingAndStampsTheSubmitter() {
        Quotation q = quotation(QuotationStatus.DRAFT);
        q.setRejectedBy("boss");
        q.setRejectedAt(LocalDateTime.now().minusDays(1));
        q.setRejectionReason("Price too low");

        service.submitForApproval(5L, "sales1");

        assertEquals(QuotationStatus.PENDING_APPROVAL, q.getStatus());
        assertEquals("sales1", q.getSubmittedBy());
        assertNotNull(q.getSubmittedAt());
        // A fresh submission starts a fresh decision.
        assertNull(q.getRejectedBy());
        assertNull(q.getRejectionReason());
    }

    @Test
    void anExpiredQuotationCannotBeSubmitted() {
        Quotation q = quotation(QuotationStatus.DRAFT);
        q.setValidTill(LocalDate.now().minusDays(1));

        assertThrows(IllegalStateException.class, () -> service.submitForApproval(5L, "sales1"));
        assertEquals(QuotationStatus.DRAFT, q.getStatus());
        verify(repo, never()).save(any());
    }

    @Test
    void approveStampsTheApproverAndRemarks() {
        Quotation q = quotation(QuotationStatus.PENDING_APPROVAL);
        q.setSubmittedBy("sales1");

        service.approve(5L, "manager", "  Margin checked  ");

        assertEquals(QuotationStatus.APPROVED, q.getStatus());
        assertEquals("manager", q.getApprovedBy());
        assertNotNull(q.getApprovedAt());
        assertEquals("Margin checked", q.getApprovalRemarks());
        assertEquals("sales1", q.getSubmittedBy(), "approval keeps the submission stamp");
        assertNotNull(q.getValidTill(), "approval defaults Valid Till");
    }

    @Test
    void onlyAPendingQuotationCanBeApprovedOrRejected() {
        quotation(QuotationStatus.DRAFT);

        assertThrows(IllegalStateException.class, () -> service.approve(5L, "manager", null));
        assertThrows(IllegalStateException.class, () -> service.reject(5L, "manager", "No"));
    }

    @Test
    void rejectNeedsAReasonAndRecordsIt() {
        Quotation q = quotation(QuotationStatus.PENDING_APPROVAL);

        assertThrows(IllegalArgumentException.class, () -> service.reject(5L, "manager", "  "));
        assertEquals(QuotationStatus.PENDING_APPROVAL, q.getStatus());

        service.reject(5L, "manager", " Discount above limit ");

        assertEquals(QuotationStatus.REJECTED, q.getStatus());
        assertEquals("manager", q.getRejectedBy());
        assertEquals("Discount above limit", q.getRejectionReason());
    }

    @Test
    void reopenReturnsARejectedQuotationToDraftKeepingTheReason() {
        Quotation q = quotation(QuotationStatus.REJECTED);
        q.setSubmittedBy("sales1");
        q.setRejectedBy("manager");
        q.setRejectionReason("Discount above limit");

        service.reopen(5L, "sales1");

        assertEquals(QuotationStatus.DRAFT, q.getStatus());
        assertNull(q.getSubmittedBy());
        assertEquals("Discount above limit", q.getRejectionReason(), "reason stays visible on the draft");
    }

    @Test
    void anApprovedQuotationCannotBeReopened() {
        quotation(QuotationStatus.APPROVED);

        assertThrows(IllegalStateException.class, () -> service.reopen(5L, "sales1"));
    }

    @Test
    void legacyStatusEndpointStampsTooAndIgnoresNoOpChanges() {
        Quotation q = quotation(QuotationStatus.DRAFT);

        service.updateStatus(5L, QuotationStatus.APPROVED, "manager");
        assertEquals("manager", q.getApprovedBy());

        LocalDateTime first = q.getApprovedAt();
        service.updateStatus(5L, QuotationStatus.APPROVED, "someoneElse");
        assertEquals("manager", q.getApprovedBy(), "re-setting the same status is not a new decision");
        assertEquals(first, q.getApprovedAt());
    }

    @Test
    void savingAsApprovedOrRejectedIsADecision() {
        Quotation stored = quotation(QuotationStatus.PENDING_APPROVAL);

        Quotation incoming = new Quotation();
        incoming.setId(5L);
        incoming.setStatus(QuotationStatus.APPROVED);
        assertTrue(service.isDecisionTransition(incoming));

        incoming.setStatus(QuotationStatus.PENDING_APPROVAL);
        assertFalse(service.isDecisionTransition(incoming));

        stored.setStatus(QuotationStatus.APPROVED);
        incoming.setStatus(QuotationStatus.APPROVED);
        assertFalse(service.isDecisionTransition(incoming), "editing an already approved quotation is not a decision");

        Quotation created = new Quotation();
        created.setStatus(QuotationStatus.REJECTED);
        assertTrue(service.isDecisionTransition(created));
    }

    @Test
    void stampTransitionToDraftClearsApprovalButKeepsRejection() {
        Quotation q = new Quotation();
        q.setStatus(QuotationStatus.DRAFT);
        q.setSubmittedBy("sales1");
        q.setApprovedBy("manager");
        q.setRejectionReason("old reason");

        QuotationService.stampTransition(q, QuotationStatus.APPROVED, "sales1", null);

        assertNull(q.getSubmittedBy());
        assertNull(q.getApprovedBy());
        assertEquals("old reason", q.getRejectionReason());
    }

    @Test
    void copyWorkflowStampsFromNullClearsEverything() {
        Quotation q = new Quotation();
        q.setSubmittedBy("a");
        q.setApprovedBy("b");
        q.setRejectedBy("c");
        q.setApprovalRemarks("d");
        q.setRejectionReason("e");

        q.copyWorkflowStampsFrom(null);

        assertNull(q.getSubmittedBy());
        assertNull(q.getApprovedBy());
        assertNull(q.getRejectedBy());
        assertNull(q.getApprovalRemarks());
        assertNull(q.getRejectionReason());
    }

    // ---- fixtures ----

    private Quotation quotation(QuotationStatus status) {
        Quotation q = new Quotation();
        q.setId(5L);
        q.setQtnNo("QTN-0005");
        q.setStatus(status);
        q.setValidTill(null);
        QuotationItem line = new QuotationItem();
        line.setDescription("Service visit");
        line.setQuantity(new BigDecimal("1"));
        line.setPrice(new BigDecimal("100"));
        List<QuotationItem> items = new ArrayList<>();
        items.add(line);
        q.setItems(items);
        when(repo.findById(5L)).thenReturn(Optional.of(q));
        return q;
    }
}
