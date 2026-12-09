import React from 'react';
import { CheckCircle2, Ban, AlertCircle, AlertTriangle } from 'lucide-react';
import { WorkflowDecisionDialog } from '../../Purchase/components/approvalWorkflowParts';

// The Sales Order preview's workflow steps, confirmed through the same dialog the quotation,
// delivery note, sales return and purchase previews use. The server re-checks everything.

export const SO_DIALOGS = {
    confirm: {
        title: 'Confirm order', confirm: 'Confirm order', tone: 'emerald', Icon: CheckCircle2, remarks: 'none', arrow: true,
        body: 'Checks stock and batch picks and reserves the goods for this customer. The order can then take an advance, be delivered and be invoiced.',
    },
    cancel: {
        title: 'Cancel order', confirm: 'Cancel order', tone: 'red', Icon: Ban, remarks: 'required',
        body: 'Cancels this order and releases its stock reservation and batch picks. This cannot be undone.',
        placeholder: 'e.g. Customer bought elsewhere',
    },
};

const upper = (v) => String(v || '').toUpperCase();

/**
 * Why an order cannot be cancelled right now, or null when it can. Mirrors the server's refusals
 * so the button explains itself instead of failing; the server still decides.
 */
export function cancelBlocker(order) {
    if (!order) return 'Order not loaded.';
    const s = upper(order.status);
    if (s === 'CANCELLED') return 'This order is already cancelled.';
    if (!['DRAFT', 'CONFIRMED', 'PARTIALLY_PAID', 'FULLY_PAID'].includes(s)) {
        return 'The order has been delivered or invoiced. Cancel or return the delivery / invoice instead.';
    }
    if (Number(order.advanceAmount ?? 0) > 0) {
        return 'The order holds an advance. Refund or apply the advance before cancelling.';
    }
    return null;
}

/** kind: 'confirm' | 'cancel'. onConfirm({ remarks }). */
export default function SalesOrderWorkflowDialog({ kind, order, busy, error, onCancel, onConfirm }) {
    const config = kind ? SO_DIALOGS[kind] : null;
    if (!config) return null;
    const blocker = kind === 'cancel' ? cancelBlocker(order) : null;
    const s = upper(order?.status);

    return (
        <WorkflowDecisionDialog
            config={config}
            docNo={order?.soNumber}
            busy={busy}
            blocked={Boolean(blocker)}
            onCancel={onCancel}
            onConfirm={(remarks) => onConfirm({ remarks })}
        >
            {(error || blocker || kind === 'cancel' || kind === 'confirm') && (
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
                    {kind === 'confirm' && (
                        <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                            <dt className="text-slate-400">Customer</dt><dd className="font-semibold text-slate-700 text-right truncate">{order?.customerName || '—'}</dd>
                            <dt className="text-slate-400">Lines</dt><dd className="font-semibold text-slate-700 text-right">{(order?.items || []).length}</dd>
                            <dt className="text-slate-400">Warehouse</dt><dd className="font-semibold text-slate-700 text-right">{order?.warehouse?.name || 'Branch default'}</dd>
                        </dl>
                    )}
                    {kind === 'cancel' && !blocker && order?.linkedQuotation && (
                        <p className="text-[11px] text-slate-500">Quotation {order.linkedQuotation} stays converted; raise a new order from it if needed.</p>
                    )}
                    {kind === 'cancel' && !blocker && s === 'DRAFT' && (
                        <p className="text-[11px] text-slate-500">This draft holds no stock yet.</p>
                    )}
                </div>
            )}
        </WorkflowDecisionDialog>
    );
}
