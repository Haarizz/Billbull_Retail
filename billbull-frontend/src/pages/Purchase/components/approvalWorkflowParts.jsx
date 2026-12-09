import React, { useEffect, useRef, useState } from 'react';
import { Check, X, Clock, Send, FileText, Undo2, Loader2, ArrowRight, Wallet } from 'lucide-react';

// Shared building blocks for the purchase Transaction Previews' approval workflow
// (GRN, Purchase Invoice): a "what happens next" strip, a stepper row, and a
// confirmation dialog with optional/required remarks.

export function formatDateTime(value) {
    if (!value) return '';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return String(value);
    return d.toLocaleString('en-GB', {
        day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
    });
}

export const stamp = (by, at) => [by && `by ${by}`, formatDateTime(at)].filter(Boolean).join(' · ');

const STRIP_TONES = {
    slate: 'bg-slate-50 border-slate-200 text-slate-700 [&_svg]:text-slate-400',
    amber: 'bg-[#FFF8E7] border-[#FDE6A9] text-[#8A6200] [&_svg]:text-[#D99A00]',
    blue: 'bg-blue-50 border-blue-100 text-blue-800 [&_svg]:text-blue-500',
    orange: 'bg-orange-50 border-orange-100 text-orange-800 [&_svg]:text-orange-500',
    emerald: 'bg-emerald-50 border-emerald-100 text-emerald-800 [&_svg]:text-emerald-500',
    red: 'bg-red-50 border-red-100 text-red-800 [&_svg]:text-red-500',
};

