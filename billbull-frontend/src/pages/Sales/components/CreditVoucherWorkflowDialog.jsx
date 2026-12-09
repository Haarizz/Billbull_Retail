import React from 'react';
import { Ban, AlertCircle, AlertTriangle } from 'lucide-react';
import { WorkflowDecisionDialog } from '../../Purchase/components/approvalWorkflowParts';

// The Credit Voucher register's Cancel step, confirmed through the same dialog every other sales
// and purchase preview uses. The server re-checks everything (and allows it to admins only).

export const VOUCHER_DIALOGS = {
    cancel: {
        title: 'Cancel voucher', confirm: 'Cancel voucher', tone: 'red', Icon: Ban, remarks: 'required',
        body: 'Withdraws this voucher so it can no longer be redeemed. This cannot be undone.',
        placeholder: 'e.g. Customer took a cash refund instead',
    },
};

const upper = (v) => String(v || '').toUpperCase();
const money = (v) => Number(v ?? 0).toFixed(2);

/** Why a voucher cannot be cancelled, or null. Mirrors CreditVoucherService.cancel. */
export function voucherCancelBlocker(v) {
    if (!v) return 'Voucher not loaded.';
    const s = upper(v.status);
    if (s === 'CANCELLED') return 'This voucher is already cancelled.';
    if (s === 'FULLY_REDEEMED') return 'This voucher has been fully redeemed. There is nothing left to cancel.';
    return null;
}

/** What cancelling does to the money: [headline, detail]. */
export function describeVoucherCancellation(v) {
    const remaining = Number(v?.remainingAmount ?? 0);
    const used = Number(v?.usedAmount ?? 0);
    return [
        `Releases ${money(remaining)} the customer has not spent.`,
        `The liability is reversed against Sales Returns.${used > 0 ? ` The ${money(used)} already redeemed is not affected.` : ''}`
            + (v?.sourceReturnNumber ? ` Return ${v.sourceReturnNumber} stays approved and can no longer be reversed.` : ''),
    ];
}

/** kind: 'cancel'. onConfirm({ remarks }). */
export default function CreditVoucherWorkflowDialog({ kind, voucher, busy, error, onCancel, onConfirm }) {
    const config = kind ? VOUCHER_DIALOGS[kind] : null;
    if (!config) return null;
    const blocker = voucherCancelBlocker(voucher);
    const [headline, detail] = describeVoucherCancellation(voucher);

    return (
        <WorkflowDecisionDialog
            config={config}
            docNo={voucher?.voucherNumber}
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
