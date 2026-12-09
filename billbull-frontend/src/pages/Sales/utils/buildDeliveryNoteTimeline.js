import { formatDisplayDate } from '@billbull/shared/utils/dateUtils';

// Builds a fulfillment timeline for a delivery note from data already on the
// fetched entity — created → dispatched → delivered (with receiver) → cancelled.
// Uses the workflow stamps (V172: who dispatched / recorded delivery / cancelled, and
// when) where the note has them; older notes fall back to the dates they carry.
// No fabricated events.
export function buildDeliveryNoteTimeline(dn) {
    if (!dn) return [];
    const events = [];

    if (dn.createdAt || dn.dnDate || dn.date) {
        events.push({
            key: 'created',
            label: 'Delivery Note Created',
            date: dn.createdAt || dn.dnDate || dn.date,
            by: dn.createdBy || null,
        });
    }

    const s = String(dn.status || '').toUpperCase();

    if (dn.dispatchedAt || dn.dispatchedDate || s === 'DISPATCHED' || s === 'DELIVERED') {
        events.push({
            key: 'dispatched',
            label: 'Dispatched' + (dn.driverName ? ` — driver ${dn.driverName}` : ''),
            date: dn.dispatchedAt || dn.dispatchedDate || dn.updatedAt || null,
            by: dn.dispatchedBy || null,
        });
    }

    if (dn.deliveredAt || dn.receivedDate || s === 'DELIVERED') {
        events.push({
            key: 'delivered',
            label: 'Delivered' + (dn.receivedBy ? ` — received by ${dn.receivedBy}` : '')
                + (dn.deliveryRemarks ? ` (${dn.deliveryRemarks})` : ''),
            date: dn.deliveredAt || dn.receivedDate || dn.updatedAt || null,
            by: dn.deliveredBy || null,
        });
    }

    if (s === 'CANCELLED' || dn.cancelledAt) {
        events.push({
            key: 'cancelled',
            label: 'Cancelled' + (dn.cancellationReason ? ` — ${dn.cancellationReason}` : ''),
            date: dn.cancelledAt || dn.updatedAt || dn.cancelledDate || null,
            by: dn.cancelledBy || dn.updatedBy || null,
        });
    }

    return events
        .filter((e) => e.date)
        .sort((a, b) => new Date(a.date) - new Date(b.date))
        // formatDisplayDate is applied by the renderer; keep raw dates here.
        .map((e) => ({ ...e, _display: formatDisplayDate(e.date) }));
}
