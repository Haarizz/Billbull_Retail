package com.billbull.backend.presence;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/**
 * Today's selling activity for the control plane's Who's online page: how much the shop has sold,
 * through which channel, branch, payment mode and cashier, against yesterday at the same time.
 *
 * <p>Aggregates only: amounts and counts, branch names and the logins that rang sales up. No
 * customer, product or invoice-level data leaves the tenant. Each section is gathered on its own
 * so one failing query doesn't hide the others.
 *
 * <p>{@code sales_invoices.created_at} is wall-clock time written in the JVM zone (pinned to
 * Asia/Dubai), so "today" is that zone's calendar day, the same one the existing invoice count uses.
 */
@Service
public class SalesPulseService {

    /** Statuses that are not (or no longer) a sale. */
    static final List<String> NOT_A_SALE = List.of("DRAFT", "CANCELLED");
    static final int DAYS = 7;
    static final int TOP = 10;
    /** Safety cap on today's rows read; a shop past this is still summed by SQL for the totals. */
    static final int MAX_ROWS = 20_000;

    private final JdbcTemplate jdbc;

    public SalesPulseService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** One invoice created today, as the aggregation needs it. */
    record SaleRow(LocalDateTime at, BigDecimal total, BigDecimal tax, String status, boolean pos, Long sessionId,
                   String branch, String paymentMode, Long userId, String username, String fullName) {
        boolean isSale() {
            return status == null || !NOT_A_SALE.contains(status);
        }
    }

    public Map<String, Object> snapshot() {
        LocalDateTime now = LocalDateTime.now();
        LocalDate today = now.toLocalDate();
        Map<String, Object> out = new LinkedHashMap<>();
        Map<String, String> errors = new LinkedHashMap<>();
        out.put("businessDate", today.toString());
        out.put("zone", ZoneId.systemDefault().getId());

        try {
            out.put("currency", jdbc.queryForObject(
                    "SELECT coalesce(max(currency), 'AED') FROM company_profile", String.class));
        } catch (RuntimeException e) {
            out.put("currency", "AED");
        }

        try {
            List<SaleRow> rows = jdbc.query("""
                    SELECT i.created_at, i.invoice_total, i.tax_total, i.status,
                           (i.sales_type = 'POS_SALE' OR i.pos_session_id IS NOT NULL) AS pos, i.pos_session_id,
                           coalesce(nullif(i.branch_name, ''), nullif(i.branch, '')) AS branch, i.payment_mode,
                           i.created_by_user_id, u.username, u.full_name
                    FROM sales_invoices i
                    LEFT JOIN users u ON u.id = i.created_by_user_id
                    WHERE i.created_at >= ?
                    ORDER BY i.created_at
                    LIMIT ?
                    """, (rs, n) -> new SaleRow(
                    rs.getTimestamp("created_at").toLocalDateTime(), rs.getBigDecimal("invoice_total"),
                    rs.getBigDecimal("tax_total"), rs.getString("status"), rs.getBoolean("pos"),
                    (Long) rs.getObject("pos_session_id", Long.class), rs.getString("branch"),
                    rs.getString("payment_mode"), (Long) rs.getObject("created_by_user_id", Long.class),
                    rs.getString("username"), rs.getString("full_name")),
                    Timestamp.valueOf(today.atStartOfDay()), MAX_ROWS);
            out.putAll(aggregateToday(rows, now));
            out.put("truncated", rows.size() >= MAX_ROWS);
        } catch (RuntimeException e) {
            errors.put("today", e.getClass().getSimpleName());
        }

        try {
            List<Map<String, Object>> days = new ArrayList<>();
            Map<LocalDate, Map<String, Object>> byDate = new HashMap<>();
            Map<String, Object> yesterday = new LinkedHashMap<>();
            jdbc.query("""
                    SELECT created_at::date AS d, count(*) AS n, coalesce(sum(invoice_total), 0) AS amt,
                           count(*) FILTER (WHERE created_at < ?) AS n_same,
                           coalesce(sum(invoice_total) FILTER (WHERE created_at < ?), 0) AS amt_same
                    FROM sales_invoices
                    WHERE created_at >= ? AND created_at < ? AND status NOT IN ('DRAFT', 'CANCELLED')
                    GROUP BY 1
                    """, rs -> {
                LocalDate d = rs.getDate("d").toLocalDate();
                Map<String, Object> p = new LinkedHashMap<>();
                p.put("date", d.toString());
                p.put("invoices", rs.getLong("n"));
                p.put("amount", money(rs.getBigDecimal("amt")));
                byDate.put(d, p);
                if (d.equals(today.minusDays(1))) {
                    yesterday.put("invoices", rs.getLong("n"));
                    yesterday.put("amount", money(rs.getBigDecimal("amt")));
                    yesterday.put("sameTimeInvoices", rs.getLong("n_same"));
                    yesterday.put("sameTimeAmount", money(rs.getBigDecimal("amt_same")));
                }
            }, Timestamp.valueOf(now.minusDays(1)), Timestamp.valueOf(now.minusDays(1)),
                    Timestamp.valueOf(today.minusDays(DAYS).atStartOfDay()), Timestamp.valueOf(today.atStartOfDay()));
            for (int i = DAYS; i >= 1; i--) {
                LocalDate d = today.minusDays(i);
                days.add(byDate.getOrDefault(d, emptyDay(d)));
            }
            out.put("days", days);
            if (yesterday.isEmpty()) {
                yesterday.put("invoices", 0L);
                yesterday.put("amount", BigDecimal.ZERO);
                yesterday.put("sameTimeInvoices", 0L);
                yesterday.put("sameTimeAmount", BigDecimal.ZERO);
            }
            out.put("yesterday", yesterday);
        } catch (RuntimeException e) {
            errors.put("days", e.getClass().getSimpleName());
        }

        try {
            Map<String, Object> row = jdbc.queryForMap("""
                    SELECT count(*) AS n, coalesce(sum(total_amount), 0) AS amt
                    FROM sales_returns WHERE status = 'APPROVED' AND approved_at >= ?
                    """, Timestamp.valueOf(today.atStartOfDay()));
            Map<String, Object> returns = new LinkedHashMap<>();
            returns.put("count", ((Number) row.get("n")).longValue());
            returns.put("amount", money((BigDecimal) row.get("amt")));
            out.put("returns", returns);
        } catch (RuntimeException e) {
            errors.put("returns", e.getClass().getSimpleName());
        }

        try {
            List<Map<String, Object>> sessions = new ArrayList<>();
            jdbc.query("""
                    SELECT i.pos_session_id, count(*) AS n, coalesce(sum(i.invoice_total), 0) AS amt,
                           max(i.created_at) AS last_at
                    FROM sales_invoices i
                    JOIN pos_sessions s ON s.id = i.pos_session_id AND s.status = 'OPEN'
                    WHERE i.status NOT IN ('DRAFT', 'CANCELLED')
                    GROUP BY i.pos_session_id
                    """, rs -> {
                Map<String, Object> s = new LinkedHashMap<>();
                s.put("sessionId", rs.getLong("pos_session_id"));
                s.put("invoices", rs.getLong("n"));
                s.put("amount", money(rs.getBigDecimal("amt")));
                s.put("lastSaleAt", iso(rs.getTimestamp("last_at")));
                sessions.add(s);
            });
            out.put("sessions", sessions);
        } catch (RuntimeException e) {
            errors.put("sessions", e.getClass().getSimpleName());
        }

        // The 7-day strip ends with today, so a chart needs no second source.
        if (out.get("days") instanceof List<?> previous && out.get("today") instanceof Map<?, ?> t) {
            List<Object> all = new ArrayList<>(previous);
            Map<String, Object> p = new LinkedHashMap<>();
            p.put("date", today.toString());
            p.put("invoices", t.get("invoices"));
            p.put("amount", t.get("amount"));
            all.add(p);
            out.put("days", all);
        }
        out.put("errors", errors);
        return out;
    }

