import React from 'react';
import {
    ShieldCheck, Check, X, Clock, Send, PackageCheck, CheckCircle2, RotateCcw, Receipt, Undo2,
} from 'lucide-react';
import { RailCard } from './previewParts';
import { NextStepStrip, StepList, WorkflowDecisionDialog, stamp } from './approvalWorkflowParts';

// Approval workflow pieces for the GRN Transaction Preview:
//   getGrnNextStep          — what should happen next in the GRN lifecycle
//   GrnNextStepStrip        — that hint rendered under the preview header
//   GrnApprovalWorkflowCard — right-rail stepper: Received → QC → Posted → Invoiced
//   GrnDecisionDialog       — confirm for submit / QC approve / QC reject / post
// The backend owns the workflow (GrnService): submitQc, approveQc, rejectQc (back to
// DRAFT with a reason) and postGrn (stock + GL) are the only transitions.

const upper = (v) => String(v || '').toUpperCase().trim();

export const isFullyInvoiced = (grn) => (grn?.invoices || []).some((i) => upper(i.status) === 'POSTED');

export function getGrnNextStep(grn) {
    if (!grn) return null;
    const status = upper(grn.status);
    const invoices = grn.invoices || [];
    switch (status) {
        case 'DRAFT':
            return grn.qcRejected
                ? { tone: 'red', icon: RotateCcw, label: `QC rejected${grn.qcDecidedBy ? ` by ${grn.qcDecidedBy}` : ''}`, detail: `${grn.qcRemarks ? `“${grn.qcRemarks}” · ` : ''}Correct the receipt and submit it for QC again.` }
                : { tone: 'slate', icon: Send, label: 'Next: submit for QC', detail: 'The GRN is a draft. Check the received quantities and submit it for quality check.' };
        case 'QC_PENDING':
            return { tone: 'amber', icon: Clock, label: 'Awaiting QC approval', detail: `${grn.qcSubmittedBy ? `Submitted by ${grn.qcSubmittedBy}. ` : ''}Approve to allow posting, or reject to send it back to draft.` };
        case 'QC_COMPLETED':
            return { tone: 'blue', icon: PackageCheck, label: 'Next: post to stock', detail: 'QC approved. Posting adds the accepted quantities to inventory and records the GRN in the ledger.' };
        case 'POSTED':
            if (isFullyInvoiced(grn)) {
                return { tone: 'emerald', icon: CheckCircle2, label: 'Invoiced', detail: 'Stock is posted and the vendor invoice is recorded. No further action needed.' };
            }
            return invoices.length > 0
                ? { tone: 'blue', icon: Receipt, label: 'Next: post the purchase invoice', detail: `Invoice ${invoices.map((i) => i.invoiceNumber).join(', ')} is waiting to be approved and posted.` }
                : { tone: 'blue', icon: Receipt, label: 'Next: create the purchase invoice', detail: 'Stock is posted. Record the vendor’s invoice against this GRN.' };
        case 'REVERSED':
            return { tone: 'red', icon: Undo2, label: 'Reversed', detail: 'This GRN was reversed. Its stock and ledger entries have been undone.' };
        default:
            return null;
    }
}

export function GrnNextStepStrip({ grn, action }) {
    return <NextStepStrip next={getGrnNextStep(grn)} action={action} />;
}

