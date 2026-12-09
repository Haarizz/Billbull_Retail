import React, { useEffect, useRef, useState } from 'react';
import {
    ShieldCheck, Check, X, Clock, Send, PackageCheck, CheckCircle2, RotateCcw,
    ArrowRight, Loader2, FileText, Mail,
} from 'lucide-react';
import { RailCard } from './previewParts';

// Approval workflow pieces for the LPO Transaction Preview:
//   getLpoNextStep        — what should happen next in the LPO lifecycle
//   LpoNextStepStrip      — that hint rendered under the preview header
//   LpoApprovalWorkflowCard — right-rail stepper over lpo.approvalHistory
//   ApprovalRemarksDialog — remarks prompt for approve / reject
// The backend owns the workflow (ApprovalWorkflowService): steps are configured
// per module, each approval completes the first PENDING step, and the LPO turns
// APPROVED only after the last step.

export function formatDateTime(value) {
    if (!value) return '';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return String(value);
    return d.toLocaleString('en-GB', {
        day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
    });
}

const upper = (v) => String(v || '').toUpperCase().trim();

export function getPendingStep(lpo) {
    const history = lpo?.approvalHistory || [];
    const idx = history.findIndex((h) => upper(h.status) === 'PENDING');
    return idx < 0 ? null : { step: history[idx], index: idx, total: history.length };
}

// "Emailed to a@b.com by user · 03 Dec 2026, 10:51" from the V165 stamp; '' when unstamped.
export function describeSent(lpo) {
    if (!lpo?.sentToVendorAt) return '';
    const how = upper(lpo.sentToVendorVia) === 'EMAIL'
        ? `Emailed${lpo.sentToVendorEmail ? ` to ${lpo.sentToVendorEmail}` : ''}`
        : 'Marked sent';
    return [how + (lpo.sentToVendorBy ? ` by ${lpo.sentToVendorBy}` : ''), formatDateTime(lpo.sentToVendorAt)].join(' · ');
}

export function getLpoNextStep(lpo) {
    if (!lpo) return null;
    const status = upper(lpo.status);
    const received = Number(lpo.receivedPercentage ?? 0);
    const history = lpo.approvalHistory || [];
    switch (status) {
        case 'DRAFT':
            return { tone: 'slate', icon: Send, label: 'Next: submit for approval', detail: 'The LPO is a draft. Review the lines and submit it to start the approval workflow.' };
        case 'PENDING_APPROVAL': {
            const pending = getPendingStep(lpo);
            if (!pending) {
                return { tone: 'amber', icon: Clock, label: 'Next: final approval', detail: 'Approve to release this order to the vendor.' };
            }
            const who = pending.step.displayName || pending.step.roleCode || 'approver';
            return {
                tone: 'amber', icon: Clock,
                label: `Awaiting ${who}`,
                detail: `Approval step ${pending.index + 1} of ${pending.total}${pending.step.roleCode ? ` · role ${pending.step.roleCode}` : ''}`,
            };
        }
        case 'APPROVED':
            return { tone: 'blue', icon: Mail, label: 'Next: send to vendor', detail: 'Approved. Email the LPO to the vendor (PDF attached), or mark it sent if you shared it another way.' };
        case 'SENT_TO_VENDOR':
            return { tone: 'blue', icon: PackageCheck, label: 'Next: receive goods', detail: `${describeSent(lpo) || 'Sent to the vendor'}. Receive the delivery with a GRN when it arrives.` };
        case 'PARTIALLY_RECEIVED':
            return { tone: 'orange', icon: PackageCheck, label: 'Next: receive remaining goods', detail: `${received}% received so far. Post another GRN for the balance.` };
        case 'COMPLETED':
            return { tone: 'emerald', icon: CheckCircle2, label: 'Fully received', detail: 'All ordered quantities have been received. No further action needed.' };
        case 'REJECTED':
        case 'CANCELLED': {
            const rejected = history.find((h) => upper(h.status) === 'REJECTED');
            return rejected
                ? { tone: 'red', icon: RotateCcw, label: `Rejected by ${rejected.approvedBy || rejected.displayName || 'approver'}`, detail: `${rejected.remarks ? `“${rejected.remarks}” · ` : ''}Revert to draft to revise and resubmit.` }
                : { tone: 'slate', icon: X, label: 'Cancelled', detail: 'Revert to draft to revise and resubmit.' };
        }
        default:
            return null;
    }
}

