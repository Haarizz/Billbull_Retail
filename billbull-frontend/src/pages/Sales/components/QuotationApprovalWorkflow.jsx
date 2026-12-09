import React from 'react';
import {
    ShieldCheck, Check, X, Clock, Send, CheckCircle2, RotateCcw, ArrowRightLeft,
    FileText, CalendarClock, AlertTriangle, Loader2, PackageCheck,
} from 'lucide-react';
import { RailCard } from '../../Purchase/components/previewParts';
import { NextStepStrip, StepList, WorkflowDecisionDialog, stamp } from '../../Purchase/components/approvalWorkflowParts';
import { normalizeQuotationStatus } from '../utils/quotationStatusBadge';
import { formatDisplayDate } from '@billbull/shared/utils/dateUtils';

// Approval workflow pieces for the Quotation Transaction Preview — the sales analog
// of the Purchase Invoice / LPO workflow:
//   getQuotationNextStep          — what should happen next
//   QuotationNextStepStrip        — that hint under the preview header
//   QuotationApprovalWorkflowCard — stepper: Drafted → Submitted → Approval → Converted
//   QuotationDecisionDialog       — confirm for submit / approve / reject / reopen
// The backend owns the workflow (QuotationService.submitForApproval/approve/reject/reopen)
// and stamps who did what (V170).

const todayIso = () => new Date().toISOString().slice(0, 10);

// Days until validTill (negative once past); null when there is no validity date.
export function daysToExpiry(qtn) {
    if (!qtn?.validTill) return null;
    const end = new Date(`${String(qtn.validTill).slice(0, 10)}T00:00:00`);
    const now = new Date(`${todayIso()}T00:00:00`);
    if (Number.isNaN(end.getTime())) return null;
    return Math.round((end - now) / 86400000);
}

export function getQuotationNextStep(qtn) {
    if (!qtn) return null;
    const status = normalizeQuotationStatus(qtn.status);
    const left = daysToExpiry(qtn);
    const validity = left == null ? '' : left < 0 ? ` Validity ended ${formatDisplayDate(qtn.validTill)}.` : left === 0 ? ' Valid until today.' : ` Valid for ${left} more day${left === 1 ? '' : 's'}.`;
    switch (status) {
        case 'DRAFT':
            if (left != null && left < 0) {
                return { tone: 'orange', icon: CalendarClock, label: 'Validity has ended', detail: `Valid Till was ${formatDisplayDate(qtn.validTill)}. Edit the quotation and extend it before submitting.` };
            }
            return qtn.rejectedAt
                ? { tone: 'red', icon: RotateCcw, label: `Rejected${qtn.rejectedBy ? ` by ${qtn.rejectedBy}` : ''}`, detail: `${qtn.rejectionReason ? `“${qtn.rejectionReason}” · ` : ''}Revise the lines or prices, then submit for approval again.` }
                : { tone: 'slate', icon: Send, label: 'Next: submit for approval', detail: 'Check the customer, prices and validity, then submit the quotation to an approver.' };
        case 'PENDING_APPROVAL':
            return {
                tone: 'amber', icon: Clock, label: 'Awaiting approval',
                detail: `${qtn.submittedBy ? `Submitted by ${qtn.submittedBy}. ` : ''}An approver can approve it to release it to the customer, or reject it with a reason.${validity}`,
            };
        case 'APPROVED':
            return {
                tone: left != null && left <= 2 ? 'orange' : 'blue', icon: ArrowRightLeft,
                label: 'Next: convert the quotation',
                detail: `Approved${qtn.approvedBy ? ` by ${qtn.approvedBy}` : ''}. Share it with the customer, then convert it to a Sales Order or straight to an Invoice when they accept.${validity}`,
            };
        case 'CONVERTED':
            return { tone: 'emerald', icon: PackageCheck, label: 'Converted to Sales Order', detail: 'Follow the order from the Sales Orders screen.' };
        case 'INVOICED':
            return { tone: 'emerald', icon: CheckCircle2, label: 'Invoiced', detail: 'This quotation has been invoiced. No further action needed.' };
        case 'REJECTED':
            return { tone: 'red', icon: RotateCcw, label: `Rejected${qtn.rejectedBy ? ` by ${qtn.rejectedBy}` : ''}`, detail: `${qtn.rejectionReason ? `“${qtn.rejectionReason}” · ` : ''}Reopen it as a draft to correct and resubmit, or Revise to start a new version.` };
        case 'EXPIRED':
            return { tone: 'orange', icon: CalendarClock, label: 'Expired', detail: `Validity ended${qtn.validTill ? ` ${formatDisplayDate(qtn.validTill)}` : ''}. Reopen it as a draft and extend Valid Till, or Revise it.` };
        default:
            return null;
    }
}

export function QuotationNextStepStrip({ quotation, action }) {
    return <NextStepStrip next={getQuotationNextStep(quotation)} action={action} />;
}

