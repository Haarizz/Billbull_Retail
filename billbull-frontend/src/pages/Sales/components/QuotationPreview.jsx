import React, { useEffect, useMemo, useState, useCallback } from 'react';
import {
    X, Edit, Printer, Mail, Clock, User, MessageSquare, MessageCircle, GitBranch,
    Building2, Link2, CalendarClock, Send, Check, RotateCcw, ArrowRightLeft, FileText,
    AlertTriangle, ExternalLink,
} from 'lucide-react';
import toast from 'react-hot-toast';
import RecordPreviewShell from './RecordPreviewShell';
import QuotationItemsTable from './QuotationItemsTable';
import { OverflowMenu, MenuItem, CopyField, InfoRow, RailCard, SummaryStrip } from '../../Purchase/components/previewParts';
import {
    QuotationApprovalWorkflowCard, QuotationNextStepStrip, QuotationDecisionDialog, daysToExpiry,
} from './QuotationApprovalWorkflow';
import {
    getQuotationById, submitQuotation, approveQuotation, rejectQuotation, reopenQuotation, checkQuotationStock,
} from '../../../api/quotationApi';
import { getQuotationStatusBadge, resolveQuotationSourceType, normalizeQuotationStatus } from '../utils/quotationStatusBadge';
import { getAvailableQuotationActions } from '../utils/quotationActionRules';
import { buildQuotationTimeline } from '../utils/buildQuotationTimeline';
import { resolveCustomer, resolveDefaultShippingAddress } from '../../../utils/customerResolution';
import { formatDisplayDate } from '@billbull/shared/utils/dateUtils';
import CurrencyAmount from '@billbull/shared/components/CurrencyAmount';
import { usePermissions } from '@billbull/shared/context/PermissionContext';

const MODULE = 'sales.quotation';
const num = (v) => Number(v ?? 0);
const errorMessage = (err, fallback) => err?.response?.data?.message
    || (typeof err?.response?.data === 'string' ? err.response.data : null)
    || err?.message || fallback;

// Snapshot N captures the version that was live before revision N, i.e. Rev N-1.
function snapshotVersionLabel(revision) {
    const version = (Number(revision.revisionNumber) || 1) - 1;
    return version > 0 ? `Rev ${String(version).padStart(2, '0')}` : 'Original';
}

// A quotation may carry the customer as "Name - CODE"; strip the code for display.
function customerDisplayName(qtn) {
    const raw = qtn?.customer || qtn?.customerName || '';
    if (qtn?.customerCode && raw.endsWith(` - ${qtn.customerCode}`)) {
        return raw.slice(0, -(` - ${qtn.customerCode}`).length);
    }
    return raw;
}

const SUCCESS = {
    submit: (no) => `${no} submitted for approval.`,
    approve: (no) => `${no} approved.`,
    reject: (no) => `${no} rejected.`,
    reopen: (no) => `${no} reopened as a draft.`,
};

