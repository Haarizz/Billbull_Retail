package com.billbull.backend.sales.delivery;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.lang.reflect.Constructor;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;

import com.billbull.backend.sales.settings.SalesSettings;
import com.billbull.backend.sales.settings.SalesSettingsService;
import com.billbull.backend.sales.stockstrategy.StockDeductionStrategyService;

/**
 * The Delivery Note preview's workflow: who dispatched / delivered / cancelled a note, and the
 * transitions the server refuses. Stock and revenue recognition are covered by
 * DeliveryNoteRecognitionTest; these cover the steps around them.
 */
class DeliveryNoteWorkflowTest {

    private final Map<Class<?>, Object> mocks = new HashMap<>();
    private DeliveryNoteService service;
    private DeliveryNoteRepository repo;

    @BeforeEach
    void setUp() throws Exception {
        Constructor<?> ctor = DeliveryNoteService.class.getConstructors()[0];
        Object[] args = new Object[ctor.getParameterCount()];
        Class<?>[] types = ctor.getParameterTypes();
        for (int i = 0; i < types.length; i++) {
            Object m = mock(types[i]);
            mocks.put(types[i], m);
            args[i] = m;
        }
        service = (DeliveryNoteService) ctor.newInstance(args);
        repo = (DeliveryNoteRepository) mocks.get(DeliveryNoteRepository.class);
        when(((SalesSettingsService) mocks.get(SalesSettingsService.class)).getSettings()).thenReturn(new SalesSettings());
        // No stock deduction in this mode, so dispatch/deliver reduce to the status steps.
        when(((StockDeductionStrategyService) mocks.get(StockDeductionStrategyService.class))
                .canDeliveryNoteDeductStock()).thenReturn(false);
        when(repo.save(any())).thenAnswer(inv -> inv.getArgument(0));

        SecurityContextHolder.getContext().setAuthentication(
                new UsernamePasswordAuthenticationToken("store1", "n/a", new ArrayList<>()));
    }

    @AfterEach
    void signOut() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void dispatchStampsWhoReleasedTheGoods() {
        stub(note(DeliveryNoteStatus.DRAFT));
        DeliveryNoteResponse r = service.markDispatched(9L);
        assertEquals(DeliveryNoteStatus.DISPATCHED, r.status);
        assertEquals("store1", r.dispatchedBy);
        assertNotNull(r.dispatchedAt);
    }

    @Test
    void deliveryStampsTheRecorderSeparatelyFromTheReceiver() {
        stub(note(DeliveryNoteStatus.DISPATCHED));
        DeliveryNoteResponse r = service.markDelivered(9L, "Ahmed (gate)", "  Left with security  ");
        assertEquals(DeliveryNoteStatus.DELIVERED, r.status);
        assertEquals("Ahmed (gate)", r.receivedBy);
        assertEquals("store1", r.deliveredBy);
        assertNotNull(r.deliveredAt);
        assertEquals("Left with security", r.deliveryRemarks);
    }

    @Test
    void cancelStampsTheReason() {
        stub(note(DeliveryNoteStatus.DISPATCHED));
        DeliveryNoteResponse r = service.cancel(9L, " Customer refused ");
        assertEquals(DeliveryNoteStatus.CANCELLED, r.status);
        assertEquals("store1", r.cancelledBy);
        assertEquals("Customer refused", r.cancellationReason);
    }

    @Test
    void cancellingACancelledNoteConflicts() {
        stub(note(DeliveryNoteStatus.CANCELLED));
        assertThrows(IllegalStateException.class, () -> service.cancel(9L, "again"));
        verify(repo, never()).save(any());
    }

    @Test
    void sourceCancellationSkipsNotesAlreadyCancelled() {
        DeliveryNote live = note(DeliveryNoteStatus.DRAFT);
        DeliveryNote dead = note(DeliveryNoteStatus.CANCELLED);
        dead.setId(10L);
        stub(live);
        when(repo.findBySourceDocumentTypeAndSourceDocumentId("SALES_INVOICE", 77L)).thenReturn(List.of(live, dead));

        service.cancelBySourceDocument("SALES_INVOICE", 77L);

        assertEquals(DeliveryNoteStatus.CANCELLED, live.getStatus());
        assertEquals("Source SALES_INVOICE #77 was cancelled", live.getCancellationReason());
        assertNull(dead.getCancelledBy());
        verify(repo, never()).findById(10L);
    }

    @Test
    void dispatchedAndDeliveredNotesCannotBeDeleted() {
        stub(note(DeliveryNoteStatus.DELIVERED));
        assertThrows(IllegalStateException.class, () -> service.delete(9L));
        stub(note(DeliveryNoteStatus.DISPATCHED));
        assertThrows(IllegalStateException.class, () -> service.delete(9L));
        verify(repo, never()).delete(any());
    }

    @Test
    void draftNotesCanStillBeDeleted() {
        DeliveryNote dn = note(DeliveryNoteStatus.DRAFT);
        stub(dn);
        service.delete(9L);
        verify(repo).delete(dn);
    }

    private void stub(DeliveryNote dn) {
        when(repo.findById(dn.getId())).thenReturn(Optional.of(dn));
    }

    private static DeliveryNote note(DeliveryNoteStatus status) {
        DeliveryNote dn = new DeliveryNote();
        dn.setId(9L);
        dn.setDnNumber("DN-9");
        dn.setStatus(status);
        dn.setItems(new ArrayList<>());
        return dn;
    }
}
