import React from 'react';
import { Send, Ban, AlertCircle, AlertTriangle } from 'lucide-react';
import { WorkflowDecisionDialog } from '../../Purchase/components/approvalWorkflowParts';

// The Proforma preview's workflow steps, confirmed through the same dialog the quotation, sales
// order, delivery note, sales return and purchase previews use. The server re-checks everything.

export const PI_DIALOGS = {
    issue: {
        title: 'Issue proforma', confirm: 'Issue proforma', tone: 'emerald', Icon: Send, remarks: 'none', arrow: true,
        body: 'Checks stock in the warehouse and reserves the goods for this customer. The proforma is then locked and can be delivered.',
    },
    cancel: {
        title: 'Cancel proforma', confirm: 'Cancel proforma', tone: 'red', Icon: Ban, remarks: 'required',
        body: 'Cancels this proforma and releases any stock it reserves. This cannot be undone.',
        placeholder: 'e.g. Customer went with another supplier',
    },
};

/** Issuing needs the balance paid in full (the server allows 0.01 of rounding). */
export const ISSUE_BALANCE_TOLERANCE = 0.01;

const upper = (v) => String(v || '').toUpperCase();
const money = (v) => Number(v ?? 0).toFixed(2);

/** Why a proforma cannot be issued right now, or null. Mirrors the server; the server still decides. */
export function issueBlocker(pi) {
    if (!pi) return 'Proforma not loaded.';
    const s = upper(pi.status);
    if (s === 'CANCELLED') return 'This proforma is cancelled.';
    if (s !== 'DRAFT') return 'This proforma is already issued.';
    const balance = Number(pi.balanceDue ?? 0);
    if (balance > ISSUE_BALANCE_TOLERANCE) {
        return `Full payment is needed before issuing. Balance due: ${money(balance)}. Record the payment in the proforma first.`;
    }
    return null;
}

/** Why a proforma cannot be cancelled, or null. A live delivery note is only known to the server. */
export function cancelBlocker(pi) {
    if (!pi) return 'Proforma not loaded.';
    const s = upper(pi.status);
    if (s === 'CANCELLED') return 'This proforma is already cancelled.';
    if (s === 'INVOICED') return 'This proforma has been invoiced. Cancel or return the invoice instead.';
    return null;
}

/** kind: 'issue' | 'cancel'. onConfirm({ remarks }). */
export default function ProformaWorkflowDialog({ kind, proforma, busy, error, onCancel, onConfirm }) {
    const config = kind ? PI_DIALOGS[kind] : null;
    if (!config) return null;
    const blocker = kind === 'issue' ? issueBlocker(proforma) : cancelBlocker(proforma);
    const s = upper(proforma?.status);
    const paid = Number(proforma?.advancePaid ?? 0);

    return (
        <WorkflowDecisionDialog
            config={config}
            docNo={proforma?.piNumber}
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
                {blocker && (
                    <p className="text-[11px] font-semibold text-[#8A6200] bg-[#FFF8E7] border border-[#FDE6A9] rounded-md px-2.5 py-1.5 flex items-start gap-1.5">
                        <AlertTriangle size={13} className="mt-px shrink-0" /> {blocker}
                    </p>
                )}
                {kind === 'issue' && (
                    <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                        <dt className="text-slate-400">Customer</dt><dd className="font-semibold text-slate-700 text-right truncate">{proforma?.customerName || '—'}</dd>
                        <dt className="text-slate-400">Lines</dt><dd className="font-semibold text-slate-700 text-right">{(proforma?.items || []).length}</dd>
                        <dt className="text-slate-400">Paid</dt><dd className="font-semibold text-slate-700 text-right tabular-nums">{money(paid)} of {money(proforma?.grandTotal)}</dd>
                        <dt className="text-slate-400">Warehouse</dt><dd className="font-semibold text-slate-700 text-right truncate">{proforma?.warehouseName || 'Branch default'}</dd>
                    </dl>
                )}
                {kind === 'cancel' && !blocker && (
                    <>
                        {s === 'ISSUED' && (
                            <p className="text-[11px] text-slate-500">If a delivery note has been raised against it, cancel the delivery note first.</p>
                        )}
                        {paid > 0 && (
                            <p className="text-[11px] font-semibold text-[#8A6200] bg-[#FFF8E7] border border-[#FDE6A9] rounded-md px-2.5 py-1.5 flex items-start gap-1.5">
                                <AlertTriangle size={13} className="mt-px shrink-0" />
                                {money(paid)} was received against this proforma. Cancelling does not refund it: the receipt stays on the customer's account as an advance. Refund or apply it from Receipt Vouchers.
                            </p>
                        )}
                    </>
                )}
            </div>
        </WorkflowDecisionDialog>
    );
}