export function QuotationApprovalWorkflowCard({
    quotation, canDecide, canSubmit, canReopen, canConvert, busy,
    onSubmit, onApprove, onReject, onReopen, onConvertToOrder, onProceedToInvoice,
}) {
    if (!quotation) return null;
    const status = normalizeQuotationStatus(quotation.status);
    const rows = [];

    rows.push({
        key: 'drafted',
        kind: status === 'DRAFT' ? 'DRAFT' : 'DONE',
        title: status === 'DRAFT' ? 'Quotation drafted' : 'Quotation prepared',
        subtitle: [quotation.date && formatDisplayDate(quotation.date), quotation.branchName].filter(Boolean).join(' · '),
        pill: status === 'DRAFT' ? 'Draft' : 'Done',
    });

    const submitted = Boolean(quotation.submittedAt) || ['PENDING_APPROVAL'].includes(status);
    if (status === 'DRAFT') {
        rows.push(quotation.rejectedAt
            ? { key: 'approval', kind: 'REJECTED', title: 'Approval', subtitle: stamp(quotation.rejectedBy, quotation.rejectedAt), remarks: quotation.rejectionReason }
            : { key: 'approval', kind: 'QUEUED', title: 'Approval', subtitle: 'Submit for approval to start' });
    } else {
        if (submitted) {
            rows.push({ key: 'submitted', kind: 'SUBMITTED', title: 'Submitted for approval', subtitle: stamp(quotation.submittedBy, quotation.submittedAt) || 'Submitted' });
        }
        if (status === 'PENDING_APPROVAL') {
            rows.push({ key: 'approval', kind: 'CURRENT', title: 'Approval', subtitle: 'Any user with approve rights on quotations' });
        } else if (status === 'REJECTED') {
            rows.push({ key: 'approval', kind: 'REJECTED', title: 'Approval', subtitle: stamp(quotation.rejectedBy, quotation.rejectedAt) || 'Rejected', remarks: quotation.rejectionReason });
        } else if (quotation.approvedAt || ['APPROVED', 'CONVERTED', 'INVOICED'].includes(status)) {
            rows.push({
                key: 'approval', kind: 'APPROVED', title: submitted ? 'Approved' : 'Approved directly',
                subtitle: stamp(quotation.approvedBy, quotation.approvedAt) || 'Approved',
                remarks: quotation.approvalRemarks,
            });
        } else if (status === 'EXPIRED') {
            rows.push({ key: 'approval', kind: 'SKIPPED', title: 'Approval', subtitle: 'Not decided before expiry', pill: 'Skipped' });
        }
    }

    if (status === 'EXPIRED') {
        rows.push({ key: 'outcome', kind: 'EXPIRED', title: 'Validity', subtitle: quotation.validTill ? `Ended ${formatDisplayDate(quotation.validTill)}` : 'Expired' });
    } else if (status === 'CONVERTED') {
        rows.push({ key: 'outcome', kind: 'DONE', title: 'Customer accepted', subtitle: 'Converted to a Sales Order', pill: 'Converted' });
    } else if (status === 'INVOICED') {
        rows.push({ key: 'outcome', kind: 'DONE', title: 'Customer accepted', subtitle: 'Invoiced', pill: 'Invoiced' });
    } else if (status === 'APPROVED') {
        rows.push({ key: 'outcome', kind: 'CURRENT', title: 'Customer acceptance', subtitle: 'Convert to a Sales Order or Invoice', pill: 'Next' });
    } else if (status !== 'REJECTED') {
        rows.push({ key: 'outcome', kind: 'QUEUED', title: 'Customer acceptance', subtitle: 'After approval' });
    }

    const showDecision = status === 'PENDING_APPROVAL' && canDecide;
    const showSubmit = status === 'DRAFT' && canSubmit;
    const showReopen = ['REJECTED', 'EXPIRED'].includes(status) && canReopen;
    const showConvert = status === 'APPROVED' && canConvert && (onConvertToOrder || onProceedToInvoice);

    return (
        <RailCard title="Approval Workflow" icon={ShieldCheck} collapsible defaultOpen>
            <StepList rows={rows} />
            {showDecision && (
                <div className="mt-3 pt-3 border-t border-slate-100 flex gap-2">
                    <button type="button" onClick={onApprove} disabled={busy}
                        className="flex-1 h-8 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50">
                        <Check size={13} /> Approve
                    </button>
                    <button type="button" onClick={onReject} disabled={busy}
                        className="flex-1 h-8 rounded-md border border-red-200 bg-white hover:bg-red-50 text-red-600 text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50">
                        <X size={13} /> Reject
                    </button>
                </div>
            )}
            {showSubmit && (
                <div className="mt-3 pt-3 border-t border-slate-100">
                    <button type="button" onClick={onSubmit} disabled={busy}
                        className="w-full h-8 rounded-md bg-[#F5C742] hover:bg-[#E5B732] text-slate-900 text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50">
                        <Send size={13} /> Submit for Approval
                    </button>
                </div>
            )}
            {showReopen && (
                <div className="mt-3 pt-3 border-t border-slate-100">
                    <button type="button" onClick={onReopen} disabled={busy}
                        className="w-full h-8 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50">
                        <RotateCcw size={13} /> Reopen as Draft
                    </button>
                </div>
            )}
            {showConvert && (
                <div className="mt-3 pt-3 border-t border-slate-100 flex gap-2">
                    {onConvertToOrder && (
                        <button type="button" onClick={onConvertToOrder} disabled={busy}
                            className="flex-1 h-8 rounded-md border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50">
                            <ArrowRightLeft size={13} /> Sales Order
                        </button>
                    )}
                    {onProceedToInvoice && (
                        <button type="button" onClick={onProceedToInvoice} disabled={busy}
                            className="flex-1 h-8 rounded-md border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50">
                            <FileText size={13} /> Invoice
                        </button>
                    )}
                </div>
            )}
        </RailCard>
    );
}