    /** Everything derived from today's invoices; pure so it can be tested without a database. */
    static Map<String, Object> aggregateToday(List<SaleRow> rows, LocalDateTime now) {
        Map<String, Object> out = new LinkedHashMap<>();
        long invoices = 0, posInvoices = 0, drafts = 0, cancelled = 0, last15 = 0, lastHour = 0;
        BigDecimal amount = BigDecimal.ZERO, tax = BigDecimal.ZERO, posAmount = BigDecimal.ZERO;
        BigDecimal last15Amount = BigDecimal.ZERO, lastHourAmount = BigDecimal.ZERO;
        SaleRow last = null;
        long[] hourCount = new long[24];
        BigDecimal[] hourAmount = new BigDecimal[24];
        java.util.Arrays.fill(hourAmount, BigDecimal.ZERO);
        Map<String, Bucket> branches = new HashMap<>();
        Map<String, Bucket> payments = new HashMap<>();
        Map<String, Bucket> cashiers = new HashMap<>();

        for (SaleRow r : rows) {
            if ("DRAFT".equals(r.status())) { drafts++; continue; }
            if ("CANCELLED".equals(r.status())) { cancelled++; continue; }
            BigDecimal t = r.total() == null ? BigDecimal.ZERO : r.total();
            invoices++;
            amount = amount.add(t);
            if (r.tax() != null) tax = tax.add(r.tax());
            if (r.pos()) { posInvoices++; posAmount = posAmount.add(t); }
            if (!r.at().isBefore(now.minusMinutes(15))) { last15++; last15Amount = last15Amount.add(t); }
            if (!r.at().isBefore(now.minusHours(1))) { lastHour++; lastHourAmount = lastHourAmount.add(t); }
            int h = r.at().getHour();
            hourCount[h]++;
            hourAmount[h] = hourAmount[h].add(t);
            if (last == null || !r.at().isBefore(last.at())) last = r;
            branches.computeIfAbsent(r.branch() == null ? "No branch" : r.branch(), Bucket::new).add(r, t);
            payments.computeIfAbsent(paymentLabel(r.paymentMode()), Bucket::new).add(r, t);
            String who = r.userId() != null ? "u" + r.userId() : "n" + (r.username() == null ? "" : r.username());
            Bucket c = cashiers.computeIfAbsent(who, Bucket::new);
            c.userId = r.userId();
            c.username = r.username();
            c.fullName = r.fullName();
            c.add(r, t);
        }

        Map<String, Object> today = new LinkedHashMap<>();
        today.put("invoices", invoices);
        today.put("amount", money(amount));
        today.put("tax", money(tax));
        today.put("avgTicket", invoices == 0 ? BigDecimal.ZERO : money(amount.divide(BigDecimal.valueOf(invoices), 2, RoundingMode.HALF_UP)));
        today.put("posInvoices", posInvoices);
        today.put("posAmount", money(posAmount));
        today.put("backOfficeInvoices", invoices - posInvoices);
        today.put("backOfficeAmount", money(amount.subtract(posAmount)));
        today.put("drafts", drafts);
        today.put("cancelled", cancelled);
        today.put("last15MinInvoices", last15);
        today.put("last15MinAmount", money(last15Amount));
        today.put("lastHourInvoices", lastHour);
        today.put("lastHourAmount", money(lastHourAmount));
        today.put("lastSaleAt", last == null ? null : iso(last.at()));
        today.put("lastSaleAmount", last == null ? null : money(last.total()));
        today.put("lastSaleChannel", last == null ? null : (last.pos() ? "POS" : "BACK_OFFICE"));
        today.put("lastSaleBranch", last == null ? null : last.branch());
        out.put("today", today);

        List<Map<String, Object>> hourly = new ArrayList<>();
        for (int h = 0; h < 24; h++) {
            Map<String, Object> p = new LinkedHashMap<>();
            p.put("hour", h);
            p.put("invoices", hourCount[h]);
            p.put("amount", money(hourAmount[h]));
            hourly.add(p);
        }
        out.put("hourly", hourly);
        out.put("byBranch", top(branches, b -> {
            Map<String, Object> m = b.base();
            m.put("name", b.key);
            return m;
        }));
        out.put("byPayment", top(payments, b -> {
            Map<String, Object> m = b.base();
            m.put("mode", b.key);
            return m;
        }));
        out.put("byCashier", top(cashiers, b -> {
            Map<String, Object> m = b.base();
            m.put("userId", b.userId);
            m.put("username", b.username);
            m.put("fullName", b.fullName);
            m.put("lastSaleAt", b.lastAt == null ? null : iso(b.lastAt));
            return m;
        }));
        return out;
    }