// Stepper over the GRN lifecycle with the QC decision buttons inline when it is
// awaiting QC and the user can act on it.
export function GrnApprovalWorkflowCard({ grn, canAct, busy, onApproveQc, onRejectQc, onPost }) {
    if (!grn) return null;
    const status = upper(grn.status);
    const postedOrLater = status === 'POSTED' || status === 'REVERSED';
    const qcDone = status === 'QC_COMPLETED' || postedOrLater;
    const invoices = grn.invoices || [];
    const rows = [];

    rows.push({
        key: 'received',
        kind: status === 'DRAFT' ? 'DRAFT' : 'DONE',
        title: status === 'DRAFT' ? 'Goods received — draft' : 'Goods received',
        subtitle: stamp(grn.createdBy, grn.createdAt),
    });

    if (status === 'DRAFT') {
        rows.push(grn.qcRejected
            ? { key: 'qc', kind: 'REJECTED', title: 'Quality check', subtitle: stamp(grn.qcDecidedBy, grn.qcDecidedAt), remarks: grn.qcRemarks }
            : { key: 'qc', kind: 'QUEUED', title: 'Quality check', subtitle: 'Submit for QC to start' });
    } else if (status === 'QC_PENDING') {
        rows.push({ key: 'qc-sub', kind: 'SUBMITTED', title: 'Submitted for QC', subtitle: stamp(grn.qcSubmittedBy, grn.qcSubmittedAt) });
        rows.push({ key: 'qc', kind: 'CURRENT', title: 'QC approval', subtitle: 'Any user who can edit purchases' });
    } else if (qcDone) {
        rows.push({
            key: 'qc', kind: 'APPROVED', title: 'QC approval',
            subtitle: stamp(grn.qcDecidedBy, grn.qcDecidedAt) || 'Approved (not recorded)',
            remarks: grn.qcRejected ? null : grn.qcRemarks,
        });
    }

    if (status === 'REVERSED') {
        rows.push({ key: 'post', kind: 'REVERSED', title: 'Posted to stock', subtitle: 'Reversed' });
    } else if (status === 'POSTED') {
        rows.push({ key: 'post', kind: 'DONE', title: 'Posted to stock', subtitle: stamp(grn.postedBy, grn.postedAt) || 'Posted' });
    } else {
        rows.push({ key: 'post', kind: status === 'QC_COMPLETED' ? 'CURRENT' : 'QUEUED', title: 'Post to stock', subtitle: 'Adds accepted quantities to inventory' });
    }

    if (status === 'POSTED') {
        if (isFullyInvoiced(grn)) {
            rows.push({ key: 'inv', kind: 'DONE', title: 'Purchase invoice', subtitle: invoices.map((i) => i.invoiceNumber).join(', ') });
        } else if (invoices.length > 0) {
            rows.push({ key: 'inv', kind: 'CURRENT', title: 'Purchase invoice', subtitle: invoices.map((i) => `${i.invoiceNumber} (${String(i.status || '').toLowerCase().replace(/_/g, ' ')})`).join(', ') });
        } else {
            rows.push({ key: 'inv', kind: 'CURRENT', title: 'Purchase invoice', subtitle: 'Not invoiced yet' });
        }
    } else if (status !== 'REVERSED') {
        rows.push({ key: 'inv', kind: 'QUEUED', title: 'Purchase invoice', subtitle: 'After posting' });
    }

    const showQc = status === 'QC_PENDING' && canAct;
    const showPost = status === 'QC_COMPLETED' && canAct;

    return (
        <RailCard title="Approval Workflow" icon={ShieldCheck} collapsible defaultOpen>
            <StepList rows={rows} />
            {showQc && (
                <div className="mt-3 pt-3 border-t border-slate-100 flex gap-2">
                    <button type="button" onClick={onApproveQc} disabled={busy}
                        className="flex-1 h-8 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50">
                        <Check size={13} /> Approve QC
                    </button>
                    <button type="button" onClick={onRejectQc} disabled={busy}
                        className="flex-1 h-8 rounded-md border border-red-200 bg-white hover:bg-red-50 text-red-600 text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50">
                        <X size={13} /> Reject
                    </button>
                </div>
            )}
            {showPost && (
                <div className="mt-3 pt-3 border-t border-slate-100">
                    <button type="button" onClick={onPost} disabled={busy}
                        className="w-full h-8 rounded-md bg-[#F5C742] hover:bg-[#E5B732] text-slate-900 text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50">
                        <PackageCheck size={13} /> Post to Stock
                    </button>
                </div>
            )}
        </RailCard>
    );
}

const GRN_DIALOGS = {
    approve: {
        title: 'Approve QC', confirm: 'Approve QC', tone: 'emerald', Icon: Check, remarks: 'optional', arrow: true,
        body: 'Confirms the received and accepted quantities. The GRN can then be posted to stock.',
        placeholder: 'e.g. Counted and checked',
    },
    reject: {
        title: 'Reject QC', confirm: 'Send back to draft', tone: 'red', Icon: X, remarks: 'required',
        body: 'Sends the GRN back to draft so the receiver can correct it and resubmit. Nothing has been posted yet.',
        placeholder: 'e.g. 2 cartons damaged, received qty to be corrected',
    },
    post: {
        title: 'Post to stock', confirm: 'Post GRN', tone: 'amber', Icon: PackageCheck, remarks: 'none',
        body: 'Adds the accepted quantities to inventory and records the GRN in the ledger. A posted GRN can no longer be edited.',
    },
    submit: {
        title: 'Submit for QC', confirm: 'Submit', tone: 'blue', Icon: Send, remarks: 'none',
        body: 'Sends this GRN for quality check. It can still be edited until it is posted.',
    },
};

export function GrnDecisionDialog({ mode, grnNo, busy, onCancel, onConfirm }) {
    return (
        <WorkflowDecisionDialog config={GRN_DIALOGS[mode] || null} docNo={grnNo} busy={busy} onCancel={onCancel} onConfirm={onConfirm} />
    );
}
