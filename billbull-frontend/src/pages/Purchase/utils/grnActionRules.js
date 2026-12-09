// Status-driven action visibility for GRN actions (Transaction Preview).
// Lifecycle (backend GrnService): DRAFT → QC_PENDING → QC_COMPLETED → POSTED, with
// QC rejection sending a QC_PENDING GRN back to DRAFT. Editing/deleting is only
// possible before stock is posted; invoicing only after.
export function getAvailableGrnActions(status, { fullyInvoiced = false } = {}) {
    const s = String(status || '').toUpperCase().trim();
    const none = {
        edit: false, print: true, download: true, delete: false,
        submitQc: false, approveQc: false, rejectQc: false, post: false, createInvoice: false,
    };
    switch (s) {
        case 'DRAFT':
            return { ...none, edit: true, delete: true, submitQc: true };
        case 'QC_PENDING':
            return { ...none, edit: true, approveQc: true, rejectQc: true };
        case 'QC_COMPLETED':
            return { ...none, edit: true, post: true };
        case 'POSTED':
            return { ...none, createInvoice: !fullyInvoiced };
        case 'REVERSED':
        default:
            return none;
    }
}
