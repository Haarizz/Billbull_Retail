import React, { useState } from 'react';
import { Truck, PackageCheck, Ban, AlertCircle, AlertTriangle } from 'lucide-react';
import { WorkflowDecisionDialog } from '../../Purchase/components/approvalWorkflowParts';

// The Delivery Note preview's workflow steps, confirmed through the same dialog the quotation,
// sales return and purchase previews use. Each one says what it will do to stock and the books
// before it does it; the server re-checks everything (stock, batch picks, status).

export const DN_DIALOGS = {
    dispatch: {
        title: 'Dispatch', confirm: 'Mark dispatched', tone: 'blue', Icon: Truck, remarks: 'none', arrow: true,
        body: 'Releases the goods to the driver. Stock and batch picks are checked; the delivery is confirmed in the next step.',
    },
    deliver: {
        title: 'Confirm delivery', confirm: 'Mark delivered', tone: 'emerald', Icon: PackageCheck, remarks: 'optional', arrow: true,
        body: 'Records proof of delivery and closes the note. If it is already invoiced, revenue and cost of goods are recognised now.',
        placeholder: 'e.g. Left with building security, 2 boxes',
    },
    cancel: {
        title: 'Cancel', confirm: 'Cancel delivery note', tone: 'red', Icon: Ban, remarks: 'required',
        body: 'Cancels this delivery note. This cannot be undone; raise a new note to deliver again.',
        placeholder: 'e.g. Customer refused the delivery',
    },
};

const upper = (v) => String(v || '').toUpperCase();

/** What cancelling will unwind, in the operator's terms. */
export function describeCancellation(dn) {
    const status = upper(dn?.status);
    const lines = [];
    if (status === 'DELIVERED') {
        lines.push('The delivered stock goes back into the warehouse.');
        if (dn?.linkedSalesInvoiceNumber) {
            lines.push(`Revenue and cost of goods recognised for ${dn.linkedSalesInvoiceNumber} are reversed, and its delivery goes back to pending.`);
        }
    } else {
        lines.push('Reserved stock and batch picks are released.');
    }
    if (dn?.salesOrderNo) lines.push(`Sales order ${dn.salesOrderNo} goes back to Confirmed.`);
    return lines;
}

const inputCls = 'mt-1 w-full h-8 rounded-md border border-slate-300 px-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#F5C742] focus:border-[#F5C742]';

/**
 * kind: 'dispatch' | 'deliver' | 'cancel'. onConfirm({ remarks, receivedBy }).
 * Mounted per step by the caller, so the receiver typed for one note never carries into another.
 */
export default function DeliveryNoteWorkflowDialog({ kind, deliveryNote: dn, busy, error, onCancel, onConfirm }) {
    const [receivedBy, setReceivedBy] = useState('');
    const config = kind ? DN_DIALOGS[kind] : null;
    if (!config) return null;

    const missingReceiver = kind === 'deliver' && !receivedBy.trim();
    const noLogistics = kind === 'dispatch' && !dn?.driverName && !dn?.vehicleNo;

    return (
        <WorkflowDecisionDialog
            config={config}
            docNo={dn?.dnNumber}
            busy={busy}
            blocked={missingReceiver}
            onCancel={onCancel}
            onConfirm={(remarks) => onConfirm({ remarks, receivedBy: receivedBy.trim() })}
        >
            <div className="space-y-3">
                {error && (
                    <p className="text-[11px] font-semibold text-red-700 bg-red-50 border border-red-100 rounded-md px-2.5 py-1.5 flex items-start gap-1.5">
                        <AlertCircle size={13} className="mt-px shrink-0" /> {error}
                    </p>
                )}

                {kind === 'dispatch' && (
                    <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
                        <dt className="text-slate-400">Warehouse</dt><dd className="font-semibold text-slate-700 text-right">{dn?.warehouse || '—'}</dd>
                        <dt className="text-slate-400">Driver</dt><dd className="font-semibold text-slate-700 text-right">{dn?.driverName || '—'}</dd>
                        <dt className="text-slate-400">Vehicle</dt><dd className="font-semibold text-slate-700 text-right">{dn?.vehicleNo || '—'}</dd>
                        <dt className="text-slate-400">Quantity</dt><dd className="font-semibold text-slate-700 text-right">{dn?.totalQty ?? '—'}{dn?.totalBoxes ? ` · ${dn.totalBoxes} boxes` : ''}</dd>
                    </dl>
                )}
                {noLogistics && (
                    <p className="text-[11px] text-[#8A6200] bg-[#FFF8E7] border border-[#FDE6A9] rounded-md px-2.5 py-1.5 flex items-start gap-1.5">
                        <AlertTriangle size={13} className="mt-px shrink-0" /> No driver or vehicle is recorded. Edit the note first if the delivery needs them on the printout.
                    </p>
                )}

                {kind === 'deliver' && (
                    <label className="block text-xs font-semibold text-slate-700">
                        Received by <span className="text-red-500">*</span>
                        <input className={inputCls} value={receivedBy} autoFocus maxLength={150}
                            placeholder="Name of the person who signed for it"
                            onChange={(e) => setReceivedBy(e.target.value)} disabled={busy} />
                    </label>
                )}

                {kind === 'cancel' && (
                    <ul className="text-[11px] text-red-800 bg-red-50 border border-red-100 rounded-md px-3 py-2 list-disc pl-6 space-y-0.5">
                        {describeCancellation(dn).map((l) => <li key={l}>{l}</li>)}
                    </ul>
                )}
            </div>
        </WorkflowDecisionDialog>
    );
}
