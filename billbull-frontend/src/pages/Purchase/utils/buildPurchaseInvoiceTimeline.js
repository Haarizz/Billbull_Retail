import { formatDisplayDate } from '@billbull/shared/utils/dateUtils';

// Builds a Purchase Invoice timeline from data already on the fetched entity:
// creation, submission, rejection, approval/posting, and each vendor payment.
// Only stamped events are shown — no fabricated dates.
export function buildPurchaseInvoiceTimeline(inv, payments = []) {
    if (!inv) return [];
    const events = [];

    const createdAt = inv.createdAt || inv.invoiceDate;
    if (createdAt) {
        events.push({ key: 'created', label: 'Invoice Created', date: createdAt, by: inv.createdBy || null });
    }

    if (inv.submittedAt) {
        events.push({ key: 'submitted', label: 'Submitted for Approval', date: inv.submittedAt, by: inv.submittedBy || null });
    }

    if (inv.rejectedAt) {
        events.push({ key: 'rejected', label: 'Rejected — sent back to draft', date: inv.rejectedAt, by: inv.rejectedBy || null, remarks: inv.rejectionReason, tone: 'red' });
    }

    if (inv.approvedAt) {
        events.push({ key: 'posted', label: 'Approved & Posted to Ledger', date: inv.approvedAt, by: inv.approvedBy || null, remarks: inv.approvalRemarks });
    }

    (payments || []).forEach((p) => {
        events.push({
            key: `pay-${p.key || p.dbId}`,
            label: `Payment ${p.status === 'CHEQUE_PENDING' ? 'allotted (cheque pending)' : 'made'} — ${p.mode || 'Payment'}`,
            date: p.date,
            by: p.receivedBy || null,
            amount: p.amount,
        });
    });

    return events
        .filter((e) => e.date)
        .sort((a, b) => new Date(a.date) - new Date(b.date))
        .map((e) => ({ ...e, _display: formatDisplayDate(e.date) }));
}