    static String paymentLabel(String mode) {
        if (mode == null || mode.isBlank()) return "Not set";
        String m = mode.trim();
        return m.length() > 40 ? m.substring(0, 40) : m;
    }

    private static List<Map<String, Object>> top(Map<String, Bucket> buckets, Function<Bucket, Map<String, Object>> view) {
        return buckets.values().stream()
                .sorted(Comparator.comparing((Bucket b) -> b.amount).reversed().thenComparing(b -> b.key))
                .limit(TOP)
                .map(view)
                .toList();
    }

    private static final class Bucket {
        final String key;
        long invoices;
        BigDecimal amount = BigDecimal.ZERO;
        LocalDateTime lastAt;
        Long userId;
        String username;
        String fullName;

        Bucket(String key) {
            this.key = key;
        }

        void add(SaleRow r, BigDecimal t) {
            invoices++;
            amount = amount.add(t);
            if (lastAt == null || r.at().isAfter(lastAt)) lastAt = r.at();
        }

        Map<String, Object> base() {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("invoices", invoices);
            m.put("amount", money(amount));
            return m;
        }
    }

    private static Map<String, Object> emptyDay(LocalDate d) {
        Map<String, Object> p = new LinkedHashMap<>();
        p.put("date", d.toString());
        p.put("invoices", 0L);
        p.put("amount", BigDecimal.ZERO);
        return p;
    }

    static BigDecimal money(BigDecimal v) {
        return v == null ? BigDecimal.ZERO : v.setScale(2, RoundingMode.HALF_UP);
    }

    /** A wall-clock time in the JVM zone that wrote it, as an ISO instant. */
    private static String iso(LocalDateTime t) {
        return t == null ? null : t.atZone(ZoneId.systemDefault()).toInstant().toString();
    }

    private static String iso(Timestamp ts) {
        return ts == null ? null : ts.toInstant().toString();
    }
}