// Transaction Preview for a Quotation. Shows the approval workflow and runs its steps
// (submit → approve / reject → reopen) in place, then hands off to the page for
// convert-to-SO / proceed-to-invoice / revise / print / email, which need the editor.
export default function QuotationPreview({
    quotationId,
    customersList = [],
    quotationCurrency,
    onBack,
    onEdit,
    onPrint,
    onOpenEmailModal,
    onWhatsApp,
    onRevise,
    onConvertToOrder,
    onProceedToInvoice,
    onChanged,
    stockCheckRequired = false,
    isPrinting = false,
}) {
    const [quotation, setQuotation] = useState(null);
    const [loadState, setLoadState] = useState('loading');
    const [activeTab, setActiveTab] = useState('revisions');
    const [dialog, setDialog] = useState(null); // 'submit' | 'approve' | 'reject' | 'reopen'
    const [busy, setBusy] = useState(false);
    const [stock, setStock] = useState(null);
    const { canEdit: canEditModule, canApprove: canApproveModule } = usePermissions();
    const canEdit = canEditModule(MODULE);
    const canApprove = canApproveModule(MODULE);

    const fetchQuotation = useCallback(async ({ quiet = false } = {}) => {
        if (!quotationId) return;
        if (!quiet) setLoadState('loading');
        try {
            const data = await getQuotationById(quotationId);
            if (!data) { setLoadState('not-found'); return; }
            setQuotation(data);
            setLoadState('ready');
        } catch (err) {
            const status = err?.response?.status;
            if (status === 404) setLoadState('not-found');
            else if (status === 403) setLoadState('forbidden');
            else setLoadState('error');
        }
    }, [quotationId]);

    // eslint-disable-next-line react-hooks/set-state-in-effect
    useEffect(() => { fetchQuotation(); setActiveTab('revisions'); setDialog(null); }, [fetchQuotation]);

    const revisions = useMemo(() => quotation?.revisions || [], [quotation]);
    const timeline = useMemo(() => buildQuotationTimeline(quotation, revisions), [quotation, revisions]);

    const custName = customerDisplayName(quotation);
    const customer = useMemo(
        () => (quotation ? resolveCustomer({ customerCode: quotation.customerCode, customerName: custName }, customersList) : null),
        [quotation, custName, customersList]
    );

    const actions = useMemo(() => getAvailableQuotationActions(quotation?.status), [quotation?.status]);

    if (!quotationId) return null;

    const canEditQuotation = canEdit && actions.edit;
    const canPrint = actions.print;
    const canEmail = actions.email;
    const canSubmit = canEdit && actions.submit;
    const canDecide = canApprove && actions.approve;
    const canReopen = canEdit && actions.reopen;
    const canConvert = canEdit && actions.convert;
    const canRevise = canEdit && actions.revise && Boolean(onRevise);

    const statusKey = normalizeQuotationStatus(quotation?.status);
    const statusBadge = quotation ? getQuotationStatusBadge(quotation.status) : null;
    const sourceType = quotation ? resolveQuotationSourceType(quotation) : null;
    const currency = quotationCurrency;

    const items = (quotation?.items) || [];
    const itemCount = items.length;
    const totalQty = items.reduce((s, i) => s + num(i.quantity ?? i.qty), 0);
    const grandTotal = num(quotation?.totalAmount ?? quotation?.total);
    const discountTotal = num(quotation?.billDiscountAmount ?? quotation?.discountAmount);
    const taxTotal = num(quotation?.taxTotal ?? quotation?.totalTax ?? quotation?.taxAmount
        ?? items.reduce((s, i) => s + num(i.taxAmount ?? i.taxAmt), 0));

    const left = daysToExpiry(quotation);
    const isOpen = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED'].includes(statusKey);
    const isExpired = statusKey === 'EXPIRED' || (isOpen && left != null && left < 0);
    const expiringSoon = isOpen && left != null && left >= 0 && left <= 2;

    const notes = quotation?.notesToCustomer || quotation?.customerNotes || '';
    const internalNotes = quotation?.internalNotes || '';
    const shippingAddress = quotation?.shippingAddress || (customer ? resolveDefaultShippingAddress(customer) : '');

    // ---- workflow step execution (stays on this preview, then refreshes) ----
    const openDialog = async (mode) => {
        setDialog(mode);
        if (mode !== 'approve' || !quotation?.id) { setStock(null); return; }
        setStock({ loading: true });
        try {
            const lines = await checkQuotationStock(quotation.id);
            setStock({ lines: Array.isArray(lines) ? lines : [] });
        } catch {
            setStock({ error: true });
        }
    };

    const runStep = async (mode, remarks) => {
        if (!quotation?.id) return;
        setBusy(true);
        try {
            if (mode === 'submit') await submitQuotation(quotation.id);
            else if (mode === 'approve') await approveQuotation(quotation.id, remarks);
            else if (mode === 'reject') await rejectQuotation(quotation.id, remarks);
            else if (mode === 'reopen') await reopenQuotation(quotation.id);
            toast.success(SUCCESS[mode]?.(quotation.qtnNo) || 'Done.');
            setDialog(null);
            await fetchQuotation({ quiet: true });
            onChanged?.();
        } catch (err) {
            toast.error(errorMessage(err, 'Action failed.'));
            // Someone else may have moved it on — show the current state.
            if (err?.response?.status === 409) { setDialog(null); await fetchQuotation({ quiet: true }); onChanged?.(); }
        } finally {
            setBusy(false);
        }
    };

    // The one action that moves the quotation forward, shown as the primary button.
    const primary = (() => {
        if (!quotation) return null;
        if (canSubmit && !isExpired) return { key: 'submit', label: 'Submit for Approval', icon: Send, onClick: () => openDialog('submit'), cls: 'bg-[#F5C742] hover:bg-[#E5B732] text-slate-900' };
        if (canSubmit && isExpired && canEditQuotation) return { key: 'extend', label: 'Extend Validity', icon: CalendarClock, onClick: () => onEdit?.(quotation), cls: 'bg-[#F5C742] hover:bg-[#E5B732] text-slate-900' };
        if (canDecide) return { key: 'approve', label: 'Approve', icon: Check, onClick: () => openDialog('approve'), cls: 'bg-emerald-600 hover:bg-emerald-700 text-white' };
        if (canConvert && onConvertToOrder) return { key: 'convert', label: 'Convert to Sales Order', icon: ArrowRightLeft, onClick: () => onConvertToOrder(quotation), cls: 'border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700' };
        if (canReopen) return { key: 'reopen', label: 'Reopen as Draft', icon: RotateCcw, onClick: () => openDialog('reopen'), cls: 'border border-slate-300 bg-white hover:bg-slate-50 text-slate-700' };
        return null;
    })();

    const secondaryActions = (
        <>
            {canEditQuotation && <MenuItem onClick={() => onEdit?.(quotation)} icon={Edit}>Edit</MenuItem>}
            {canEmail && <MenuItem onClick={() => onOpenEmailModal?.(quotation)} icon={Mail}>Email</MenuItem>}
            {canEmail && onWhatsApp && <MenuItem onClick={() => onWhatsApp(quotation)} icon={MessageCircle}>WhatsApp</MenuItem>}
            {canDecide && <MenuItem onClick={() => openDialog('reject')} icon={X} danger>Reject</MenuItem>}
            {canConvert && onProceedToInvoice && <MenuItem onClick={() => onProceedToInvoice(quotation)} icon={FileText}>Proceed to Invoice</MenuItem>}
            {canConvert && onConvertToOrder && primary?.key !== 'convert' && <MenuItem onClick={() => onConvertToOrder(quotation)} icon={ArrowRightLeft}>Convert to Sales Order</MenuItem>}
            {canRevise && <MenuItem onClick={() => onRevise(quotation)} icon={GitBranch}>Revise</MenuItem>}
            {canReopen && primary?.key !== 'reopen' && <MenuItem onClick={() => openDialog('reopen')} icon={RotateCcw}>Reopen as Draft</MenuItem>}
        </>
    );
    const hasSecondary = canEditQuotation || canEmail || canDecide || (canConvert && (onProceedToInvoice || onConvertToOrder)) || canRevise || canReopen;

    // ── Section 1: Transaction header ──
    const headerContent = quotation && (
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm px-4 md:px-5 py-3.5">
            <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-3">
                <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                        <h1 className="text-lg font-bold text-slate-900 flex items-center gap-1.5 min-w-0">
                            <CopyField label="Quotation Number" value={quotation.qtnNo} className="text-slate-900" />
                        </h1>
                        {statusBadge && <span className={statusBadge.colorClasses}>{statusBadge.label}</span>}
                        {sourceType && <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${sourceType.color}`}>{sourceType.label}</span>}
                        {expiringSoon && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border bg-orange-50 text-orange-700 border-orange-200">
                                <AlertTriangle size={10} /> {left === 0 ? 'Expires today' : `Expires in ${left}d`}
                            </span>
                        )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                        <span className="flex items-center gap-1 font-medium text-slate-700 min-w-0 max-w-full">
                            <User size={12} className="text-slate-400 shrink-0" />
                            <span className="truncate" title={custName}>{custName || '—'}</span>
                        </span>
                        <span className="text-slate-300">•</span>
                        <span className="flex items-center gap-1 whitespace-nowrap"><Clock size={11} className="text-slate-400" /> {formatDisplayDate(quotation.date)}</span>
                        {quotation.validTill && <><span className="text-slate-300">•</span><span className={`flex items-center gap-1 whitespace-nowrap ${isExpired ? 'text-amber-600 font-medium' : ''}`}><CalendarClock size={11} className={isExpired ? 'text-amber-500' : 'text-slate-400'} /> Valid till {formatDisplayDate(quotation.validTill)}</span></>}
                        {quotation.branchName && <><span className="text-slate-300">•</span><span className="truncate max-w-55" title={quotation.branchName}>{quotation.branchName}</span></>}
                    </div>
                </div>

                {/* Action toolbar (md+; mobile uses the sticky bar) */}
                <div className="hidden md:flex flex-wrap items-center justify-end gap-2 shrink-0 max-w-full">
                    {primary && (
                        <button onClick={primary.onClick} disabled={busy} className={`h-8 px-3 rounded-md flex items-center gap-1.5 text-xs font-bold disabled:opacity-50 ${primary.cls}`}>
                            <primary.icon size={13} /> {primary.label}
                        </button>
                    )}
                    {canDecide && (
                        <button onClick={() => openDialog('reject')} disabled={busy} className="h-8 px-3 rounded-md border border-red-200 bg-white hover:bg-red-50 text-red-600 flex items-center gap-1.5 text-xs font-bold disabled:opacity-50">
                            <X size={13} /> Reject
                        </button>
                    )}
                    {canPrint && (
                        <button onClick={() => onPrint?.(quotation)} disabled={isPrinting}
                            className={`h-8 px-3 rounded-md flex items-center gap-1.5 text-xs disabled:opacity-50 ${primary
                                ? 'border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-medium'
                                : 'bg-[#F5C742] hover:bg-[#E5B732] text-slate-900 font-bold'}`}>
                            <Printer size={13} /> Print
                        </button>
                    )}
                    <div className="hidden xl:flex items-center gap-2">
                        {canEmail && (
                            <button onClick={() => onOpenEmailModal?.(quotation)} title="Email quotation" className="h-8 px-3 border border-slate-300 rounded-md bg-white hover:bg-slate-50 text-slate-700 flex items-center gap-1.5 text-xs font-medium">
                                <Mail size={13} /> Email
                            </button>
                        )}
                        {canEditQuotation && (
                            <button onClick={() => onEdit?.(quotation)} title="Edit quotation" className="h-8 px-3 border border-slate-300 rounded-md bg-white hover:bg-slate-50 text-slate-700 flex items-center gap-1.5 text-xs font-medium">
                                <Edit size={13} /> Edit
                            </button>
                        )}
                    </div>
                    {hasSecondary && <OverflowMenu>{secondaryActions}</OverflowMenu>}
                    <button onClick={onBack} aria-label="Close preview" className="group h-8 w-8 rounded-md border border-slate-200 bg-white hover:bg-red-50 hover:border-red-200 text-slate-500 hover:text-red-500 flex items-center justify-center transition-colors">
                        <X size={15} />
                    </button>
                </div>
            </div>
            <QuotationNextStepStrip quotation={quotation} />
        </div>
    );

    // ── Section 2: Executive summary strip ──
    const summaryTiles = [
        { label: 'Grand Total', node: <CurrencyAmount value={grandTotal} currency={currency} className="text-sm font-bold text-slate-800 tabular-nums" /> },
        { label: 'Items', node: <span className="text-sm font-bold text-slate-800 tabular-nums">{itemCount}</span> },
        { label: 'Total Qty', node: <span className="text-sm font-bold text-slate-800 tabular-nums">{totalQty}</span> },
        { label: 'Discount', node: <CurrencyAmount value={discountTotal} currency={currency} className="text-sm font-bold text-red-500 tabular-nums" /> },
        { label: 'Tax', node: <CurrencyAmount value={taxTotal} currency={currency} className="text-sm font-bold text-slate-800 tabular-nums" /> },
        { label: 'Revisions', node: <span className="text-sm font-bold text-slate-800 tabular-nums">{revisions.length}</span> },
        {
            label: 'Valid Till',
            node: (
                <span className={`text-sm font-bold tabular-nums ${isExpired ? 'text-amber-600' : expiringSoon ? 'text-orange-600' : 'text-slate-800'}`}>
                    {quotation?.validTill ? formatDisplayDate(quotation.validTill) : '—'}
                </span>
            ),
            icon: isExpired || expiringSoon ? AlertTriangle : undefined,
            iconCls: isExpired ? 'text-amber-500' : 'text-orange-500',
            tint: isExpired ? 'bg-amber-50/50 border-amber-100' : expiringSoon ? 'bg-orange-50/50 border-orange-100' : undefined,
        },
    ];

    const summaryContent = quotation && <SummaryStrip tiles={summaryTiles} />;

    // ── Section 3a: Primary workspace column ──
    const itemsTable = quotation && <QuotationItemsTable quotation={quotation} currency={currency} />;

    const tabs = quotation ? [
        { key: 'revisions', label: 'Revisions', icon: GitBranch, count: revisions.length },
        { key: 'timeline', label: 'Timeline', icon: Clock, count: timeline.length },
        (notes || internalNotes) && { key: 'notes', label: 'Notes', icon: MessageSquare },
    ].filter(Boolean) : [];

    const effectiveTab = tabs.some((t) => t.key === activeTab) ? activeTab : (tabs[0]?.key);

    const tabbedContent = quotation && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
            <div className="border-b border-slate-100 flex items-center gap-1 px-2" role="tablist">
                {tabs.map((t) => {
                    const active = t.key === effectiveTab;
                    return (
                        <button key={t.key} role="tab" aria-selected={active} onClick={() => setActiveTab(t.key)}
                            className={`relative px-3 py-2.5 text-xs font-semibold flex items-center gap-1.5 transition-colors ${active ? 'text-[#8A6200]' : 'text-slate-500 hover:text-slate-700'}`}>
                            <t.icon size={13} className={active ? 'text-[#D99A00]' : 'text-slate-400'} />
                            {t.label}
                            {t.count != null && t.count > 0 && (
                                <span className={`ml-0.5 px-1.5 rounded-full text-[9px] font-bold ${active ? 'bg-[#F5C742] text-slate-900' : 'bg-slate-100 text-slate-500'}`}>{t.count}</span>
                            )}
                            {active && <span className="absolute left-0 right-0 -bottom-px h-0.5 bg-[#F5C742]" />}
                        </button>
                    );
                })}
            </div>

            <div role="tabpanel">
                {effectiveTab === 'revisions' && (
                    revisions.length === 0 ? (
                        <div className="flex flex-col items-center justify-center py-8 text-slate-400">
                            <GitBranch size={20} className="mb-1.5 text-slate-300" />
                            <span className="text-sm">No revisions yet.</span>
                        </div>
                    ) : (
                        <>
                            {/* md+: table */}
                            <div className="hidden md:block overflow-x-auto" aria-label="Revision history">
                                <table className="w-full text-xs">
                                    <thead className="bg-slate-50 text-slate-500 uppercase tracking-wide text-[10px]">
                                        <tr>
                                            <th className="px-4 py-2 text-left">Revision</th>
                                            <th className="px-4 py-2 text-left">Quotation No.</th>
                                            <th className="px-4 py-2 text-left">Date</th>
                                            <th className="px-4 py-2 text-left">Note</th>
                                            <th className="px-4 py-2 text-left">Status</th>
                                            <th className="px-4 py-2 text-right">Total</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                        {revisions.map((r) => (
                                            <tr key={r.id ?? r.revisionNumber} className="hover:bg-slate-50/70 transition-colors">
                                                <td className="px-4 py-2.5 font-medium text-blue-600 whitespace-nowrap">{snapshotVersionLabel(r)}</td>
                                                <td className="px-4 py-2.5 text-slate-600 whitespace-nowrap">{r.qtnNoDisplay || '—'}</td>
                                                <td className="px-4 py-2.5 text-slate-500 whitespace-nowrap">{formatDisplayDate(r.revisionDate)}</td>
                                                <td className="px-4 py-2.5 text-slate-600 max-w-64 truncate" title={r.followUpNote || ''}>{r.followUpNote || '—'}</td>
                                                <td className="px-4 py-2.5">
                                                    {r.statusAtTime && <span className={getQuotationStatusBadge(r.statusAtTime).colorClasses}>{getQuotationStatusBadge(r.statusAtTime).label}</span>}
                                                </td>
                                                <td className="px-4 py-2.5 text-right font-medium text-slate-800 tabular-nums whitespace-nowrap">
                                                    <CurrencyAmount value={r.totalAmountSnapshot} currency={currency} />
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>

                            {/* mobile: card list */}
                            <div className="md:hidden p-3 space-y-2" aria-label="Revision history">
                                {revisions.map((r) => (
                                    <div key={r.id ?? r.revisionNumber} className="border border-slate-200 rounded-lg p-3 bg-white">
                                        <div className="flex items-start justify-between gap-2">
                                            <div className="min-w-0">
                                                <div className="font-medium text-blue-600 text-sm">{snapshotVersionLabel(r)}</div>
                                                <div className="text-[11px] text-slate-400">{formatDisplayDate(r.revisionDate)}{r.qtnNoDisplay ? ` · ${r.qtnNoDisplay}` : ''}</div>
                                            </div>
                                            <CurrencyAmount value={r.totalAmountSnapshot} currency={currency} className="font-bold text-slate-800 text-sm tabular-nums" />
                                        </div>
                                        {r.followUpNote && <div className="mt-1.5 text-[11px] text-slate-600">{r.followUpNote}</div>}
                                    </div>
                                ))}
                            </div>
                        </>
                    )
                )}
                {effectiveTab === 'timeline' && (
                    <div className="p-4 md:p-5">
                        {timeline.length === 0 ? (
                            <div className="flex flex-col items-center justify-center py-6 text-slate-400">
                                <Clock size={20} className="mb-1.5 text-slate-300" />
                                <span className="text-sm">No timeline events yet.</span>
                            </div>
                        ) : (
                            <ol className="space-y-2.5">
                                {timeline.map((ev) => (
                                    <li key={ev.key} className="flex items-start gap-3 text-xs">
                                        <span className={`mt-1 w-2 h-2 rounded-full shrink-0 ${ev.tone === 'red' ? 'bg-red-500' : 'bg-[#F5C742]'}`} />
                                        <div className="min-w-0">
                                            <div className="font-medium text-slate-700 wrap-break-word">{ev.label}{ev.amount != null ? <> — <CurrencyAmount value={ev.amount} currency={currency} className="inline tabular-nums" /></> : null}</div>
                                            <div className="text-slate-400">{formatDisplayDate(ev.date)}{ev.by ? ` · ${ev.by}` : ''}</div>
                                            {ev.remarks && <div className="mt-0.5 text-[11px] italic text-slate-500 wrap-break-word">“{ev.remarks}”</div>}
                                        </div>
                                    </li>
                                ))}
                            </ol>
                        )}
                    </div>
                )}
                {effectiveTab === 'notes' && (
                    <div className="p-4 md:p-5 space-y-4 text-xs">
                        {notes && (
                            <div>
                                <div className="text-[10px] uppercase tracking-wide text-slate-400 font-bold mb-1">Notes to customer</div>
                                <div className="text-slate-700 whitespace-pre-wrap">{notes}</div>
                            </div>
                        )}
                        {internalNotes && (
                            <div>
                                <div className="text-[10px] uppercase tracking-wide text-slate-400 font-bold mb-1">Internal notes</div>
                                <div className="text-slate-700 whitespace-pre-wrap bg-[#FFF8E7] border border-[#FDE6A9] rounded-md px-3 py-2">{internalNotes}</div>
                            </div>
                        )}
                    </div>
                )}
            </div>
        </section>
    );

    const primaryContent = quotation && (<>{itemsTable}{tabbedContent}</>);

    // ── Section 3b: Right rail ──
    const rightRail = quotation && (
        <>
            <QuotationApprovalWorkflowCard
                quotation={quotation}
                canDecide={canDecide}
                canSubmit={canSubmit && !isExpired}
                canReopen={canReopen}
                canConvert={canConvert}
                busy={busy}
                onSubmit={() => openDialog('submit')}
                onApprove={() => openDialog('approve')}
                onReject={() => openDialog('reject')}
                onReopen={() => openDialog('reopen')}
                onConvertToOrder={onConvertToOrder ? () => onConvertToOrder(quotation) : null}
                onProceedToInvoice={onProceedToInvoice ? () => onProceedToInvoice(quotation) : null}
            />

            <RailCard title="Customer Information" icon={User} collapsible defaultOpen>
                <div className="divide-y divide-slate-50">
                    <InfoRow label="Name" value={custName} />
                    <InfoRow label="Code" value={quotation.customerCode} copyable copyLabel="Customer Code" />
                    <InfoRow label="Phone" value={customer?.phone || customer?.mobile || quotation.customerMobile} />
                    <InfoRow label="Email" value={customer?.email || quotation.customerEmail} />
                    <InfoRow label="VAT / TRN" value={customer?.trn} copyable copyLabel="TRN" />
                    <InfoRow label="Shipping" value={shippingAddress} />
                </div>
            </RailCard>

            <RailCard title="Quotation Terms" icon={Building2} collapsible defaultOpen={false}>
                <div className="divide-y divide-slate-50">
                    <InfoRow label="Branch" value={quotation.branchName} />
                    <InfoRow label="Valid Till" value={quotation.validTill ? formatDisplayDate(quotation.validTill) : ''} />
                    <InfoRow label="Payment Terms" value={quotation.paymentTerms} />
                    <InfoRow label="Delivery Type" value={quotation.deliveryType} />
                    <InfoRow label="Expected Dispatch" value={quotation.expectedDispatch ? formatDisplayDate(quotation.expectedDispatch) : ''} />
                    <InfoRow label="Price Level" value={quotation.priceLevelName} />
                    <InfoRow label="Currency" value={quotation.currency} />
                    <InfoRow label="Submitted By" value={quotation.submittedBy} />
                    <InfoRow label="Approved By" value={quotation.approvedBy} />
                </div>
            </RailCard>

            {quotation.sourceInquiryNumber && (
                <RailCard title="Related Documents" icon={Link2} collapsible defaultOpen>
                    <div className="flex flex-wrap gap-1.5">
                        <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 bg-slate-50 text-[10px] text-slate-600 max-w-full" title={`Inquiry: ${quotation.sourceInquiryNumber}`}>
                            <span className="text-slate-400 shrink-0">Inquiry:</span>
                            <span className="font-medium text-slate-700 truncate">{quotation.sourceInquiryNumber}</span>
                            <ExternalLink size={10} className="shrink-0 text-slate-300" />
                        </span>
                    </div>
                </RailCard>
            )}
        </>
    );

    // Mobile-only action bar.
    const mobileActionBar = quotation && (
        <div className="flex items-center gap-2">
            {primary ? (
                <button onClick={primary.onClick} disabled={busy} className={`flex-1 h-10 rounded-md flex items-center justify-center gap-1.5 text-xs font-bold disabled:opacity-50 ${primary.cls}`}>
                    <primary.icon size={14} /> {primary.label}
                </button>
            ) : canPrint && (
                <button onClick={() => onPrint?.(quotation)} disabled={isPrinting} className="flex-1 h-10 rounded-md bg-[#F5C742] hover:bg-[#E5B732] text-slate-900 flex items-center justify-center gap-1.5 text-xs font-bold disabled:opacity-50">
                    <Printer size={14} /> Print
                </button>
            )}
            {primary && canPrint && (
                <button onClick={() => onPrint?.(quotation)} disabled={isPrinting} aria-label="Print" className="h-10 w-10 border border-slate-300 rounded-md bg-white text-slate-700 flex items-center justify-center disabled:opacity-50">
                    <Printer size={15} />
                </button>
            )}
            {hasSecondary && <OverflowMenu>{secondaryActions}</OverflowMenu>}
        </div>
    );

    return (
        <>
            <RecordPreviewShell
                loadState={loadState}
                onBack={onBack}
                onRetry={fetchQuotation}
                headerContent={headerContent}
                summaryContent={summaryContent}
                primaryContent={primaryContent}
                rightRail={rightRail}
                mobileActionBar={mobileActionBar}
            />
            <QuotationDecisionDialog
                key={dialog || 'none'}
                mode={dialog}
                quotation={quotation}
                busy={busy}
                stock={stock}
                stockCheckRequired={stockCheckRequired}
                onCancel={() => setDialog(null)}
                onConfirm={(remarks) => runStep(dialog, remarks)}
            />
        </>
    );
}
