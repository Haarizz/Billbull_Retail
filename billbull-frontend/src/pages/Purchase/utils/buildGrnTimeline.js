import { formatDisplayDate } from '@billbull/shared/utils/dateUtils';

// Builds a GRN receipt/QC timeline from data already on the fetched entity:
// created → QC submitted → QC approved / sent back → posted. Only stamped events
// are shown (V166 stamps; GRNs processed before that show what is known).
export function buildGrnTimeline(grn) {
    if (!grn) return [];
    const events = [];
    const s = String(grn.status || '').toUpperCase();

    const createdAt = grn.createdAt || grn.date || grn.grnDate;
    if (createdAt) {
        events.push({ key: 'created', label: 'GRN Created', date: createdAt, by: grn.createdBy || null });
    }

    if (grn.qcSubmittedAt) {
        events.push({ key: 'qc-submitted', label: 'Submitted for QC', date: grn.qcSubmittedAt, by: grn.qcSubmittedBy || null });
    }

    if (grn.qcDecidedAt) {
        events.push(grn.qcRejected
            ? { key: 'qc-rejected', label: 'QC Rejected — sent back to draft', date: grn.qcDecidedAt, by: grn.qcDecidedBy || null, remarks: grn.qcRemarks }
            : { key: 'qc-approved', label: 'QC Approved', date: grn.qcDecidedAt, by: grn.qcDecidedBy || null, remarks: grn.qcRemarks });
    }

    if (grn.postedAt || (s === 'POSTED' && !grn.postedAt && grn.updatedAt)) {
        events.push({ key: 'posted', label: 'Posted to Stock', date: grn.postedAt || grn.updatedAt, by: grn.postedBy || null });
    }

    if (s === 'REVERSED') {
        events.push({ key: 'reversed', label: 'Reversed', date: grn.updatedAt || null, by: grn.updatedBy || null });
    }

    return events
        .filter((e) => e.date)
        .sort((a, b) => new Date(a.date) - new Date(b.date))
        .map((e) => ({ ...e, _display: formatDisplayDate(e.date) }));
}
