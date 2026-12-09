// Status-driven action visibility for LPO actions (Transaction Preview). An LPO
// can carry advance payments to the vendor, so recordPayment = record an advance.
// LPOs become view-only once they leave DRAFT/PENDING (approved orders are not
// edited in place — they're revised). Print is always available.
//
// Workflow actions mirror the backend's LpoService guards:
//   submit         DRAFT → PENDING_APPROVAL            (POST /api/lpos/{id}/submit)
//   approve/reject PENDING_APPROVAL only, step by step (POST /api/lpos/{id}/approve|reject)
//   revert         back to DRAFT (recall a pending LPO, or reopen a rejected one)
//   receiveGoods / createInvoice  APPROVED, SENT_TO_VENDOR, PARTIALLY_RECEIVED — the
//                  statuses PurchaseInvoiceService accepts as an invoice source.
//   email          approved onward (LpoService.getForVendorEmail); emailing an APPROVED
//                  LPO also marks it SENT_TO_VENDOR
//   markSent       APPROVED → SENT_TO_VENDOR without emailing (POST /send-to-vendor)
const NONE = {
    edit: false, print: true, recordPayment: false, printVoucher: false,
    submit: false, approve: false, reject: false, revert: false,
    receiveGoods: false, createInvoice: false, email: false, markSent: false,
};

export function getAvailableLpoActions(status) {
    const s = String(status || '').toUpperCase().trim();
    switch (s) {
        case 'DRAFT':
            return { ...NONE, edit: true, submit: true };
        case 'PENDING_APPROVAL':
            return { ...NONE, edit: true, approve: true, reject: true, revert: true };
        case 'APPROVED':
            return { ...NONE, recordPayment: true, printVoucher: true, receiveGoods: true, createInvoice: true, email: true, markSent: true };
        case 'SENT_TO_VENDOR':
        case 'PARTIALLY_RECEIVED':
            return { ...NONE, recordPayment: true, printVoucher: true, receiveGoods: true, createInvoice: true, email: true };
        case 'COMPLETED':
            return { ...NONE, printVoucher: true, email: true };
        case 'REJECTED':
        case 'CANCELLED':
            return { ...NONE, revert: true };
        default:
            return { ...NONE };
    }
}