const TONES = {
    slate: 'bg-slate-50 border-slate-200 text-slate-700 [&_svg]:text-slate-400',
    amber: 'bg-[#FFF8E7] border-[#FDE6A9] text-[#8A6200] [&_svg]:text-[#D99A00]',
    blue: 'bg-blue-50 border-blue-100 text-blue-800 [&_svg]:text-blue-500',
    orange: 'bg-orange-50 border-orange-100 text-orange-800 [&_svg]:text-orange-500',
    emerald: 'bg-emerald-50 border-emerald-100 text-emerald-800 [&_svg]:text-emerald-500',
    red: 'bg-red-50 border-red-100 text-red-800 [&_svg]:text-red-500',
};

export function LpoNextStepStrip({ lpo, action }) {
    const next = getLpoNextStep(lpo);
    if (!next) return null;
    const Icon = next.icon;
    return (
        <div className={`mt-3 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 rounded-lg border px-3 py-2 ${TONES[next.tone] || TONES.slate}`}>
            <div className="flex items-start gap-2 min-w-0 flex-1">
                <Icon size={15} className="mt-0.5 shrink-0" />
                <div className="min-w-0">
                    <div className="text-xs font-bold">{next.label}</div>
                    <div className="text-[11px] opacity-80 wrap-break-word">{next.detail}</div>
                </div>
            </div>
            {action}
        </div>
    );
}

// Stepper dot + pill per step state.
const STEP_STYLES = {
    DONE: { dot: 'bg-emerald-500 text-white', pill: 'bg-emerald-50 text-emerald-700 border-emerald-200', label: 'Approved', Icon: Check },
    REJECTED: { dot: 'bg-red-500 text-white', pill: 'bg-red-50 text-red-700 border-red-200', label: 'Rejected', Icon: X },
    CURRENT: { dot: 'bg-[#F5C742] text-slate-900 ring-4 ring-[#FFF8E7]', pill: 'bg-[#FFF8E7] text-[#8A6200] border-[#FDE6A9]', label: 'Awaiting', Icon: Clock },
    QUEUED: { dot: 'bg-slate-200 text-slate-500', pill: 'bg-slate-50 text-slate-500 border-slate-200', label: 'Queued', Icon: Clock },
    CANCELLED: { dot: 'bg-slate-200 text-slate-400', pill: 'bg-slate-50 text-slate-400 border-slate-200', label: 'Skipped', Icon: X },
    SUBMITTED: { dot: 'bg-blue-500 text-white', pill: 'bg-blue-50 text-blue-700 border-blue-200', label: 'Submitted', Icon: Send },
    SENT: { dot: 'bg-blue-500 text-white', pill: 'bg-blue-50 text-blue-700 border-blue-200', label: 'Sent', Icon: Mail },
    NOT_SENT: { dot: 'bg-slate-200 text-slate-500', pill: 'bg-slate-50 text-slate-500 border-slate-200', label: 'Not sent', Icon: Mail },
    DRAFT: { dot: 'bg-slate-300 text-white', pill: 'bg-slate-50 text-slate-600 border-slate-200', label: 'Draft', Icon: FileText },
};

function StepRow({ kind, title, subtitle, remarks, last }) {
    const s = STEP_STYLES[kind] || STEP_STYLES.QUEUED;
    return (
        <li className="relative flex gap-3 pb-3 last:pb-0">
            {!last && <span className="absolute left-2.75 top-6 -bottom-0.5 w-px bg-slate-200" aria-hidden />}
            <span className={`relative z-10 mt-0.5 h-6 w-6 shrink-0 rounded-full flex items-center justify-center ${s.dot}`}>
                <s.Icon size={12} strokeWidth={3} />
            </span>
            <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-2">
                    <div className={`text-xs font-semibold wrap-break-word ${kind === 'CANCELLED' ? 'text-slate-400 line-through' : 'text-slate-800'}`}>{title}</div>
                    <span className={`shrink-0 px-1.5 py-0.5 rounded border text-[9px] font-bold uppercase tracking-wide ${s.pill}`}>{s.label}</span>
                </div>
                {subtitle && <div className="text-[11px] text-slate-500 wrap-break-word">{subtitle}</div>}
                {remarks && <div className="mt-1 text-[11px] italic text-slate-600 bg-slate-50 border border-slate-100 rounded px-2 py-1 wrap-break-word">“{remarks}”</div>}
            </div>
        </li>
    );
}

