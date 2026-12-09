import React from 'react';
import {
    ShieldCheck, Check, X, Clock, Send, CheckCircle2, RotateCcw, Wallet, DollarSign,
} from 'lucide-react';
import { RailCard } from './previewParts';
import { NextStepStrip, StepList, WorkflowDecisionDialog, stamp } from './approvalWorkflowParts';
import { formatDisplayDate } from '@billbull/shared/utils/dateUtils';

// Approval workflow pieces for the Purchase Invoice Transaction Preview:
//   getPurchaseInvoiceNextStep        — what should happen next
//   PurchaseInvoiceNextStepStrip      — that hint under the preview header
//   PurchaseInvoiceApprovalWorkflowCard — stepper: Draft → Submitted → Approved & posted → Paid
//   PurchaseInvoiceDecisionDialog     — confirm for submit / approve / reject
// The backend owns the workflow (PurchaseInvoiceService): submitForApproval, approve
// (posts stock unless against a GRN, and the ledger), reject (back to DRAFT with a reason).

const upper = (v) => String(v || '').toUpperCase().trim().replace(/\s+/g, '_');

export const isAgainstGrn = (inv) => upper(inv?.sourceType) === 'AGAINST_GRN' && inv?.grnId != null;

export function getPurchaseInvoiceNextStep(inv, { outstanding = 0 } = {}) {
    if (!inv) return null;
    const status = upper(inv.status);
    const payment = upper(inv.paymentStatus);
    switch (status) {
        case 'DRAFT':
            return inv.rejectedAt
                ? { tone: 'red', icon: RotateCcw, label: `Rejected${inv.rejectedBy ? ` by ${inv.rejectedBy}` : ''}`, detail: `${inv.rejectionReason ? `“${inv.rejectionReason}” · ` : ''}Correct the invoice and submit it for approval again.` }
                : { tone: 'slate', icon: Send, label: 'Next: submit for approval', detail: 'The invoice is a draft. Check the vendor invoice number, lines and totals, then submit it for approval.' };
        case 'PENDING_APPROVAL':
            return {
                tone: 'amber', icon: Clock, label: 'Awaiting approval',
                detail: `${inv.submittedBy ? `Submitted by ${inv.submittedBy}. ` : ''}Approving posts the invoice to the ledger${isAgainstGrn(inv) ? ' (stock was already received on the GRN)' : ' and adds the stock'}.`,
            };
        case 'POSTED':
            if (payment === 'PAID') {
                return { tone: 'emerald', icon: CheckCircle2, label: 'Paid in full', detail: 'The invoice is posted and fully paid. No further action needed.' };
            }
            return {
                tone: payment === 'PARTIALLY_PAID' ? 'orange' : 'blue', icon: Wallet,
                label: payment === 'PARTIALLY_PAID' ? 'Next: pay the balance' : 'Next: pay the vendor',
                detail: `Posted${inv.dueDate ? ` · due ${formatDisplayDate(inv.dueDate)}` : ''}. Record a payment to settle the outstanding amount.`,
                outstanding,
            };
        default:
            return null;
    }
}

export function PurchaseInvoiceNextStepStrip({ invoice, outstanding, action }) {
    return <NextStepStrip next={getPurchaseInvoiceNextStep(invoice, { outstanding })} action={action} />;
}

