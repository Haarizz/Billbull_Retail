import React from 'react';
import { Ban, AlertCircle, AlertTriangle } from 'lucide-react';
import { WorkflowDecisionDialog } from '../../Purchase/components/approvalWorkflowParts';

// The Sales Invoice preview's Cancel step, confirmed through the same dialog the quotation,
// sales order, proforma, delivery note, sales return and purchase previews use. Confirming an
// invoice stays in the editor (it runs the full save: totals, stock, credit limit, ledger).
// The server re-checks everything.

export const INVOICE_DIALOGS = {
    cancel: {
        title: 'Cancel invoice', confirm: 'Cancel invoice', tone: 'red', Icon: Ban, remarks: 'required',
        body: 'Cancels this invoice. This cannot be undone.',
        placeholder: 'e.g. Raised to the wrong customer',
    },
};

const upper = (v) => String(v || '').toUpperCase();
const positive = (v) => Number(v ?? 0) > 0;

/**
 * Why an invoice cannot be cancelled, or null. Mirrors the server's refusals so the button
 * explains itself instead of failing; the server still decides (it also refuses a closed
 * business day and approved sales returns it can see).
 */
export function invoiceCancelBlocker(inv) {
    if (!inv) return 'Invoice not loaded.';
    const s = upper(inv.status);
    if (s === 'CANCELLED') return 'This invoice is already cancelled.';
    if (inv.posProformaPending) return 'This is a POS pro-forma out for delivery. Settle or return it in POS → Delivery Settlement.';
    if (s === 'DRAFT' || !s) return null;
    if (inv.posSessionId || upper(inv.salesType) === 'POS_SALE') return 'This invoice was sold at the till. Use a sales return instead.';
    // One combined fast-sale entry plus its delivery note's recognition: cancelling would reverse the revenue twice.
    if (inv.fastSale) return 'This invoice was posted as a fast sale. Use a sales return instead.';
    if (positive(inv.amountPaid)) return 'Payments are recorded against this invoice. Reverse the receipts first, or use a sales return.';
    if (positive(inv.returnCredited)) return 'This invoice has sales returns against it. Use a sales return for the rest.';
    if (inv.linkedSalesOrder) return `This invoice invoices sales order ${inv.linkedSalesOrder}. Use a sales return instead.`;
    if (inv.linkedDeliveryNote) return `This invoice invoices delivery note ${inv.linkedDeliveryNote}. Use a sales return instead.`;
    return null;
}

/** What cancelling will undo, for the dialog: [headline, detail]. */
export function describeInvoiceCancellation(inv) {
    if (upper(inv?.status) === 'DRAFT') {
        return ['Withdraws the draft.', 'Nothing was posted. Its picking note and batch picks are released.'];
    }
    return [
        'Reverses the sale.',
        'The invoice journal is reversed and its delivery note is cancelled, which puts any delivered stock back.',
    ];
}

/** kind: 'cancel'. onConfirm({ remarks }). */
export default function SalesInvoiceWorkflowDialog({ kind, invoice, busy, error, onCancel, onConfirm }) {
    const config = kind ? INVOICE_DIALOGS[kind] : null;
    if (!config) return null;
    const blocker = invoiceCancelBlocker(invoice);
    const [headline, detail] = describeInvoiceCancellation(invoice);

    return (
        <WorkflowDecisionDialog
            config={config}
            docNo={invoice?.invoiceNumber}
            busy={busy}
            blocked={Boolean(blocker)}
            onCancel={onCancel}
            onConfirm={(remarks) => onConfirm({ remarks })}
        >
            <div className="space-y-2">
                {error && (
                    <p className="text-[11px] font-semibold text-red-700 bg-red-50 border border-red-100 rounded-md px-2.5 py-1.5 flex items-start gap-1.5">
                        <AlertCircle size={13} className="mt-px shrink-0" /> {error}
                    </p>
                )}
                {blocker ? (
                    <p className="text-[11px] font-semibold text-[#8A6200] bg-[#FFF8E7] border border-[#FDE6A9] rounded-md px-2.5 py-1.5 flex items-start gap-1.5">
                        <AlertTriangle size={13} className="mt-px shrink-0" /> {blocker}
                    </p>
                ) : (
                    <div className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-md px-2.5 py-1.5">
                        <p className="font-semibold text-slate-700">{headline}</p>
                        <p>{detail}</p>
                    </div>
                )}
            </div>
        </WorkflowDecisionDialog>
    );
}
