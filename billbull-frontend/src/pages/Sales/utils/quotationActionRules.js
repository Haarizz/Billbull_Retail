import { normalizeQuotationStatus } from './quotationStatusBadge';

// Status-driven action visibility for Quotation actions (Transaction Preview).
// A quotation carries no money settlement, so there is no recordPayment/pdf here.
// Approved+ quotations are view-only (edit hidden) per the page's canEditQuotation
// rule; use Revise to change them.
//
// Workflow (backend QuotationService, strict transitions):
//   DRAFT --submit--> PENDING_APPROVAL --approve--> APPROVED --convert--> SO / Invoice
//                                      \--reject--> REJECTED --reopen--> DRAFT
//   EXPIRED --reopen--> DRAFT
// Final visibility = these status rules && the user's permission (checked by the caller;
// approve/reject are also enforced server-side by the sales.quotation "approve" right).
export function getAvailableQuotationActions(status) {
    const none = {
        edit: false, print: true, email: false, duplicate: false, revise: false,
        submit: false, approve: false, reject: false, reopen: false, convert: false,
    };
    switch (normalizeQuotationStatus(status)) {
        case 'DRAFT':
            return { ...none, edit: true, email: true, duplicate: true, revise: true, submit: true };
        case 'PENDING_APPROVAL':
            return { ...none, edit: true, email: true, duplicate: true, approve: true, reject: true };
        case 'APPROVED':
            return { ...none, email: true, duplicate: true, revise: true, convert: true };
        case 'CONVERTED':
        case 'INVOICED':
            return { ...none, email: true, duplicate: true };
        case 'REJECTED':
            return { ...none, duplicate: true, revise: true, reopen: true };
        case 'EXPIRED':
            return { ...none, duplicate: true, revise: true, reopen: true };
        case 'SUPERSEDED':
            return { ...none, duplicate: true };
        default:
            return none;
    }
}
