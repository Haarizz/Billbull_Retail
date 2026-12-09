import React, { useEffect, useMemo, useState, useCallback, useRef } from 'react';
import {
    X, Edit, Printer, Download, Mail, DollarSign, Copy, Clock, History,
    User, MessageSquare, Receipt,
    Building2, Link2, CheckCircle2, AlertCircle, MoreHorizontal, ChevronDown, Truck, Ban,
} from 'lucide-react';
import RecordPreviewShell from './RecordPreviewShell';
import PaymentHistorySection from './PaymentHistorySection';
import SalesOrderItemsTable from './SalesOrderItemsTable';
import { toast } from 'sonner';
import { getSalesOrderById, confirmSalesOrder, cancelSalesOrder } from '@billbull/shared/api/salesorderApi';
import SalesOrderWorkflowDialog from './SalesOrderWorkflowDialog';
import { usePermissions } from '@billbull/shared/context/PermissionContext';
import { useSalesOrderReceipts } from '../../../hooks/useSalesOrderReceipts';
import { getSalesOrderStatusBadge, resolveSalesOrderSourceType } from '../utils/salesOrderStatusBadge';
import { getAvailableSalesOrderActions } from '../utils/salesOrderActionRules';
import { buildSalesOrderTimeline } from '../utils/buildSalesOrderTimeline';
import { getSalesOrderLifecycle, SalesLifecycleCard, LifecycleStrip } from './SalesDocumentLifecycle';
import { resolveCustomer, resolveDefaultShippingAddress } from '../../../utils/customerResolution';
import { formatDisplayDate } from '@billbull/shared/utils/dateUtils';
import { copyToClipboard } from '../../../utils/clipboard';
import CurrencyAmount from '@billbull/shared/components/CurrencyAmount';
import { usePermission } from '../../../hooks/usePermission';

const isTypingTarget = (el) => Boolean(el && (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable));

// Small dropdown for secondary header actions (collapses into "More" below xl).
function OverflowMenu({ children, label = 'More' }) {
    const [open, setOpen] = useState(false);
    const ref = useRef(null);
    useEffect(() => {
        if (!open) return undefined;
        const onDoc = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
        document.addEventListener('mousedown', onDoc);
        return () => document.removeEventListener('mousedown', onDoc);
    }, [open]);
    return (
        <div className="relative" ref={ref}>
            <button
                type="button"
                onClick={() => setOpen((v) => !v)}
                aria-haspopup="menu"
                aria-expanded={open}
                className="h-8 px-3 border border-slate-300 rounded-md bg-white hover:bg-slate-50 text-slate-700 flex items-center gap-1.5 text-xs font-medium"
            >
                <MoreHorizontal size={14} /> {label}
            </button>
            {open && (
                <div role="menu" onClick={() => setOpen(false)} className="absolute right-0 mt-1 z-30 min-w-42 bg-white border border-slate-200 rounded-lg shadow-lg py-1 animate-in fade-in slide-in-from-top-1 duration-150">
                    {children}
                </div>
            )}
        </div>
    );
}

// danger = red (destructive), positive = emerald (money in). `danger` used to render emerald,
// so there was no red for a destructive item such as Cancel.
function MenuItem({ onClick, icon: Icon, children, disabled, danger, positive }) {
    const tone = danger ? 'text-red-600 hover:bg-red-50' : positive ? 'text-emerald-700 hover:bg-emerald-50' : 'text-slate-700 hover:bg-slate-50';
    const iconTone = danger ? 'text-red-500' : positive ? 'text-emerald-500' : 'text-slate-400';
    return (
        <button
            type="button"
            role="menuitem"
            onClick={onClick}
            disabled={disabled}
            className={`w-full px-3 py-2 flex items-center gap-2 text-xs font-medium text-left disabled:opacity-40 ${tone}`}
        >
            {Icon && <Icon size={13} className={iconTone} />} {children}
        </button>
    );
}

