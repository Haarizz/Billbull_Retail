import React, { useEffect, useMemo, useState, useCallback } from 'react';
import {
    X, Edit, Printer, DollarSign, Clock, Building2, Truck, Receipt,
    Link2, CheckCircle2, AlertCircle, Package, Send, Check, PackageCheck,
    FileText, RotateCcw, Loader2, Mail, CheckCheck,
} from 'lucide-react';
import toast from 'react-hot-toast';
import SendDocumentEmailModal from '@billbull/shared/components/SendDocumentEmailModal';
import {
    LpoApprovalWorkflowCard, LpoNextStepStrip, ApprovalRemarksDialog, getPendingStep,
} from './LpoApprovalWorkflow';
import RecordPreviewShell from '../../Sales/components/RecordPreviewShell';
import PaymentHistorySection from '../../Sales/components/PaymentHistorySection';
import PurchaseItemsTable from './PurchaseItemsTable';
import { OverflowMenu, MenuItem, CopyField, InfoRow, RailCard, SummaryStrip } from './previewParts';
import { getLpoByNumber } from '../../../api/lpoApi';
import { useLpoAdvances } from '../../../hooks/useLpoAdvances';
import { getLpoStatusBadge, resolveLpoSourceType } from '../utils/lpoStatusBadge';
import { getAvailableLpoActions } from '../utils/lpoActionRules';
import { buildLpoTimeline } from '../utils/buildLpoTimeline';
import { findVendorRecord } from '../../../utils/purchasePrintUtils';
import { formatDisplayDate } from '@billbull/shared/utils/dateUtils';
import CurrencyAmount from '@billbull/shared/components/CurrencyAmount';
import { usePermission } from '../../../hooks/usePermission';

const num = (v) => Number(v ?? 0);

