package com.billbull.backend.presence;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;

import com.billbull.backend.presence.SalesPulseService.SaleRow;

class SalesPulseServiceTest {

    private static final LocalDateTime NOW = LocalDateTime.of(2026, 12, 10, 14, 30);

    @Test
    @SuppressWarnings("unchecked")
    void totalsSplitByChannelAndSkipDraftsAndCancellations() {
        List<SaleRow> rows = List.of(
                sale(NOW.minusHours(5), "100.00", true, "Main", "Cash", 1L, "asma"),
                sale(NOW.minusMinutes(40), "50.50", false, "Main", "Card", 2L, "ravi"),
                sale(NOW.minusMinutes(5), "20.00", true, "Mall", "Cash", 1L, "asma"),
                row(NOW.minusMinutes(3), "999.00", "DRAFT"),
                row(NOW.minusMinutes(2), "999.00", "CANCELLED"));

        Map<String, Object> out = SalesPulseService.aggregateToday(rows, NOW);
        Map<String, Object> today = (Map<String, Object>) out.get("today");

        assertEquals(3L, today.get("invoices"));
        assertEquals(new BigDecimal("170.50"), today.get("amount"));
        assertEquals(new BigDecimal("56.83"), today.get("avgTicket"));
        assertEquals(2L, today.get("posInvoices"));
        assertEquals(new BigDecimal("120.00"), today.get("posAmount"));
        assertEquals(1L, today.get("backOfficeInvoices"));
        assertEquals(new BigDecimal("50.50"), today.get("backOfficeAmount"));
        assertEquals(1L, today.get("drafts"));
        assertEquals(1L, today.get("cancelled"));
        assertEquals(1L, today.get("last15MinInvoices"));
        assertEquals(2L, today.get("lastHourInvoices"));
        assertEquals(new BigDecimal("20.00"), today.get("lastSaleAmount"));
        assertEquals("POS", today.get("lastSaleChannel"));
        assertEquals("Mall", today.get("lastSaleBranch"));

        List<Map<String, Object>> hourly = (List<Map<String, Object>>) out.get("hourly");
        assertEquals(24, hourly.size());
        assertEquals(1L, hourly.get(9).get("invoices"));
        assertEquals(1L, hourly.get(13).get("invoices"));
        assertEquals(new BigDecimal("20.00"), hourly.get(14).get("amount"));

        List<Map<String, Object>> branches = (List<Map<String, Object>>) out.get("byBranch");
        assertEquals("Main", branches.get(0).get("name"));
        assertEquals(new BigDecimal("150.50"), branches.get(0).get("amount"));

        List<Map<String, Object>> cashiers = (List<Map<String, Object>>) out.get("byCashier");
        assertEquals("asma", cashiers.get(0).get("username"));
        assertEquals(2L, cashiers.get(0).get("invoices"));

        List<Map<String, Object>> payments = (List<Map<String, Object>>) out.get("byPayment");
        assertEquals("Cash", payments.get(0).get("mode"));
    }

    @Test
    @SuppressWarnings("unchecked")
    void quietDayIsZeroNotMissing() {
        Map<String, Object> out = SalesPulseService.aggregateToday(List.of(), NOW);
        Map<String, Object> today = (Map<String, Object>) out.get("today");
        assertEquals(0L, today.get("invoices"));
        assertEquals(BigDecimal.ZERO, today.get("avgTicket"));
        assertNull(today.get("lastSaleAt"));
        assertEquals(List.of(), out.get("byBranch"));
    }

    @Test
    void blankPaymentModeIsLabelled() {
        assertEquals("Not set", SalesPulseService.paymentLabel(" "));
        assertEquals("Not set", SalesPulseService.paymentLabel(null));
        assertEquals("Visa", SalesPulseService.paymentLabel(" Visa "));
    }

    private static SaleRow sale(LocalDateTime at, String total, boolean pos, String branch, String mode, Long userId, String user) {
        return new SaleRow(at, new BigDecimal(total), BigDecimal.ZERO, "PAID", pos, pos ? 7L : null, branch, mode,
                userId, user, null);
    }

    private static SaleRow row(LocalDateTime at, String total, String status) {
        return new SaleRow(at, new BigDecimal(total), BigDecimal.ZERO, status, true, null, "Main", "Cash", 1L, "asma", null);
    }
}