function CopyField({ label, value, className = '' }) {
    if (!value) return null;
    return (
        <button
            type="button"
            onClick={() => copyToClipboard(value, label)}
            className={`inline-flex items-center gap-1 hover:text-[#D99A00] transition-colors ${className}`}
            title={`Copy ${label}`}
        >
            <span className="truncate">{value}</span>
            <Copy size={11} className="shrink-0" />
        </button>
    );
}

function InfoRow({ label, value, copyable = false, copyLabel }) {
    const has = value != null && value !== '';
    const text = has ? String(value) : '';
    return (
        <div className="flex items-start justify-between gap-3 py-1 text-xs">
            <span className="text-slate-400 shrink-0">{label}</span>
            {has ? (
                copyable
                    ? <CopyField label={copyLabel || label} value={value} className="text-slate-700 font-medium min-w-0 justify-end" />
                    : <span className="text-slate-700 font-medium text-right min-w-0 wrap-break-word" title={text}>{value}</span>
            ) : (
                <span className="text-slate-300">—</span>
            )}
        </div>
    );
}

function RailCard({ title, icon: Icon, children, collapsible = false, defaultOpen = true }) {
    const [open, setOpen] = useState(defaultOpen);
    return (
        <section className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
            {collapsible ? (
                <button
                    type="button"
                    onClick={() => setOpen((v) => !v)}
                    aria-expanded={open}
                    className="w-full px-4 py-2.5 border-b border-slate-100 flex items-center justify-between text-left xl:cursor-default"
                >
                    <h2 className="text-xs font-bold text-slate-800 flex items-center gap-2">
                        <Icon size={14} className="text-[#D99A00]" /> {title}
                    </h2>
                    <ChevronDown size={15} className={`text-slate-400 transition-transform xl:hidden ${open ? 'rotate-180' : ''}`} />
                </button>
            ) : (
                <div className="px-4 py-2.5 border-b border-slate-100">
                    <h2 className="text-xs font-bold text-slate-800 flex items-center gap-2">
                        <Icon size={14} className="text-[#D99A00]" /> {title}
                    </h2>
                </div>
            )}
            <div className={`px-4 py-2.5 ${collapsible && !open ? 'hidden xl:block' : ''}`}>{children}</div>
        </section>
    );
}