const DIALOGS = {
    submit: {
        title: 'Submit for approval', confirm: 'Submit', tone: 'blue', Icon: Send, remarks: 'none',
        body: 'Sends this quotation to an approver. A rejection comes back with a reason so it can be corrected.',
    },
    approve: {
        title: 'Approve', confirm: 'Approve', tone: 'emerald', Icon: Check, remarks: 'optional', arrow: true,
        body: 'Approves the quotation so it can be shared with the customer and converted to a Sales Order or Invoice. It becomes view-only; use Revise to change it later.',
        placeholder: 'e.g. Margin and discount checked',
    },
    reject: {
        title: 'Reject', confirm: 'Reject quotation', tone: 'red', Icon: X, remarks: 'required',
        body: 'Rejects the quotation. The salesperson can reopen it as a draft, correct it and resubmit.',
        placeholder: 'e.g. Discount above the allowed limit',
    },
    reopen: {
        title: 'Reopen as draft', confirm: 'Reopen', tone: 'amber', Icon: RotateCcw, remarks: 'none',
        body: 'Moves the quotation back to Draft so it can be edited (for example to extend Valid Till) and submitted again. The number stays the same.',
    },
};

// Stock shortfalls for the approve dialog, from GET /quotations/{id}/stock-check.
// stock: { loading, error, lines: [{ itemCode, itemName, requestedQty, availableQty, sufficient }] } | null
function StockCheckPanel({ stock, required }) {
    if (!stock) return null;
    if (stock.loading) {
        return <div className="text-[11px] text-slate-500 flex items-center gap-1.5"><Loader2 size={12} className="animate-spin" /> Checking stock…</div>;
    }
    if (stock.error) {
        return <div className="text-[11px] text-slate-500">Stock check unavailable.</div>;
    }
    const short = (stock.lines || []).filter((l) => !l.sufficient);
    if (short.length === 0) {
        return <div className="text-[11px] text-emerald-700 flex items-center gap-1.5"><CheckCircle2 size={12} /> All lines are in stock.</div>;
    }
    return (
        <div className={`rounded-md border px-3 py-2 ${required ? 'bg-red-50 border-red-100' : 'bg-orange-50 border-orange-100'}`}>
            <div className={`text-[11px] font-bold flex items-center gap-1.5 ${required ? 'text-red-700' : 'text-orange-700'}`}>
                <AlertTriangle size={12} /> {short.length} line{short.length === 1 ? '' : 's'} short of stock
                {required ? ' — stock check is required in Sales Settings' : ''}
            </div>
            <ul className="mt-1 space-y-0.5 max-h-28 overflow-y-auto">
                {short.map((l) => (
                    <li key={`${l.itemCode}-${l.itemName}`} className="text-[11px] text-slate-700 flex justify-between gap-2">
                        <span className="truncate" title={l.itemName}>{l.itemCode !== 'N/A' ? `${l.itemCode} · ` : ''}{l.itemName}</span>
                        <span className="shrink-0 tabular-nums">{Math.max(0, l.availableQty)} / {l.requestedQty}</span>
                    </li>
                ))}
            </ul>
        </div>
    );
}

export function QuotationDecisionDialog({ mode, quotation, busy, stock, stockCheckRequired, onCancel, onConfirm }) {
    const config = mode ? DIALOGS[mode] || null : null;
    const short = (stock?.lines || []).some((l) => !l.sufficient);
    const blocked = mode === 'approve' && stockCheckRequired && (short || stock?.loading);
    return (
        <WorkflowDecisionDialog config={config} docNo={quotation?.qtnNo} busy={busy} blocked={blocked}
            onCancel={onCancel} onConfirm={onConfirm}>
            {mode === 'approve' ? <StockCheckPanel stock={stock} required={stockCheckRequired} /> : null}
        </WorkflowDecisionDialog>
    );
}
