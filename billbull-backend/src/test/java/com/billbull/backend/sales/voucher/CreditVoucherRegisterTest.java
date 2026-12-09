package com.billbull.backend.sales.voucher;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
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
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.domain.Sort;
import org.springframework.http.HttpStatus;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.server.ResponseStatusException;

import com.billbull.backend.financials.generalledger.postingengine.PostingEngineService;
import com.billbull.backend.security.AuditLogService;
import com.billbull.backend.settings.branch.Branch;
import com.billbull.backend.settings.branch.BranchAccessService;

/**
 * The back-office voucher register behind the Credit Voucher preview: branch-scoped list and
 * detail, a cancel that checks the branch before touching the voucher, and the cancel stamps the
 * preview's workflow card shows.
 */
@ExtendWith(MockitoExtension.class)
class CreditVoucherRegisterTest {

    @Mock private CreditVoucherRepository voucherRepository;
    @Mock private CreditVoucherTransactionRepository transactionRepository;
    @Mock private CreditVoucherCodeGenerator codeGenerator;
    @Mock private CreditVoucherPolicy policy;
    @Mock private CreditVoucherExpiryResolver expiryResolver;
    @Mock private PostingEngineService postingEngine;
    @Mock private AuditLogService auditLogService;
    @Mock private BranchAccessService branchAccessService;

    @InjectMocks private CreditVoucherService service;

    @BeforeEach
    void signIn() {
        SecurityContextHolder.getContext().setAuthentication(
                new UsernamePasswordAuthenticationToken("boss", "n/a", new ArrayList<>()));
    }

    @AfterEach
    void signOut() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void theRegisterListsOnlyTheBranchesVouchersAndFiltersByStatus() {
        CreditVoucher mine = voucher(1L, "CV-1", CreditVoucherStatus.ACTIVE);
        CreditVoucher cancelled = voucher(2L, "CV-2", CreditVoucherStatus.CANCELLED);
        CreditVoucher other = voucher(3L, "CV-3", CreditVoucherStatus.ACTIVE);
        List<CreditVoucher> all = List.of(other, cancelled, mine);
        when(voucherRepository.findAll(any(Sort.class))).thenReturn(all);
        when(branchAccessService.filterBranchScopedByBranch(eq(all), any())).thenReturn(List.of(cancelled, mine));

        assertEquals(List.of("CV-2", "CV-1"),
                service.page(0, 30, null, null).getContent().stream().map(r -> r.voucherNumber).toList());
        assertEquals(List.of("CV-2"),
                service.page(0, 30, null, "CANCELLED").getContent().stream().map(r -> r.voucherNumber).toList());
    }

    @Test
    void anotherBranchesVoucherCannotBeOpenedOrCancelled() {
        CreditVoucher v = voucher(1L, "CV-1", CreditVoucherStatus.ACTIVE);
        when(voucherRepository.findById(1L)).thenReturn(Optional.of(v));
        doThrow(new ResponseStatusException(HttpStatus.FORBIDDEN)).when(branchAccessService)
                .assertTransactionBranchAccessible(any(), anyString());

        assertThrows(ResponseStatusException.class, () -> service.getResponse(1L));
        assertThrows(ResponseStatusException.class, () -> service.cancelToResponse(1L, "lost"));
        verify(voucherRepository, never()).save(any());
        verify(postingEngine, never()).createJournalFromCreditVoucherCancellation(any(), any(), any(), any(), any());
    }

    @Test
    void cancellingFromTheRegisterCarriesWhoWhenAndWhy() {
        CreditVoucher v = voucher(1L, "CV-1", CreditVoucherStatus.ACTIVE);
        when(voucherRepository.findById(1L)).thenReturn(Optional.of(v));
        when(voucherRepository.findByIdForUpdate(1L)).thenReturn(Optional.of(v));
        when(voucherRepository.save(any())).thenAnswer(i -> i.getArgument(0));

        CreditVoucherResponse r = service.cancelToResponse(1L, "Customer asked for cash instead");

        assertEquals("CANCELLED", r.status);
        assertEquals("boss", r.cancelledBy);
        assertNotNull(r.cancelledAt);
        assertEquals("Customer asked for cash instead", r.cancelledReason);
        assertEquals(0, BigDecimal.ZERO.compareTo(r.remainingAmount));
    }

    private static CreditVoucher voucher(Long id, String number, CreditVoucherStatus status) {
        CreditVoucher v = new CreditVoucher();
        ReflectionTestUtils.setField(v, "id", id);
        v.setVoucherNumber(number);
        v.setVoucherCode(number + "-CODE");
        v.setOriginalAmount(new BigDecimal("100.00"));
        v.setUsedAmount(BigDecimal.ZERO);
        v.setRemainingAmount(new BigDecimal("100.00"));
        v.setIssueDate(LocalDate.now());
        v.setStatus(status);
        Branch b = new Branch();
        ReflectionTestUtils.setField(b, "id", 1L);
        v.setBranch(b);
        return v;
    }
}
