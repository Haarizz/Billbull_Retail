// Status-driven action visibility for Purchase Invoice actions (Transaction Preview).
// Lifecycle (backend PurchaseInvoiceService): DRAFT → PENDING_APPROVAL → POSTED, with
// rejection sending a pending invoice back to DRAFT. Approving posts stock (unless the
// invoice is against a GRN, which already posted it) and the ledger. Drafts are
// editable/deletable; posted invoices accept payments until fully paid.
export function getAvailablePurchaseInvoiceActions(status, paymentStatus) {
    const s = String(status || '').toUpperCase().trim().replace(/\s+/g, '_');
    const p = String(paymentStatus || '').toUpperCase().trim().replace(/\s+/g, '_');
    const none = {
        edit: false, print: true, download: true, delete: false,
        submit: false, approve: false, reject: false, recordPayment: false,
    };
    switch (s) {
        case 'DRAFT':
            return { ...none, edit: true, delete: true, submit: true };
        case 'PENDING_APPROVAL':
            return { ...none, approve: true, reject: true };
        case 'POSTED':
            return { ...none, recordPayment: p !== 'PAID' };
        default:
            return none;
    }
}
