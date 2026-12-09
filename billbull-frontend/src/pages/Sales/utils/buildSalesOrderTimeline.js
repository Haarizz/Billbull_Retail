// Builds a small, honest timeline strictly from data already available on the
// fetched sales order + its advance-receipt history — no fabricated audit trail.
// Mirrors buildInvoiceTimeline.js.
export function buildSalesOrderTimeline(order, receipts = []) {
    if (!order) return [];
    const events = [];

    if (order.createdAt) {
        events.push({
            key: 'created',
            label: 'Sales Order Created',
            date: order.createdAt,
            by: order.createdBy || null,
        });
    }

    if (order.updatedAt && order.updatedAt !== order.createdAt) {
        events.push({
            key: 'updated',
            label: 'Sales Order Updated',
            date: order.updatedAt,
            by: order.updatedBy || null,
        });
    }

    // Workflow stamps (V173): who confirmed / cancelled and when. Older orders fall back to the
    // bare status line below.
    if (order.confirmedAt) {
        events.push({ key: 'confirmed', label: 'Order Confirmed — stock reserved', date: order.confirmedAt, by: order.confirmedBy || null });
    }
    if (order.cancelledAt) {
        events.push({
            key: 'cancelled',
            label: 'Order Cancelled' + (order.cancellationReason ? ` — ${order.cancellationReason}` : ''),
            date: order.cancelledAt,
            by: order.cancelledBy || null,
        });
    }

    if (order.status && !order.confirmedAt && !order.cancelledAt) {
        events.push({
            key: 'status',
            label: `Status: ${order.status}`,
            date: order.updatedAt || order.createdAt || null,
            by: null,
        });
    }

    (receipts || []).forEach((r) => {
        events.push({
            key: `receipt-${r.key || r.dbId}`,
            label: `Advance received — ${r.mode || 'Payment'}`,
            date: r.date,
            by: r.receivedBy || null,
            amount: r.amount,
        });
    });

    return events
        .filter((e) => e.date)
        .sort((a, b) => new Date(a.date) - new Date(b.date));
}