// next: { tone, icon, label, detail } or null.
export function NextStepStrip({ next, action }) {
    if (!next) return null;
    const Icon = next.icon;
    return (
        <div className={`mt-3 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 rounded-lg border px-3 py-2 ${STRIP_TONES[next.tone] || STRIP_TONES.slate}`}>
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

const STEP_STYLES = {
    DONE: { dot: 'bg-emerald-500 text-white', pill: 'bg-emerald-50 text-emerald-700 border-emerald-200', label: 'Done', Icon: Check },
    APPROVED: { dot: 'bg-emerald-500 text-white', pill: 'bg-emerald-50 text-emerald-700 border-emerald-200', label: 'Approved', Icon: Check },
    PAID: { dot: 'bg-emerald-500 text-white', pill: 'bg-emerald-50 text-emerald-700 border-emerald-200', label: 'Paid', Icon: Wallet },
    PARTIAL: { dot: 'bg-orange-500 text-white', pill: 'bg-orange-50 text-orange-700 border-orange-200', label: 'Partial', Icon: Wallet },
    REJECTED: { dot: 'bg-red-500 text-white', pill: 'bg-red-50 text-red-700 border-red-200', label: 'Rejected', Icon: X },
    CURRENT: { dot: 'bg-[#F5C742] text-slate-900 ring-4 ring-[#FFF8E7]', pill: 'bg-[#FFF8E7] text-[#8A6200] border-[#FDE6A9]', label: 'Awaiting', Icon: Clock },
    QUEUED: { dot: 'bg-slate-200 text-slate-500', pill: 'bg-slate-50 text-slate-500 border-slate-200', label: 'Pending', Icon: Clock },
    SUBMITTED: { dot: 'bg-blue-500 text-white', pill: 'bg-blue-50 text-blue-700 border-blue-200', label: 'Submitted', Icon: Send },
    DRAFT: { dot: 'bg-slate-300 text-white', pill: 'bg-slate-50 text-slate-600 border-slate-200', label: 'Draft', Icon: FileText },
    REVERSED: { dot: 'bg-red-500 text-white', pill: 'bg-red-50 text-red-700 border-red-200', label: 'Reversed', Icon: Undo2 },
    EXPIRED: { dot: 'bg-amber-400 text-white', pill: 'bg-amber-50 text-amber-700 border-amber-200', label: 'Expired', Icon: Clock },
    SKIPPED: { dot: 'bg-slate-200 text-slate-400', pill: 'bg-slate-50 text-slate-400 border-slate-200', label: 'Skipped', Icon: X },
};

// pill: optional label override (e.g. DONE shown as "Delivered").
export function StepRow({ kind, title, subtitle, remarks, pill, last }) {
    const s = STEP_STYLES[kind] || STEP_STYLES.QUEUED;
    return (
        <li className="relative flex gap-3 pb-3 last:pb-0">
            {!last && <span className="absolute left-2.75 top-6 -bottom-0.5 w-px bg-slate-200" aria-hidden />}
            <span className={`relative z-10 mt-0.5 h-6 w-6 shrink-0 rounded-full flex items-center justify-center ${s.dot}`}>
                <s.Icon size={12} strokeWidth={3} />
            </span>
            <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-2">
                    <div className="text-xs font-semibold text-slate-800 wrap-break-word">{title}</div>
                    <span className={`shrink-0 px-1.5 py-0.5 rounded border text-[9px] font-bold uppercase tracking-wide ${s.pill}`}>{pill || s.label}</span>
                </div>
                {subtitle && <div className="text-[11px] text-slate-500 wrap-break-word">{subtitle}</div>}
                {remarks && <div className="mt-1 text-[11px] italic text-slate-600 bg-slate-50 border border-slate-100 rounded px-2 py-1 wrap-break-word">“{remarks}”</div>}
            </div>
        </li>
    );
}

export function StepList({ rows }) {
    return (
        <ol className="pt-1">
            {rows.map((r, i) => (
                <StepRow key={r.key} kind={r.kind} title={r.title} subtitle={r.subtitle} remarks={r.remarks} pill={r.pill} last={i === rows.length - 1} />
            ))}
        </ol>
    );
}

const DIALOG_TONES = {
    emerald: { head: 'bg-emerald-50 border-emerald-100 text-emerald-700', btn: 'bg-emerald-600 hover:bg-emerald-700 text-white' },
    red: { head: 'bg-red-50 border-red-100 text-red-700', btn: 'bg-red-600 hover:bg-red-700 text-white' },
    amber: { head: 'bg-[#FFF8E7] border-[#FDE6A9] text-[#8A6200]', btn: 'bg-[#F5C742] hover:bg-[#E5B732] text-slate-900' },
    blue: { head: 'bg-blue-50 border-blue-100 text-blue-700', btn: 'bg-blue-600 hover:bg-blue-700 text-white' },
};

// Confirmation for a workflow step.
// config: { title, confirm, tone, Icon, body, remarks: 'none'|'optional'|'required', placeholder?, arrow? }
// children: optional extra content (e.g. a stock check) shown above the remarks; blocked disables confirm.
export function WorkflowDecisionDialog({ config, docNo, busy, onCancel, onConfirm, children, blocked = false }) {
    const [remarks, setRemarks] = useState('');
    const ref = useRef(null);

    useEffect(() => {
        if (!config) return undefined;
        const t = setTimeout(() => ref.current?.focus(), 30);
        const onKey = (e) => { if (e.key === 'Escape' && !busy) onCancel?.(); };
        document.addEventListener('keydown', onKey);
        return () => { clearTimeout(t); document.removeEventListener('keydown', onKey); };
    }, [config, busy, onCancel]);

    if (!config) return null;
    const tone = DIALOG_TONES[config.tone] || DIALOG_TONES.blue;
    const Icon = config.Icon;
    const canConfirm = !busy && !blocked && (config.remarks !== 'required' || remarks.trim().length > 0);

    return (
        <div className="fixed inset-0 z-60 flex items-center justify-center p-4">
            <button type="button" aria-label="Close" onClick={() => !busy && onCancel?.()} className="absolute inset-0 bg-slate-900/40" />
            <div role="dialog" aria-modal="true" aria-labelledby="workflow-decision-title"
                className="relative w-full max-w-md bg-white rounded-xl shadow-xl border border-slate-200 overflow-hidden">
                <div className={`px-5 py-3.5 border-b ${tone.head}`}>
                    <h2 id="workflow-decision-title" className="text-sm font-bold flex items-center gap-2">
                        <Icon size={16} /> {config.title} {docNo}
                    </h2>
                    <p className="text-[11px] text-slate-600 mt-0.5">{config.body}</p>
                </div>
                {children && <div className={`px-5 pt-4 ${config.remarks === 'none' ? 'pb-4' : ''}`}>{children}</div>}
                {config.remarks !== 'none' && (
                    <div className="px-5 py-4">
                        <label htmlFor="workflow-decision-remarks" className="text-xs font-semibold text-slate-700">
                            {config.remarks === 'required'
                                ? <>Reason <span className="text-red-500">*</span></>
                                : <>Remarks <span className="text-slate-400 font-normal">(optional)</span></>}
                        </label>
                        <textarea id="workflow-decision-remarks" ref={ref} rows={3} value={remarks} maxLength={1000}
                            onChange={(e) => setRemarks(e.target.value)}
                            placeholder={config.placeholder || ''}
                            className="mt-1.5 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F5C742] focus:border-[#F5C742] resize-none" />
                    </div>
                )}
                <div className="px-5 py-3 bg-slate-50 border-t border-slate-100 flex justify-end gap-2">
                    <button type="button" onClick={onCancel} disabled={busy}
                        className="h-8 px-3 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium disabled:opacity-50">
                        Cancel
                    </button>
                    <button type="button" onClick={() => onConfirm?.(remarks.trim())} disabled={!canConfirm}
                        className={`h-8 px-4 rounded-md text-xs font-bold flex items-center gap-1.5 disabled:opacity-50 ${tone.btn}`}>
                        {busy ? <Loader2 size={13} className="animate-spin" /> : <Icon size={13} />}
                        {config.confirm}
                        {!busy && config.arrow && <ArrowRight size={12} />}
                    </button>
                </div>
            </div>
        </div>
    );
}