export function PurchaseInvoiceApprovalWorkflowCard({ invoice, canAct, busy, onApprove, onReject, onRecordPayment, canPay }) {
    if (!invoice) return null;
    const status = upper(invoice.status);
    const payment = upper(invoice.paymentStatus);
    const rows = [];

    rows.push({
        key: 'created',
        kind: status === 'DRAFT' ? 'DRAFT' : 'DONE',
        title: status === 'DRAFT' ? 'Invoice drafted' : 'Invoice created',
        subtitle: stamp(invoice.createdBy, invoice.createdAt),
    });

    if (status === 'DRAFT') {
        rows.push(invoice.rejectedAt
            ? { key: 'approval', kind: 'REJECTED', title: 'Approval', subtitle: stamp(invoice.rejectedBy, invoice.rejectedAt), remarks: invoice.rejectionReason }
            : { key: 'approval', kind: 'QUEUED', title: 'Approval', subtitle: 'Submit for approval to start' });
    } else {
        rows.push({ key: 'submitted', kind: 'SUBMITTED', title: 'Submitted for approval', subtitle: stamp(invoice.submittedBy, invoice.submittedAt) || 'Submitted' });
        if (status === 'PENDING_APPROVAL') {
            rows.push({ key: 'approval', kind: 'CURRENT', title: 'Approval', subtitle: 'Any user with approve rights on purchase invoices' });
        } else if (status === 'POSTED') {
            rows.push({
                key: 'approval', kind: 'APPROVED', title: 'Approved & posted',
                subtitle: [stamp(invoice.approvedBy, invoice.approvedAt), isAgainstGrn(invoice) ? 'ledger only (stock via GRN)' : 'stock + ledger'].filter(Boolean).join(' · '),
                remarks: invoice.approvalRemarks,
            });
        }
    }

    if (status === 'POSTED') {
        if (payment === 'PAID') rows.push({ key: 'pay', kind: 'PAID', title: 'Vendor payment', subtitle: 'Paid in full' });
        else if (payment === 'PARTIALLY_PAID') rows.push({ key: 'pay', kind: 'PARTIAL', title: 'Vendor payment', subtitle: 'Partially paid' });
        else rows.push({ key: 'pay', kind: 'CURRENT', title: 'Vendor payment', subtitle: 'Unpaid' });
    } else {
        rows.push({ key: 'pay', kind: 'QUEUED', title: 'Vendor payment', subtitle: 'After posting' });
    }

    const showDecision = status === 'PENDING_APPROVAL' && canAct;
    const showPay = status === 'POSTED' && canPay;

    return (
        <RailCard title="Approval Workflow" icon={ShieldCheck} collapsible defaultOpen>
            <StepList rows={rows} />
            {showDecision && (
                <div className="mt-3 pt-3 border-t border-slate-100 flex gap-2">
                    <button type="button" onClick={onApprove} disabled={busy}
                        className="flex-1 h-8 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50">
                        <Check size={13} /> Approve & Post
                    </button>
                    <button type="button" onClick={onReject} disabled={busy}
                        className="flex-1 h-8 rounded-md border border-red-200 bg-white hover:bg-red-50 text-red-600 text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50">
                        <X size={13} /> Reject
                    </button>
                </div>
            )}
            {showPay && (
                <div className="mt-3 pt-3 border-t border-slate-100">
                    <button type="button" onClick={onRecordPayment} disabled={busy}
                        className="w-full h-8 rounded-md border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50">
                        <DollarSign size={13} /> Record Payment
                    </button>
                </div>
            )}
        </RailCard>
    );
}

const dialogsFor = (invoice) => ({
    submit: {
        title: 'Submit for approval', confirm: 'Submit', tone: 'blue', Icon: Send, remarks: 'none',
        body: 'Sends this invoice to an approver. It cannot be edited while it is pending; a rejection returns it to draft.',
    },
    approve: {
        title: 'Approve & post', confirm: 'Approve & Post', tone: 'emerald', Icon: Check, remarks: 'optional', arrow: true,
        body: isAgainstGrn(invoice)
            ? 'Posts the invoice to the ledger (vendor payable and VAT). Stock was already added by the GRN. A posted invoice can no longer be edited.'
            : 'Posts the invoice: adds the stock to the warehouse and records the vendor payable and VAT in the ledger. A posted invoice can no longer be edited.',
        placeholder: 'e.g. Prices checked against LPO',
    },
    reject: {
        title: 'Reject', confirm: 'Send back to draft', tone: 'red', Icon: X, remarks: 'required',
        body: 'Sends the invoice back to draft so it can be corrected and resubmitted. Nothing has been posted yet.',
        placeholder: 'e.g. Vendor invoice total differs from the GRN',
    },
});

export function PurchaseInvoiceDecisionDialog({ mode, invoice, busy, onCancel, onConfirm }) {
    const config = mode ? dialogsFor(invoice)[mode] || null : null;
    return (
        <WorkflowDecisionDialog config={config} docNo={invoice?.invoiceNumber} busy={busy} onCancel={onCancel} onConfirm={onConfirm} />
    );
}