// Read-only Transaction Preview for a Sales Order — the SO analog of the Sales
// Invoice's TransactionPreview. Reuses the document-agnostic RecordPreviewShell
// and the shared PaymentHistorySection so both surfaces stay visually identical.
export default function SalesOrderPreview({
    orderId,
    customersList = [],
    orderCurrency,
    onBack,
    onEdit,
    onPrint,
    onDownload,
    onOpenEmailModal,
    onRecordPayment,
    onPrintVoucher,
    onChanged,
    isPrinting = false,
}) {
    const [order, setOrder] = useState(null);
    const [loadState, setLoadState] = useState('loading');
    const [activeTab, setActiveTab] = useState('payments');
    const { canEdit } = usePermission('SALES');
    // Confirm / cancel are gated server-side on sales.order edit; mirror that.
    const { canEdit: canEditModule, canApprove } = usePermissions();
    const canRunSteps = canEditModule('sales.order');

    const [step, setStep] = useState(null);
    const [stepBusy, setStepBusy] = useState(false);
    const [stepError, setStepError] = useState('');

    const fetchOrder = useCallback(async ({ quiet = false } = {}) => {
        if (!orderId) return;
        if (!quiet) setLoadState('loading');
        try {
            const data = await getSalesOrderById(orderId);
            if (!data) { setLoadState('not-found'); return; }
            setOrder(data);
            setLoadState('ready');
        } catch (err) {
            const status = err?.response?.status;
            if (status === 404) setLoadState('not-found');
            else if (status === 403) setLoadState('forbidden');
            else setLoadState('error');
        }
    }, [orderId]);

    // Initial fetch-by-id on mount/orderId-change — setState inside drives the
    // loading/ready/error state machine. Reset the tab on order switch.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    useEffect(() => { fetchOrder(); setActiveTab('payments'); setStep(null); setStepError(''); }, [fetchOrder]);

    const openStep = (kind) => { setStepError(''); setStep(kind); };
    const closeStep = () => { if (!stepBusy) { setStep(null); setStepError(''); } };

    const runStep = async ({ remarks }) => {
        if (!order?.id || !step) return;
        setStepBusy(true);
        setStepError('');
        try {
            if (step === 'confirm') await confirmSalesOrder(order.id);
            else await cancelSalesOrder(order.id, remarks);
            setStep(null);
            toast.success(`${order.soNumber} ${step === 'confirm' ? 'confirmed — stock reserved' : 'cancelled'}.`);
            await fetchOrder({ quiet: true });
            onChanged?.();
        } catch (err) {
            // Stock short, batch picks incomplete, an advance held, a live delivery note, or someone
            // else moved the order first: say so in the dialog and show where the order is now.
            setStepError(err?.response?.data?.message || err?.response?.data?.error || err?.message || 'The step could not be completed.');
            if (err?.response?.status === 409) fetchOrder({ quiet: true });
        } finally {
            setStepBusy(false);
        }
    };

    const { receipts, loading: receiptsLoading, error: receiptsError, refetch: refetchReceipts } = useSalesOrderReceipts(order);

    const timeline = useMemo(() => buildSalesOrderTimeline(order, receipts), [order, receipts]);

    const customer = useMemo(
        () => (order ? resolveCustomer({ customerCode: order.customerCode, customerName: order.customerName }, customersList) : null),
        [order, customersList]
    );

    const actions = useMemo(() => getAvailableSalesOrderActions(order?.status), [order?.status]);
    const canEditOrder = canEdit && actions.edit;
    const canPrint = actions.print;
    const canEmail = actions.email;
    const canPdf = actions.pdf;
    const canRecordPayment = canEdit && actions.recordPayment;

    if (!orderId) return null;

    const num = (v) => Number(v ?? 0);
    const statusBadge = order ? getSalesOrderStatusBadge(order.status) : null;
    const sourceType = order ? resolveSalesOrderSourceType(order) : null;
    const orderTotal = num(order?.orderTotal ?? order?.grandTotal ?? order?.total);
    const advanceTotal = num(order?.advanceAmount);
    const balanceDue = order ? num(order.balanceAmount ?? Math.max(0, orderTotal - advanceTotal)) : 0;
    const isSettled = balanceDue <= 0;
    const currency = orderCurrency;

    const items = (order?.items) || [];
    const itemCount = items.length;
    const totalQty = items.reduce((s, i) => s + Number(i.quantity ?? i.qty ?? 0), 0);
    const discountTotal = num(order?.billDiscountAmount ?? order?.discountAmount);
    const taxTotal = num(order?.taxTotal ?? order?.totalTax ?? order?.taxAmount);

    const relatedDocs = order ? [
        order.linkedQuotation && { label: 'Quotation', ref: order.linkedQuotation },
        order.linkedProforma && { label: 'Proforma Invoice', ref: order.linkedProforma },
        order.linkedInvoice && { label: 'Sales Invoice', ref: order.linkedInvoice },
        order.linkedDeliveryNote && { label: 'Delivery Note', ref: order.linkedDeliveryNote },
    ].filter(Boolean) : [];

    const notes = order?.customerNotes || order?.notes || '';
    const shippingAddress = order?.shippingAddress || (customer ? resolveDefaultShippingAddress(customer) : '');

    const lifecycle = getSalesOrderLifecycle(order, { balanceDue });
    // A draft's next step (Confirm) is the header's primary button; otherwise Print is.
    const orderStatus = String(order?.status || '').toUpperCase();
    // Same gate as the editor's Confirm Order button (approve on sales).
    const canConfirm = canRunSteps && canApprove('sales') && orderStatus === 'DRAFT';
    // Shown while the order could be cancelled at all; an advance or a live delivery note is
    // explained inside the dialog (and refused by the server).
    const canCancel = canRunSteps && ['DRAFT', 'CONFIRMED', 'PARTIALLY_PAID', 'FULLY_PAID'].includes(orderStatus);

    const lifecycleActions = {
        recordPayment: canRecordPayment && { label: 'Record Advance', icon: DollarSign, onClick: () => onRecordPayment?.(order) },
        edit: canEditOrder && { label: 'Open order', icon: Edit, onClick: () => onEdit?.(order) },
        confirm: canConfirm && { label: 'Confirm order', icon: CheckCircle2, onClick: () => openStep('confirm') },
    };

    // ── Section 1: Transaction header ──
    const secondaryActions = (
        <>
            {canConfirm && canPrint && <MenuItem onClick={() => onPrint?.(order)} icon={Printer}>Print</MenuItem>}
            {canEmail && <MenuItem onClick={() => onOpenEmailModal?.(order)} icon={Mail}>Email</MenuItem>}
            {canEditOrder && <MenuItem onClick={() => onEdit?.(order)} icon={Edit}>Edit</MenuItem>}
            {canRecordPayment && <MenuItem onClick={() => onRecordPayment?.(order)} icon={DollarSign} positive>Record Advance</MenuItem>}
            {canCancel && <MenuItem onClick={() => openStep('cancel')} icon={Ban} danger>Cancel Order</MenuItem>}
        </>
    );

    const headerContent = order && (
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm px-4 md:px-5 py-3.5">
            <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-3">
                <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                        <h1 className="text-lg font-bold text-slate-900 flex items-center gap-1.5 min-w-0">
                            <CopyField label="SO Number" value={order.soNumber} className="text-slate-900" />
                        </h1>
                        {statusBadge && <span className={statusBadge.colorClasses}>{statusBadge.label}</span>}
                        {sourceType && <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${sourceType.color}`}>{sourceType.label}</span>}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                        <span className="flex items-center gap-1 font-medium text-slate-700 min-w-0 max-w-full">
                            <User size={12} className="text-slate-400 shrink-0" />
                            <span className="truncate" title={order.customerName}>{order.customerName}</span>
                        </span>
                        <span className="text-slate-300">•</span>
                        <span className="flex items-center gap-1 whitespace-nowrap"><Clock size={11} className="text-slate-400" /> {formatDisplayDate(order.orderDate)}</span>
                        {order.expectedDeliveryDate && <><span className="text-slate-300">•</span><span className="flex items-center gap-1 whitespace-nowrap"><Truck size={11} className="text-slate-400" /> {formatDisplayDate(order.expectedDeliveryDate)}</span></>}
                        {order.branch?.name && <><span className="text-slate-300">•</span><span className="truncate max-w-55" title={order.branch.name}>{order.branch.name}</span></>}
                        {order.paymentMethod && <><span className="text-slate-300">•</span><span className="border border-slate-200 px-1.5 py-0.5 rounded text-[10px] bg-slate-50 text-slate-600 whitespace-nowrap">{order.paymentMethod}</span></>}
                    </div>
                </div>

                {/* Action toolbar (md+; mobile uses the sticky bar) */}
                <div className="hidden md:flex flex-wrap items-center justify-end gap-2 shrink-0 max-w-full">
                    {canConfirm ? (
                        <button onClick={() => openStep('confirm')} className="h-8 px-3 rounded-md bg-[#F5C742] hover:bg-[#E5B732] text-slate-900 flex items-center gap-1.5 text-xs font-bold">
                            <CheckCircle2 size={13} /> Confirm Order
                        </button>
                    ) : canPrint && (
                        <button onClick={() => onPrint?.(order)} disabled={isPrinting} className="h-8 px-3 rounded-md bg-[#F5C742] hover:bg-[#E5B732] text-slate-900 flex items-center gap-1.5 text-xs font-bold disabled:opacity-50">
                            <Printer size={13} /> Print
                        </button>
                    )}
                    {canConfirm && canPrint && (
                        <button onClick={() => onPrint?.(order)} disabled={isPrinting} title="Print sales order" className="hidden xl:flex h-8 px-3 border border-slate-300 rounded-md bg-white hover:bg-slate-50 text-slate-700 items-center gap-1.5 text-xs font-medium disabled:opacity-50">
                            <Printer size={13} /> Print
                        </button>
                    )}
                    {canPdf && (
                        <button onClick={() => onDownload?.(order)} disabled={isPrinting} title="Download PDF" className="h-8 px-3 border border-slate-300 rounded-md bg-white hover:bg-slate-50 text-slate-700 flex items-center gap-1.5 text-xs font-medium disabled:opacity-50">
                            <Download size={13} /> PDF
                        </button>
                    )}

                    <div className="hidden xl:flex items-center gap-2">
                        {canEmail && (
                            <button onClick={() => onOpenEmailModal?.(order)} title="Email sales order" className="h-8 px-3 border border-slate-300 rounded-md bg-white hover:bg-slate-50 text-slate-700 flex items-center gap-1.5 text-xs font-medium">
                                <Mail size={13} /> Email
                            </button>
                        )}
                        {canEditOrder && (
                            <button onClick={() => onEdit?.(order)} title="Edit sales order" className="h-8 px-3 border border-slate-300 rounded-md bg-white hover:bg-slate-50 text-slate-700 flex items-center gap-1.5 text-xs font-medium">
                                <Edit size={13} /> Edit
                            </button>
                        )}
                        {canRecordPayment && (
                            <button onClick={() => onRecordPayment?.(order)} title="Record advance" className="h-8 px-3 border border-emerald-300 rounded-md bg-emerald-50 hover:bg-emerald-100 text-emerald-700 flex items-center gap-1.5 text-xs font-bold">
                                <DollarSign size={13} /> Record Advance
                            </button>
                        )}
                        {canCancel && (
                            <button onClick={() => openStep('cancel')} title="Cancel sales order" className="h-8 px-3 border border-red-200 rounded-md bg-white hover:bg-red-50 text-red-600 flex items-center gap-1.5 text-xs font-medium">
                                <Ban size={13} /> Cancel
                            </button>
                        )}
                    </div>

                    <div className="xl:hidden">
                        <OverflowMenu>{secondaryActions}</OverflowMenu>
                    </div>

                    <button onClick={onBack} aria-label="Close preview" className="group h-8 w-8 rounded-md border border-slate-200 bg-white hover:bg-red-50 hover:border-red-200 text-slate-500 hover:text-red-500 flex items-center justify-center transition-colors">
                        <X size={15} />
                    </button>
                </div>
            </div>
            <LifecycleStrip next={lifecycle.next} actions={lifecycleActions} />
        </div>
    );

    // ── Section 2: Executive summary strip ──
    const summaryTiles = [
        { label: 'Order Total', node: <CurrencyAmount value={orderTotal} currency={currency} className="text-sm font-bold text-slate-800 tabular-nums" /> },
        { label: 'Advance Paid', node: <CurrencyAmount value={advanceTotal} currency={currency} className="text-sm font-bold text-emerald-600 tabular-nums" /> },
        {
            label: 'Balance',
            node: <CurrencyAmount value={balanceDue} currency={currency} className={`text-sm font-bold tabular-nums ${isSettled ? 'text-emerald-600' : 'text-red-500'}`} />,
            icon: isSettled ? CheckCircle2 : AlertCircle,
            iconCls: isSettled ? 'text-emerald-400' : 'text-red-400',
            tint: isSettled ? 'bg-emerald-50/50 border-emerald-100' : 'bg-red-50/50 border-red-100',
        },
        { label: 'Items', node: <span className="text-sm font-bold text-slate-800 tabular-nums">{itemCount}</span> },
        { label: 'Total Qty', node: <span className="text-sm font-bold text-slate-800 tabular-nums">{totalQty}</span> },
        { label: 'Discount', node: <CurrencyAmount value={discountTotal} currency={currency} className="text-sm font-bold text-red-500 tabular-nums" /> },
        { label: 'Tax', node: <CurrencyAmount value={taxTotal} currency={currency} className="text-sm font-bold text-slate-800 tabular-nums" /> },
    ];

    const summaryContent = order && (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-7 gap-2">
            {summaryTiles.map((t) => (
                <div key={t.label} className={`border rounded-lg px-3 py-2 text-center bg-white flex flex-col justify-center ${t.tint || 'border-slate-200'} shadow-sm`}>
                    <div className="text-[10px] uppercase tracking-wide text-slate-400 font-bold mb-1 flex items-center justify-center gap-1 truncate">
                        {t.icon && <t.icon size={10} className={t.iconCls} />} {t.label}
                    </div>
                    <div className="truncate">{t.node}</div>
                </div>
            ))}
        </div>
    );

    // ── Section 3a: Primary workspace column ──
    const itemsTable = order && <SalesOrderItemsTable order={order} currency={currency} />;

    const tabs = order ? [
        { key: 'payments', label: 'Advance Payments', icon: Receipt, count: receipts.length },
        { key: 'timeline', label: 'Timeline', icon: Clock, count: timeline.length },
        notes && { key: 'notes', label: 'Notes', icon: MessageSquare },
    ].filter(Boolean) : [];

    const effectiveTab = tabs.some((t) => t.key === activeTab) ? activeTab : (tabs[0]?.key);

    const tabbedContent = order && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
            <div className="border-b border-slate-100 flex items-center gap-1 px-2" role="tablist">
                {tabs.map((t) => {
                    const active = t.key === effectiveTab;
                    return (
                        <button
                            key={t.key}
                            role="tab"
                            aria-selected={active}
                            onClick={() => setActiveTab(t.key)}
                            className={`relative px-3 py-2.5 text-xs font-semibold flex items-center gap-1.5 transition-colors ${active ? 'text-[#8A6200]' : 'text-slate-500 hover:text-slate-700'}`}
                        >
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
                {effectiveTab === 'payments' && (
                    <PaymentHistorySection
                        payments={receipts}
                        loading={receiptsLoading}
                        error={receiptsError}
                        onRetry={refetchReceipts}
                        currency={currency}
                        invoiceNumber={order.soNumber}
                        customerPhone={customer?.mobile || customer?.phone}
                        onPrintVoucher={(receipt) => onPrintVoucher?.(receipt, order)}
                        onDownloadPdf={() => onDownload?.(order)}
                        onEmailVoucher={() => onOpenEmailModal?.(order)}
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
                                            <div className="text-slate-400">{formatDisplayDate(ev.date)}{ev.by ? ` · ${ev.by}` : ''}</div>
                                        </div>
                                    </li>
                                ))}
                            </ol>
                        )}
                    </div>
                )}
                {effectiveTab === 'notes' && (
                    <div className="p-4 md:p-5 text-xs text-slate-700 whitespace-pre-wrap">{notes}</div>
                )}
            </div>
        </section>
    );

    const primaryContent = order && (
        <>
            {itemsTable}
            {tabbedContent}
        </>
    );

    // ── Section 3b: Right rail ──
    const rightRail = order && (
        <>
            <SalesLifecycleCard rows={lifecycle.rows} />

            <RailCard title="Customer Information" icon={User} collapsible defaultOpen>
                <div className="divide-y divide-slate-50">
                    <InfoRow label="Name" value={order.customerName} />
                    <InfoRow label="Code" value={order.customerCode} copyable copyLabel="Customer Code" />
                    <InfoRow label="Phone" value={customer?.phone || customer?.mobile} />
                    <InfoRow label="Email" value={customer?.email} />
                    <InfoRow label="VAT / TRN" value={customer?.trn} copyable copyLabel="TRN" />
                    <InfoRow label="Shipping" value={shippingAddress} />
                </div>
            </RailCard>

            <RailCard title="Order & Delivery" icon={Building2} collapsible defaultOpen={false}>
                <div className="divide-y divide-slate-50">
                    <InfoRow label="Branch" value={order.branch?.name} />
                    <InfoRow label="Delivery Type" value={order.deliveryType} />
                    <InfoRow label="Expected Delivery" value={order.expectedDeliveryDate ? formatDisplayDate(order.expectedDeliveryDate) : ''} />
                    <InfoRow label="Payment Method" value={order.paymentMethod} />
                    <InfoRow label="Reference" value={order.paymentReference} copyable copyLabel="Reference" />
                    {order.confirmedBy && <InfoRow label="Confirmed By" value={order.confirmedBy} />}
                    {order.cancelledBy && <InfoRow label="Cancelled By" value={order.cancelledBy} />}
                    {order.cancellationReason && <InfoRow label="Cancellation Reason" value={order.cancellationReason} />}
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
        </>
    );

    // Mobile-only action bar.
    const mobileActionBar = order && (
        <div className="flex items-center gap-2">
            {canConfirm && (
                <button onClick={() => openStep('confirm')} className="flex-1 h-10 rounded-md bg-[#F5C742] hover:bg-[#E5B732] text-slate-900 flex items-center justify-center gap-1.5 text-xs font-bold">
                    <CheckCircle2 size={14} /> Confirm
                </button>
            )}
            {canPrint && (canConfirm ? (
                <button onClick={() => onPrint?.(order)} disabled={isPrinting} aria-label="Print" className="h-10 w-10 border border-slate-300 rounded-md bg-white text-slate-700 flex items-center justify-center disabled:opacity-50">
                    <Printer size={15} />
                </button>
            ) : (
                <button onClick={() => onPrint?.(order)} disabled={isPrinting} className="flex-1 h-10 rounded-md bg-[#F5C742] hover:bg-[#E5B732] text-slate-900 flex items-center justify-center gap-1.5 text-xs font-bold disabled:opacity-50">
                    <Printer size={14} /> Print
                </button>
            ))}
            {canRecordPayment && (
                <button onClick={() => onRecordPayment?.(order)} className="flex-1 h-10 border border-emerald-300 rounded-md bg-emerald-50 text-emerald-700 flex items-center justify-center gap-1.5 text-xs font-bold">
                    <DollarSign size={14} /> Advance
                </button>
            )}
            {canPdf && (
                <button onClick={() => onDownload?.(order)} disabled={isPrinting} aria-label="Download PDF" className="h-10 w-10 border border-slate-300 rounded-md bg-white text-slate-700 flex items-center justify-center disabled:opacity-50">
                    <Download size={15} />
                </button>
            )}
            {canEmail && (
                <button onClick={() => onOpenEmailModal?.(order)} aria-label="Email" className="h-10 w-10 border border-slate-300 rounded-md bg-white text-slate-700 flex items-center justify-center">
                    <Mail size={15} />
                </button>
            )}
            {canEditOrder && (
                <button onClick={() => onEdit?.(order)} aria-label="Edit" className="h-10 w-10 border border-slate-300 rounded-md bg-white text-slate-700 flex items-center justify-center">
                    <Edit size={15} />
                </button>
            )}
            {canCancel && (
                <button onClick={() => openStep('cancel')} aria-label="Cancel order" className="h-10 w-10 border border-red-200 rounded-md bg-white text-red-600 flex items-center justify-center">
                    <Ban size={15} />
                </button>
            )}
        </div>
    );

    return (
        <>
            <RecordPreviewShell
                loadState={loadState}
                onBack={onBack}
                onRetry={() => fetchOrder()}
                headerContent={headerContent}
                summaryContent={summaryContent}
                primaryContent={primaryContent}
                rightRail={rightRail}
                mobileActionBar={mobileActionBar}
            />
            {step && order && (
                <SalesOrderWorkflowDialog
                    key={`${order.id}-${step}`}
                    kind={step}
                    order={order}
                    busy={stepBusy}
                    error={stepError}
                    onCancel={closeStep}
                    onConfirm={runStep}
                />
            )}
        </>
    );
}