// Read-only Transaction Preview for a Local Purchase Order — the vendor-side
// analog of the Sales Order preview. Reuses the document-agnostic
// RecordPreviewShell + PaymentHistorySection so purchase and sales previews stay
// visually identical. The preview fetches the full LPO by number; every action
// callback receives that entity (which carries lpoNumber + dbId) so the parent's
// self-fetching print/advance handlers work directly.
export default function LpoPreview({
    lpoNumber,
    vendorsList = [],
    lpoCurrency,
    onBack,
    onEdit,
    onPrint,
    onRecordAdvance,
    onPrintVoucher,
    // Workflow callbacks: each receives the fetched LPO entity and returns a
    // promise; the preview refetches itself after it resolves.
    onSubmitForApproval,
    onApprove,          // (lpo, remarks)
    onReject,           // (lpo, remarks)
    onRevert,
    onReceiveGoods,
    onCreateInvoice,
    // Send to vendor: buildEmailHtml(lpo) → the LPO print HTML (preview + PDF);
    // onSendEmail(lpo, { toEmail, subject, htmlBody, pdfHtml }) → { message, markedSent };
    // onMarkSent(lpo) marks an approved LPO sent without emailing.
    buildEmailHtml,
    onSendEmail,
    onMarkSent,
    lpoCompany,
    isPrinting = false,
}) {
    const [emailOpen, setEmailOpen] = useState(false);
    const [lpo, setLpo] = useState(null);
    const [loadState, setLoadState] = useState('loading');
    const [activeTab, setActiveTab] = useState('advances');
    const [busyAction, setBusyAction] = useState(null);
    const [dialogMode, setDialogMode] = useState(null); // 'approve' | 'reject' | null
    const { canEdit } = usePermission('PURCHASES');

    const fetchLpo = useCallback(async ({ silent = false } = {}) => {
        if (!lpoNumber) return;
        if (!silent) setLoadState('loading');
        try {
            const data = await getLpoByNumber(lpoNumber);
            if (!data) { setLoadState('not-found'); return; }
            setLpo(data);
            setLoadState('ready');
        } catch (err) {
            const status = err?.response?.status;
            if (status === 404) setLoadState('not-found');
            else if (status === 403) setLoadState('forbidden');
            else setLoadState('error');
        }
    }, [lpoNumber]);

    // eslint-disable-next-line react-hooks/set-state-in-effect
    useEffect(() => { fetchLpo(); setActiveTab('advances'); }, [fetchLpo]);

    const { advances, loading: advLoading, error: advError, refetch: refetchAdvances } = useLpoAdvances(lpo);
    const timeline = useMemo(() => buildLpoTimeline(lpo, advances), [lpo, advances]);

    const vendor = useMemo(
        () => (lpo ? findVendorRecord(vendorsList, lpo, lpo?.vendorName, lpo?.vendorCode) : null),
        [lpo, vendorsList]
    );

    const actions = useMemo(() => getAvailableLpoActions(lpo?.status), [lpo?.status]);
    const canEditLpo = canEdit && actions.edit;
    const canPrint = actions.print;
    const canRecordAdvance = canEdit && actions.recordPayment;
    const canPrintVoucher = actions.printVoucher;
    const canSubmit = canEdit && actions.submit && !!onSubmitForApproval;
    const canApprove = canEdit && actions.approve && !!onApprove;
    const canReject = canEdit && actions.reject && !!onReject;
    const canRevert = canEdit && actions.revert && !!onRevert;
    const canReceive = canEdit && actions.receiveGoods && !!onReceiveGoods;
    const canInvoice = canEdit && actions.createInvoice && !!onCreateInvoice;
    const canEmail = actions.email && !!onSendEmail && !!buildEmailHtml;
    const canMarkSent = canEdit && actions.markSent && !!onMarkSent;
    // APPROVED: releasing the order to the vendor is the next move, not receiving.
    const sendIsNext = canEmail && canMarkSent;
    const busy = busyAction != null;

    // Runs a workflow transition, then reloads the preview in place (no
    // skeleton flash) so the badge, stepper and next-step strip update.
    const runAction = async (key, fn, successMsg, { refetch = true } = {}) => {
        if (!lpo || busy) return false;
        setBusyAction(key);
        try {
            await fn();
            if (successMsg) toast.success(successMsg);
            if (refetch) await fetchLpo({ silent: true });
            return true;
        } catch (err) {
            toast.error(err?.response?.data?.message || err?.response?.data?.error || err?.message || 'Action failed');
            return false;
        } finally {
            setBusyAction(null);
        }
    };

    const handleSubmit = () => runAction('submit', () => onSubmitForApproval(lpo), `${lpo.lpoNumber} submitted for approval`);
    const handleRevert = () => {
        const msg = String(lpo?.status).toUpperCase() === 'PENDING_APPROVAL'
            ? `Recall ${lpo.lpoNumber} to draft? Approvals recorded so far are cleared.`
            : `Revert ${lpo.lpoNumber} to draft so it can be revised and resubmitted?`;
        if (!window.confirm(msg)) return;
        runAction('revert', () => onRevert(lpo), `${lpo.lpoNumber} reverted to draft`);
    };
    const handleDialogConfirm = async (remarks) => {
        const isReject = dialogMode === 'reject';
        const pending = getPendingStep(lpo);
        const isFinal = !pending || pending.index + 1 >= pending.total;
        const ok = await runAction(
            dialogMode,
            () => (isReject ? onReject(lpo, remarks) : onApprove(lpo, remarks)),
            isReject ? `${lpo.lpoNumber} rejected`
                : (isFinal ? `${lpo.lpoNumber} approved` : `Step approved — sent to ${getPendingStep({ approvalHistory: (lpo.approvalHistory || []).slice(pending.index + 1) })?.step?.displayName || 'next approver'}`),
        );
        if (ok) setDialogMode(null);
    };
    const handleMarkSent = () => {
        if (!window.confirm(`Mark ${lpo.lpoNumber} as sent to ${lpo.vendorName || 'the vendor'} without emailing it from BillBull?`)) return;
        runAction('markSent', () => onMarkSent(lpo), `${lpo.lpoNumber} marked as sent to vendor`);
    };
    const openEmail = () => { if (lpo && !busy) setEmailOpen(true); };
    // Called by SendDocumentEmailModal (prebuilt mode): throwing keeps it open with the error.
    const handleEmailSend = async ({ toEmail, subject, messageHtml, pdfHtml }) => {
        const res = await onSendEmail(lpo, { toEmail, subject, htmlBody: messageHtml, pdfHtml });
        toast.success(res?.markedSent
            ? `Emailed to ${toEmail} — ${lpo.lpoNumber} is now Sent to Vendor`
            : (res?.message || `Email sent to ${toEmail}`));
        fetchLpo({ silent: true });
    };
    const handleReceive = () => runAction('receive', () => onReceiveGoods(lpo), null, { refetch: false });
    const handleInvoice = () => runAction('invoice', () => onCreateInvoice(lpo), null, { refetch: false });

    if (!lpoNumber) return null;

    const statusBadge = lpo ? getLpoStatusBadge(lpo.status) : null;
    const sourceType = lpo ? resolveLpoSourceType(lpo) : null;
    const currency = lpoCurrency;

    const items = (lpo?.items) || [];
    const itemCount = items.length;
    const totalQty = items.reduce((s, i) => s + num(i.quantity ?? i.qty ?? i.orderedQty), 0);
    const totalValue = num(lpo?.totalValue ?? lpo?.grandTotal ?? lpo?.total);
    const advanceTotal = num(lpo?.advancePaid);
    const balanceDue = lpo ? num(lpo.balanceDue ?? Math.max(0, totalValue - advanceTotal)) : 0;
    const isSettled = balanceDue <= 0 && advanceTotal > 0;
    const received = num(lpo?.receivedPercentage ?? lpo?.received);
    const discountTotal = num(lpo?.billDiscountAmount ?? lpo?.discountAmount);
    const taxTotal = num(lpo?.taxTotal ?? lpo?.totalTax ?? lpo?.taxAmount
        ?? items.reduce((s, i) => s + num(i.taxAmount ?? i.taxAmt), 0));
    const subTotal = num(lpo?.subTotal ?? lpo?.grossTotal ?? (totalValue - taxTotal + discountTotal));

    const relatedDocs = lpo ? [
        lpo.grnNumber && { label: 'GRN', ref: lpo.grnNumber },
        lpo.purchaseInvoiceNumber && { label: 'Purchase Invoice', ref: lpo.purchaseInvoiceNumber },
        lpo.goodsRequestNumber && { label: 'Goods Request', ref: lpo.goodsRequestNumber },
    ].filter(Boolean) : [];

    const notes = lpo?.notes || lpo?.remarks || '';

    const secondaryActions = (
        <>
            {canEditLpo && <MenuItem onClick={() => onEdit?.(lpo)} icon={Edit}>Edit</MenuItem>}
            {canEmail && !sendIsNext && <MenuItem onClick={openEmail} icon={Mail}>Email to Vendor</MenuItem>}
            {canMarkSent && <MenuItem onClick={handleMarkSent} icon={CheckCheck}>Mark as Sent</MenuItem>}
            {canReceive && sendIsNext && <MenuItem onClick={handleReceive} icon={PackageCheck}>Receive Goods</MenuItem>}
            {canInvoice && <MenuItem onClick={handleInvoice} icon={FileText}>Create Invoice</MenuItem>}
            {canRecordAdvance && <MenuItem onClick={() => onRecordAdvance?.(lpo)} icon={DollarSign} positive>Record Advance</MenuItem>}
            {canRevert && <MenuItem onClick={handleRevert} icon={RotateCcw}>{String(lpo?.status).toUpperCase() === 'PENDING_APPROVAL' ? 'Recall to Draft' : 'Revert to Draft'}</MenuItem>}
        </>
    );
    const hasSecondary = canEditLpo || canRecordAdvance || canInvoice || canRevert || canEmail || canMarkSent;

    const spin = (key, Icon, size = 13) => (busyAction === key ? <Loader2 size={size} className="animate-spin" /> : <Icon size={size} />);

    // The lifecycle's next move gets the brand-primary button; Print steps back
    // to an outline button whenever a workflow action is available.
    const workflowButtons = (
        <>
            {canSubmit && (
                <button onClick={handleSubmit} disabled={busy} className="h-8 px-3 rounded-md bg-[#F5C742] hover:bg-[#E5B732] text-slate-900 flex items-center gap-1.5 text-xs font-bold disabled:opacity-50">
                    {spin('submit', Send)} Submit for Approval
                </button>
            )}
            {canApprove && (
                <button onClick={() => setDialogMode('approve')} disabled={busy} className="h-8 px-3 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white flex items-center gap-1.5 text-xs font-bold disabled:opacity-50">
                    {spin('approve', Check)} Approve
                </button>
            )}
            {canReject && (
                <button onClick={() => setDialogMode('reject')} disabled={busy} className="h-8 px-3 rounded-md border border-red-200 bg-white hover:bg-red-50 text-red-600 flex items-center gap-1.5 text-xs font-bold disabled:opacity-50">
                    {spin('reject', X)} Reject
                </button>
            )}
            {sendIsNext && (
                <button onClick={openEmail} disabled={busy} title="Email the LPO PDF to the vendor and mark it sent" className="h-8 px-3 rounded-md bg-[#F5C742] hover:bg-[#E5B732] text-slate-900 flex items-center gap-1.5 text-xs font-bold disabled:opacity-50">
                    <Mail size={13} /> Send to Vendor
                </button>
            )}
            {canReceive && !sendIsNext && (
                <button onClick={handleReceive} disabled={busy} className="h-8 px-3 rounded-md bg-[#F5C742] hover:bg-[#E5B732] text-slate-900 flex items-center gap-1.5 text-xs font-bold disabled:opacity-50">
                    {spin('receive', PackageCheck)} Receive Goods
                </button>
            )}
            {canRevert && !canApprove && !canReject && (
                <button onClick={handleRevert} disabled={busy} className="h-8 px-3 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 flex items-center gap-1.5 text-xs font-bold disabled:opacity-50">
                    {spin('revert', RotateCcw)} Revert to Draft
                </button>
            )}
        </>
    );
    const hasPrimaryWorkflow = canSubmit || canApprove || canReceive || sendIsNext;

    // Inline call-to-action on the next-step strip, matching the header's primary.
    const nextStepAction = canSubmit ? (
        <button onClick={handleSubmit} disabled={busy} className="shrink-0 h-7 px-2.5 rounded-md bg-white/80 hover:bg-white border border-current/20 text-[11px] font-bold flex items-center gap-1 disabled:opacity-50">{spin('submit', Send, 12)} Submit</button>
    ) : canApprove ? (
        <button onClick={() => setDialogMode('approve')} disabled={busy} className="shrink-0 h-7 px-2.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1 disabled:opacity-50"><Check size={12} /> Review &amp; approve</button>
    ) : sendIsNext ? (
        <div className="shrink-0 flex items-center gap-1.5">
            <button onClick={openEmail} disabled={busy} className="h-7 px-2.5 rounded-md bg-white/80 hover:bg-white border border-current/20 text-[11px] font-bold flex items-center gap-1 disabled:opacity-50"><Mail size={12} /> Email to vendor</button>
            <button onClick={handleMarkSent} disabled={busy} className="h-7 px-2.5 rounded-md hover:bg-white/60 text-[11px] font-semibold flex items-center gap-1 disabled:opacity-50">{spin('markSent', CheckCheck, 12)} Mark sent</button>
        </div>
    ) : canReceive ? (
        <button onClick={handleReceive} disabled={busy} className="shrink-0 h-7 px-2.5 rounded-md bg-white/80 hover:bg-white border border-current/20 text-[11px] font-bold flex items-center gap-1 disabled:opacity-50">{spin('receive', PackageCheck, 12)} New GRN</button>
    ) : canRevert ? (
        <button onClick={handleRevert} disabled={busy} className="shrink-0 h-7 px-2.5 rounded-md bg-white/80 hover:bg-white border border-current/20 text-[11px] font-bold flex items-center gap-1 disabled:opacity-50">{spin('revert', RotateCcw, 12)} Revert to draft</button>
    ) : null;

    const headerContent = lpo && (
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm px-4 md:px-5 py-3.5">
            <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-3">
                <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                        <h1 className="text-lg font-bold text-slate-900 flex items-center gap-1.5 min-w-0">
                            <CopyField label="LPO Number" value={lpo.lpoNumber || lpo.id} className="text-slate-900" />
                        </h1>
                        {statusBadge && <span className={statusBadge.colorClasses}>{statusBadge.label}</span>}
                        {sourceType && <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${sourceType.color}`}>{sourceType.label}</span>}
                        {received > 0 && received < 100 && <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border bg-orange-50 text-orange-700 border-orange-200">{received}% received</span>}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                        <span className="flex items-center gap-1 font-medium text-slate-700 min-w-0 max-w-full">
                            <Building2 size={12} className="text-slate-400 shrink-0" />
                            <span className="truncate" title={lpo.vendorName}>{lpo.vendorName || '—'}</span>
                        </span>
                        <span className="text-slate-300">•</span>
                        <span className="flex items-center gap-1 whitespace-nowrap"><Clock size={11} className="text-slate-400" /> {formatDisplayDate(lpo.date)}</span>
                        {lpo.expectedDeliveryDate && <><span className="text-slate-300">•</span><span className="flex items-center gap-1 whitespace-nowrap"><Truck size={11} className="text-slate-400" /> ETA {formatDisplayDate(lpo.expectedDeliveryDate)}</span></>}
                        {lpo.branchName && <><span className="text-slate-300">•</span><span className="truncate max-w-55" title={lpo.branchName}>{lpo.branchName}</span></>}
                    </div>
                </div>

                <div className="hidden md:flex flex-wrap items-center justify-end gap-2 shrink-0 max-w-full">
                    {workflowButtons}
                    {canPrint && (
                        <button onClick={() => onPrint?.(lpo)} disabled={isPrinting}
                            className={hasPrimaryWorkflow
                                ? 'h-8 px-3 border border-slate-300 rounded-md bg-white hover:bg-slate-50 text-slate-700 flex items-center gap-1.5 text-xs font-medium disabled:opacity-50'
                                : 'h-8 px-3 rounded-md bg-[#F5C742] hover:bg-[#E5B732] text-slate-900 flex items-center gap-1.5 text-xs font-bold disabled:opacity-50'}>
                            <Printer size={13} /> Print
                        </button>
                    )}
                    <div className="hidden xl:flex items-center gap-2">
                        {canEditLpo && (
                            <button onClick={() => onEdit?.(lpo)} title="Edit LPO" className="h-8 px-3 border border-slate-300 rounded-md bg-white hover:bg-slate-50 text-slate-700 flex items-center gap-1.5 text-xs font-medium">
                                <Edit size={13} /> Edit
                            </button>
                        )}
                        {canMarkSent && (
                            <button onClick={handleMarkSent} disabled={busy} title="Mark as sent to the vendor without emailing" className="h-8 px-3 border border-slate-300 rounded-md bg-white hover:bg-slate-50 text-slate-700 flex items-center gap-1.5 text-xs font-medium disabled:opacity-50">
                                {spin('markSent', CheckCheck)} Mark Sent
                            </button>
                        )}
                        {canEmail && !sendIsNext && (
                            <button onClick={openEmail} disabled={busy} title="Email the LPO to the vendor" className="h-8 px-3 border border-slate-300 rounded-md bg-white hover:bg-slate-50 text-slate-700 flex items-center gap-1.5 text-xs font-medium disabled:opacity-50">
                                <Mail size={13} /> Email
                            </button>
                        )}
                        {canReceive && sendIsNext && (
                            <button onClick={handleReceive} disabled={busy} title="Receive goods (new GRN)" className="h-8 px-3 border border-slate-300 rounded-md bg-white hover:bg-slate-50 text-slate-700 flex items-center gap-1.5 text-xs font-medium disabled:opacity-50">
                                {spin('receive', PackageCheck)} Receive Goods
                            </button>
                        )}
                        {canInvoice && (
                            <button onClick={handleInvoice} disabled={busy} title="Create purchase invoice from this LPO" className="h-8 px-3 border border-blue-200 rounded-md bg-blue-50 hover:bg-blue-100 text-blue-700 flex items-center gap-1.5 text-xs font-bold disabled:opacity-50">
                                {spin('invoice', FileText)} Create Invoice
                            </button>
                        )}
                        {canRevert && (canApprove || canReject) && (
                            <button onClick={handleRevert} disabled={busy} title="Recall to draft" className="h-8 w-8 border border-slate-300 rounded-md bg-white hover:bg-slate-50 text-slate-600 flex items-center justify-center disabled:opacity-50">
                                {spin('revert', RotateCcw)}
                            </button>
                        )}
                        {canRecordAdvance && (
                            <button onClick={() => onRecordAdvance?.(lpo)} title="Record advance" className="h-8 px-3 border border-emerald-300 rounded-md bg-emerald-50 hover:bg-emerald-100 text-emerald-700 flex items-center gap-1.5 text-xs font-bold">
                                <DollarSign size={13} /> Record Advance
                            </button>
                        )}
                    </div>
                    {hasSecondary && (
                        <div className="xl:hidden"><OverflowMenu>{secondaryActions}</OverflowMenu></div>
                    )}
                    <button onClick={onBack} aria-label="Close preview" className="group h-8 w-8 rounded-md border border-slate-200 bg-white hover:bg-red-50 hover:border-red-200 text-slate-500 hover:text-red-500 flex items-center justify-center transition-colors">
                        <X size={15} />
                    </button>
                </div>
            </div>
            <LpoNextStepStrip lpo={lpo} action={nextStepAction} />
        </div>
    );

    const summaryTiles = [
        { label: 'Total Value', node: <CurrencyAmount value={totalValue} currency={currency} className="text-sm font-bold text-slate-800 tabular-nums" /> },
        { label: 'Advance Paid', node: <CurrencyAmount value={advanceTotal} currency={currency} className="text-sm font-bold text-emerald-600 tabular-nums" /> },
        {
            label: 'Balance',
            node: <CurrencyAmount value={balanceDue} currency={currency} className={`text-sm font-bold tabular-nums ${isSettled ? 'text-emerald-600' : 'text-red-500'}`} />,
            icon: isSettled ? CheckCircle2 : AlertCircle,
            iconCls: isSettled ? 'text-emerald-400' : 'text-red-400',
            tint: isSettled ? 'bg-emerald-50/50 border-emerald-100' : undefined,
        },
        { label: 'Items', node: <span className="text-sm font-bold text-slate-800 tabular-nums">{itemCount}</span> },
        { label: 'Total Qty', node: <span className="text-sm font-bold text-slate-800 tabular-nums">{totalQty}</span> },
        { label: 'Received', node: <span className="text-sm font-bold text-slate-800 tabular-nums">{received}%</span> },
        { label: 'Tax', node: <CurrencyAmount value={taxTotal} currency={currency} className="text-sm font-bold text-slate-800 tabular-nums" /> },
    ];

    const summaryContent = lpo && <SummaryStrip tiles={summaryTiles} />;

    const footerTotals = [
        { label: 'Subtotal', value: subTotal },
        { label: 'Discount', value: discountTotal, cls: 'text-red-500' },
        { label: 'Tax (VAT)', value: taxTotal },
        { label: 'Total Value', value: totalValue, strong: true },
        ...(advanceTotal > 0 ? [{ label: 'Advance Paid', value: advanceTotal, cls: 'text-emerald-600' }] : []),
        ...(advanceTotal > 0 ? [{ label: 'Balance', value: balanceDue, cls: 'font-semibold text-slate-700' }] : []),
    ];

    const itemsTable = lpo && <PurchaseItemsTable items={items} currency={currency} totals={footerTotals} emptyLabel="No items on this LPO." />;

    const tabs = lpo ? [
        { key: 'advances', label: 'Advance Payments', icon: Receipt, count: advances.length },
        { key: 'timeline', label: 'Timeline', icon: Clock, count: timeline.length },
    ] : [];
    const effectiveTab = tabs.some((t) => t.key === activeTab) ? activeTab : (tabs[0]?.key);

    const tabbedContent = lpo && (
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
                {effectiveTab === 'advances' && (
                    <PaymentHistorySection
                        payments={advances}
                        loading={advLoading}
                        error={advError}
                        onRetry={refetchAdvances}
                        currency={currency}
                        invoiceNumber={lpo.lpoNumber || lpo.id}
                        customerPhone={vendor?.mobile || vendor?.phone}
                        onPrintVoucher={(receipt) => onPrintVoucher?.(receipt, lpo)}
                    />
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
                                        <span className="mt-1 w-2 h-2 rounded-full bg-[#F5C742] shrink-0" />
                                        <div className="min-w-0">
                                            <div className="font-medium text-slate-700 wrap-break-word">{ev.label}{ev.amount != null ? <> — <CurrencyAmount value={ev.amount} currency={currency} className="inline tabular-nums" /></> : null}</div>
                                            <div className="text-slate-400">{ev._display || formatDisplayDate(ev.date)}{ev.by ? ` · ${ev.by}` : ''}</div>
                                        </div>
                                    </li>
                                ))}
                            </ol>
                        )}
                    </div>
                )}
            </div>
        </section>
    );

    const primaryContent = lpo && (<>{itemsTable}{tabbedContent}</>);

    const rightRail = lpo && (
        <>
            <LpoApprovalWorkflowCard
                lpo={lpo}
                canApprove={canApprove && canReject}
                busy={busy}
                onApprove={() => setDialogMode('approve')}
                onReject={() => setDialogMode('reject')}
            />

            <RailCard title="Vendor Information" icon={Building2} collapsible defaultOpen>
                <div className="divide-y divide-slate-50">
                    <InfoRow label="Name" value={lpo.vendorName} />
                    <InfoRow label="Code" value={lpo.vendorCode} copyable copyLabel="Vendor Code" />
                    <InfoRow label="Phone" value={vendor?.phone || vendor?.mobile} />
                    <InfoRow label="Email" value={vendor?.email} />
                    <InfoRow label="VAT / TRN" value={vendor?.trn || vendor?.vatNumber} copyable copyLabel="TRN" />
                    <InfoRow label="Address" value={vendor?.address} />
                </div>
            </RailCard>

            <RailCard title="Order & Delivery" icon={Truck} collapsible defaultOpen={false}>
                <div className="divide-y divide-slate-50">
                    <InfoRow label="Branch" value={lpo.branchName} />
                    <InfoRow label="Expected Delivery" value={lpo.expectedDeliveryDate ? formatDisplayDate(lpo.expectedDeliveryDate) : ''} />
                    <InfoRow label="Received" value={`${received}%`} />
                    <InfoRow label="Payment Terms" value={lpo.paymentTerms} />
                    <InfoRow label="Created From" value={lpo.createdFrom} />
                </div>
            </RailCard>

            {relatedDocs.length > 0 && (
                <RailCard title="Related Documents" icon={Link2} collapsible defaultOpen>
                    <div className="flex flex-wrap gap-1.5">
                        {relatedDocs.map((d) => (
                            <span key={d.label} className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 bg-slate-50 text-[10px] text-slate-600 max-w-full" title={`${d.label}: ${d.ref}`}>
                                <span className="text-slate-400 shrink-0">{d.label}:</span>
                                <span className="font-medium text-slate-700 truncate">{d.ref}</span>
                            </span>
                        ))}
                    </div>
                </RailCard>
            )}

            {notes && (
                <RailCard title="Notes" icon={Package} collapsible defaultOpen={false}>
                    <div className="text-xs text-slate-700 whitespace-pre-wrap">{notes}</div>
                </RailCard>
            )}
        </>
    );

    const mobileActionBar = lpo && (
        <div className="flex items-center gap-2">
            {canSubmit && (
                <button onClick={handleSubmit} disabled={busy} className="flex-1 h-10 rounded-md bg-[#F5C742] text-slate-900 flex items-center justify-center gap-1.5 text-xs font-bold disabled:opacity-50">
                    {spin('submit', Send, 14)} Submit
                </button>
            )}
            {canApprove && (
                <button onClick={() => setDialogMode('approve')} disabled={busy} className="flex-1 h-10 rounded-md bg-emerald-600 text-white flex items-center justify-center gap-1.5 text-xs font-bold disabled:opacity-50">
                    <Check size={14} /> Approve
                </button>
            )}
            {canReject && (
                <button onClick={() => setDialogMode('reject')} disabled={busy} className="flex-1 h-10 rounded-md border border-red-200 bg-white text-red-600 flex items-center justify-center gap-1.5 text-xs font-bold disabled:opacity-50">
                    <X size={14} /> Reject
                </button>
            )}
            {sendIsNext && (
                <button onClick={openEmail} disabled={busy} className="flex-1 h-10 rounded-md bg-[#F5C742] text-slate-900 flex items-center justify-center gap-1.5 text-xs font-bold disabled:opacity-50">
                    <Mail size={14} /> Send
                </button>
            )}
            {canReceive && !sendIsNext && (
                <button onClick={handleReceive} disabled={busy} className="flex-1 h-10 rounded-md bg-[#F5C742] text-slate-900 flex items-center justify-center gap-1.5 text-xs font-bold disabled:opacity-50">
                    {spin('receive', PackageCheck, 14)} Receive
                </button>
            )}
            {canPrint && !hasPrimaryWorkflow && (
                <button onClick={() => onPrint?.(lpo)} disabled={isPrinting} className="flex-1 h-10 rounded-md bg-[#F5C742] hover:bg-[#E5B732] text-slate-900 flex items-center justify-center gap-1.5 text-xs font-bold disabled:opacity-50">
                    <Printer size={14} /> Print
                </button>
            )}
            {canRecordAdvance && (
                <button onClick={() => onRecordAdvance?.(lpo)} className="flex-1 h-10 border border-emerald-300 rounded-md bg-emerald-50 text-emerald-700 flex items-center justify-center gap-1.5 text-xs font-bold">
                    <DollarSign size={14} /> Advance
                </button>
            )}
            {canEditLpo && (
                <button onClick={() => onEdit?.(lpo)} aria-label="Edit" className="h-10 w-10 border border-slate-300 rounded-md bg-white text-slate-700 flex items-center justify-center">
                    <Edit size={15} />
                </button>
            )}
        </div>
    );

    return (
        <>
            <RecordPreviewShell
                loadState={loadState}
                onBack={onBack}
                onRetry={fetchLpo}
                headerContent={headerContent}
                summaryContent={summaryContent}
                primaryContent={primaryContent}
                rightRail={rightRail}
                mobileActionBar={mobileActionBar}
            />
            {lpo && (
                <SendDocumentEmailModal
                    isOpen={emailOpen}
                    onClose={() => setEmailOpen(false)}
                    category="Local Purchase Order"
                    docLabel="Purchase Order"
                    docNumber={lpo.lpoNumber}
                    customerEmail={lpo.sentToVendorEmail || vendor?.email || vendor?.secondaryEmail || ''}
                    companyProfile={lpoCompany || {}}
                    defaultSubject={`Purchase Order ${lpo.lpoNumber}${(lpoCompany?.companyName || lpoCompany?.name) ? ` from ${lpoCompany.companyName || lpoCompany.name}` : ''}`}
                    title={`Email ${lpo.lpoNumber} to ${lpo.vendorName || 'vendor'}`}
                    buildDocumentHtml={() => buildEmailHtml(lpo)}
                    onSend={handleEmailSend}
                />
            )}
            <ApprovalRemarksDialog
                key={dialogMode || 'closed'}
                mode={dialogMode}
                lpo={lpo}
                busy={busy}
                onCancel={() => setDialogMode(null)}
                onConfirm={handleDialogConfirm}
            />
        </>
    );
}