export function LpoApprovalWorkflowCard({ lpo, canApprove, busy, onApprove, onReject }) {
    if (!lpo) return null;
    const status = upper(lpo.status);
    const history = [...(lpo.approvalHistory || [])].sort((a, b) => (a.stepOrder ?? 0) - (b.stepOrder ?? 0));
    const currentIdx = history.findIndex((h) => upper(h.status) === 'PENDING');
    const isDraft = status === 'DRAFT';

    const rows = [];
    rows.push({
        key: 'raised',
        kind: isDraft ? 'DRAFT' : 'SUBMITTED',
        title: isDraft ? 'Draft — not yet submitted' : 'Submitted for approval',
        subtitle: [lpo.createdBy && `by ${lpo.createdBy}`, formatDateTime(lpo.createdAt)].filter(Boolean).join(' · '),
    });

    history.forEach((h, i) => {
        const st = upper(h.status);
        let kind = 'QUEUED';
        if (st === 'APPROVED') kind = 'DONE';
        else if (st === 'REJECTED') kind = 'REJECTED';
        else if (st === 'CANCELLED') kind = 'CANCELLED';
        else if (i === currentIdx && status === 'PENDING_APPROVAL') kind = 'CURRENT';
        const acted = st === 'APPROVED' || st === 'REJECTED';
        rows.push({
            key: `step-${h.stepOrder ?? i}`,
            kind,
            title: h.displayName || `Step ${h.stepOrder ?? i + 1}`,
            subtitle: acted
                ? [h.approvedBy && `by ${h.approvedBy}`, formatDateTime(h.approvedAt)].filter(Boolean).join(' · ')
                : (h.roleCode ? `Any approver with role ${h.roleCode}` : 'Any approver'),
            remarks: h.remarks,
        });
    });

    // No configured workflow steps: the backend approves in a single action and
    // only stamps approvedBy/approvedAt on the LPO itself.
    if (history.length === 0 && !isDraft) {
        if (lpo.approvedBy || ['APPROVED', 'SENT_TO_VENDOR', 'PARTIALLY_RECEIVED', 'COMPLETED'].includes(status)) {
            rows.push({
                key: 'approved',
                kind: 'DONE',
                title: 'Approval',
                subtitle: [lpo.approvedBy && `by ${lpo.approvedBy}`, formatDateTime(lpo.approvedAt)].filter(Boolean).join(' · '),
            });
        } else if (status === 'PENDING_APPROVAL') {
            rows.push({ key: 'approval', kind: 'CURRENT', title: 'Approval', subtitle: 'Any approver' });
        } else if (status === 'CANCELLED' || status === 'REJECTED') {
            rows.push({ key: 'rejected', kind: 'REJECTED', title: 'Approval', subtitle: 'Rejected' });
        }
    }

    // Release to the vendor, the step after the last approval.
    if (status === 'APPROVED') {
        rows.push({ key: 'sent', kind: 'NOT_SENT', title: 'Send to vendor', subtitle: 'Email the LPO or mark it sent' });
    } else if (['SENT_TO_VENDOR', 'PARTIALLY_RECEIVED', 'COMPLETED'].includes(status)) {
        rows.push({
            key: 'sent', kind: 'SENT', title: 'Sent to vendor',
            subtitle: describeSent(lpo) || (status === 'SENT_TO_VENDOR' ? 'Sent' : 'Released (not recorded)'),
        });
    }

    const showActions = status === 'PENDING_APPROVAL' && canApprove;

    return (
        <RailCard title="Approval Workflow" icon={ShieldCheck} collapsible defaultOpen>
            <ol className="pt-1">
                {rows.map((r, i) => (
                    <StepRow key={r.key} kind={r.kind} title={r.title} subtitle={r.subtitle} remarks={r.remarks} last={i === rows.length - 1} />
                ))}
            </ol>
            {showActions && (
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
        </RailCard>
    );
}

// Remarks prompt for approve/reject. Rejection needs a reason so the requester
// knows what to fix; approval remarks are optional.
export function ApprovalRemarksDialog({ mode, lpo, busy, onCancel, onConfirm }) {
    const [remarks, setRemarks] = useState('');
    const ref = useRef(null);
    const isReject = mode === 'reject';

    useEffect(() => {
        if (!mode) return undefined;
        const t = setTimeout(() => ref.current?.focus(), 30);
        const onKey = (e) => { if (e.key === 'Escape' && !busy) onCancel?.(); };
        document.addEventListener('keydown', onKey);
        return () => { clearTimeout(t); document.removeEventListener('keydown', onKey); };
    }, [mode, busy, onCancel]);

    if (!mode) return null;
    const pending = getPendingStep(lpo);
    const stepName = pending?.step?.displayName;
    const canConfirm = !busy && (!isReject || remarks.trim().length > 0);

    return (
        <div className="fixed inset-0 z-60 flex items-center justify-center p-4">
            <button type="button" aria-label="Close" onClick={() => !busy && onCancel?.()} className="absolute inset-0 bg-slate-900/40" />
            <div role="dialog" aria-modal="true" aria-labelledby="lpo-approval-dialog-title"
                className="relative w-full max-w-md bg-white rounded-xl shadow-xl border border-slate-200 overflow-hidden">
                <div className={`px-5 py-3.5 border-b ${isReject ? 'bg-red-50 border-red-100' : 'bg-emerald-50 border-emerald-100'}`}>
                    <h2 id="lpo-approval-dialog-title" className={`text-sm font-bold flex items-center gap-2 ${isReject ? 'text-red-700' : 'text-emerald-700'}`}>
                        {isReject ? <X size={16} /> : <Check size={16} />}
                        {isReject ? 'Reject' : 'Approve'} {lpo?.lpoNumber}
                    </h2>
                    <p className="text-[11px] text-slate-600 mt-0.5">
                        {stepName ? <>Step: <span className="font-semibold">{stepName}</span>{pending.total > 1 ? ` (${pending.index + 1} of ${pending.total})` : ''}. </> : null}
                        {isReject
                            ? 'Rejecting cancels the remaining steps. The requester can revert it to draft and resubmit.'
                            : (pending && pending.index + 1 < pending.total
                                ? 'The LPO moves on to the next approver.'
                                : 'This is the final approval. The LPO becomes Approved and ready to receive goods.')}
                    </p>
                </div>
                <div className="px-5 py-4">
                    <label htmlFor="lpo-approval-remarks" className="text-xs font-semibold text-slate-700">
                        {isReject ? 'Reason for rejection' : 'Remarks'} {isReject ? <span className="text-red-500">*</span> : <span className="text-slate-400 font-normal">(optional)</span>}
                    </label>
                    <textarea id="lpo-approval-remarks" ref={ref} rows={3} value={remarks} maxLength={500}
                        onChange={(e) => setRemarks(e.target.value)}
                        placeholder={isReject ? 'e.g. Price above agreed rate, revise with vendor' : 'Add a note for the record'}
                        className="mt-1.5 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F5C742] focus:border-[#F5C742] resize-none" />
                </div>
                <div className="px-5 py-3 bg-slate-50 border-t border-slate-100 flex justify-end gap-2">
                    <button type="button" onClick={onCancel} disabled={busy}
                        className="h-8 px-3 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium disabled:opacity-50">
                        Cancel
                    </button>
                    <button type="button" onClick={() => onConfirm?.(remarks.trim())} disabled={!canConfirm}
                        className={`h-8 px-4 rounded-md text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50 ${isReject ? 'bg-red-600 hover:bg-red-700' : 'bg-emerald-600 hover:bg-emerald-700'}`}>
                        {busy ? <Loader2 size={13} className="animate-spin" /> : (isReject ? <X size={13} /> : <Check size={13} />)}
                        {isReject ? 'Reject LPO' : 'Approve'}
                        {!isReject && !busy && <ArrowRight size={12} />}
                    </button>
                </div>
            </div>
        </div>
    );
}
