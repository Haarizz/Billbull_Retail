import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Gift, Search, Printer, Ban, Clock, User, Link2, History, RefreshCw, Loader2, CheckCircle2, AlertCircle, ChevronLeft, ChevronRight } from 'lucide-react';
import { toast } from 'sonner';
import {
    getCreditVouchersPage, getCreditVoucher, getCreditVoucherHistory, cancelCreditVoucher,
} from '@billbull/shared/api/creditVoucherApi';
import { getPosPrinters } from '@billbull/shared/api/posPrinterApi';
import { printCreditVoucher } from '@billbull/shared/utils/salesReturnPrint';
import { useCompany } from '@billbull/shared/context/CompanyContext';
import { usePermissions } from '@billbull/shared/context/PermissionContext';
import { formatDisplayDate } from '@billbull/shared/utils/dateUtils';
import CurrencyAmount from '@billbull/shared/components/CurrencyAmount';
import { RailCard, InfoRow, CopyField, SummaryStrip } from '../../Purchase/components/previewParts';
import { getCreditVoucherLifecycle, SalesLifecycleCard, LifecycleStrip } from '../components/SalesDocumentLifecycle';
import CreditVoucherWorkflowDialog, { voucherCancelBlocker } from '../components/CreditVoucherWorkflowDialog';

// Credit Voucher register: every store-credit voucher a sales return issued, with the same
// preview, Document Workflow card and confirm-dialog steps as the other sales documents.
// Vouchers are created only by returns and spent only at the till; the one back-office step is
// Cancel (admins only, reason required), which releases the unspent balance.

const STATUS_STYLES = {
    ACTIVE: { label: 'Active', cls: 'bg-emerald-100 text-emerald-700' },
    PARTIALLY_REDEEMED: { label: 'Partly redeemed', cls: 'bg-blue-100 text-blue-700' },
    FULLY_REDEEMED: { label: 'Fully redeemed', cls: 'bg-slate-200 text-slate-600' },
    EXPIRED: { label: 'Expired', cls: 'bg-amber-100 text-amber-700' },
    CANCELLED: { label: 'Cancelled', cls: 'bg-red-100 text-red-700' },
};

/** Status as the customer would see it: a lapsed voucher reads Expired even before the nightly sweep. */
export function voucherDisplayStatus(v) {
    const s = String(v?.status || '').toUpperCase();
    if ((s === 'ACTIVE' || s === 'PARTIALLY_REDEEMED') && v?.expired) return 'EXPIRED';
    return s;
}

function StatusBadge({ voucher }) {
    const s = STATUS_STYLES[voucherDisplayStatus(voucher)] || { label: voucher?.status || '—', cls: 'bg-slate-100 text-slate-600' };
    return <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${s.cls}`}>{s.label}</span>;
}

const TXN_LABELS = { ISSUED: 'Issued', REDEEMED: 'Redeemed', CANCELLED: 'Cancelled', ADJUSTED: 'Adjusted' };

export default function CreditVoucherRegister() {
    const { company } = useCompany();
    const { canView, hasAnyRole } = usePermissions();
    // The server allows cancelling to admins only (it destroys value the customer holds).
    const canCancelRole = hasAnyRole('ADMIN', 'ROLE_ADMIN');

    const [rows, setRows] = useState([]);
    const [meta, setMeta] = useState({ page: 0, totalPages: 0, totalElements: 0 });
    const [page, setPage] = useState(0);
    const [search, setSearch] = useState('');
    const [status, setStatus] = useState('');
    const [listLoading, setListLoading] = useState(false);
    const [selectedId, setSelectedId] = useState(null);

    const [voucher, setVoucher] = useState(null);
    const [history, setHistory] = useState([]);
    const [loadState, setLoadState] = useState('idle');
    const [printing, setPrinting] = useState(false);

    const [step, setStep] = useState(null);
    const [stepBusy, setStepBusy] = useState(false);
    const [stepError, setStepError] = useState('');

    const loadList = useCallback(async () => {
        setListLoading(true);
        try {
            const data = await getCreditVouchersPage({ page, size: 30, search, status });
            setRows(Array.isArray(data?.content) ? data.content : []);
            setMeta({ page: data?.page ?? page, totalPages: data?.totalPages ?? 0, totalElements: data?.totalElements ?? 0 });
        } catch (err) {
            toast.error(err?.response?.data?.message || 'Could not load vouchers.');
        } finally {
            setListLoading(false);
        }
    }, [page, search, status]);

    useEffect(() => { loadList(); }, [loadList]);
    useEffect(() => { setPage(0); }, [search, status]);

    const loadVoucher = useCallback(async (id, { quiet = false } = {}) => {
        if (!id) return;
        if (!quiet) setLoadState('loading');
        try {
            const [v, h] = await Promise.all([getCreditVoucher(id), getCreditVoucherHistory(id).catch(() => [])]);
            setVoucher(v);
            setHistory(Array.isArray(h) ? h : []);
            setLoadState('ready');
        } catch (err) {
            setLoadState(err?.response?.status === 403 ? 'forbidden' : 'error');
        }
    }, []);

    useEffect(() => { setStep(null); setStepError(''); loadVoucher(selectedId); }, [selectedId, loadVoucher]);

    const openStep = (kind) => { setStepError(''); setStep(kind); };
    const closeStep = () => { if (!stepBusy) { setStep(null); setStepError(''); } };

    const runStep = async ({ remarks }) => {
        if (!voucher?.id || step !== 'cancel') return;
        setStepBusy(true);
        setStepError('');
        try {
            await cancelCreditVoucher(voucher.id, remarks);
            setStep(null);
            toast.success(`${voucher.voucherNumber} cancelled.`);
            await loadVoucher(voucher.id, { quiet: true });
            loadList();
        } catch (err) {
            const data = err?.response?.data;
            setStepError(err?.response?.status === 403
                ? 'Only an administrator can cancel a voucher.'
                : (typeof data === 'string' && data) || data?.message || err?.message || 'The voucher could not be cancelled.');
            loadVoucher(voucher.id, { quiet: true });
        } finally {
            setStepBusy(false);
        }
    };

    const handlePrint = async () => {
        if (!voucher) return;
        setPrinting(true);
        try {
            const printers = await getPosPrinters({ branchId: voucher.branchId ?? undefined, deviceType: 'RECEIPT_PRINTER' });
            const result = await printCreditVoucher(voucher, {
                printers: printers || [],
                branchId: voucher.branchId ?? null,
                header: {
                    companyName: company?.companyName || '',
                    header: voucher.branchName || '',
                    trn: company?.trn || '',
                    showTrn: Boolean(company?.trn),
                    outletAddress: company?.address || '',
                    outletPhone: company?.phone || '',
                    logoDataUrl: company?.logoUrl || null,
                    showLogo: Boolean(company?.logoUrl),
                },
                isReprint: true,
            });
            toast.success(`Voucher ${voucher.voucherNumber} sent to ${result?.printer?.deviceName || 'printer'}.`);
            if (result?.fallbackUsed && result.barcodePrinted === false) {
                toast.warning('Printed in text compatibility mode — the barcode is NOT on this copy.');
            }
        } catch (err) {
            toast.error(`Voucher could not be printed: ${err?.message || 'printer error'}.`);
        } finally {
            setPrinting(false);
        }
    };

    const lifecycle = useMemo(() => getCreditVoucherLifecycle(voucher, history), [voucher, history]);
    const canCancel = canCancelRole && Boolean(voucher) && !voucherCancelBlocker(voucher);
    const canPrint = Boolean(voucher) && voucherDisplayStatus(voucher) !== 'CANCELLED';
    const lifecycleActions = {
        print: canPrint && { label: 'Reprint voucher', icon: Printer, onClick: handlePrint },
        cancel: canCancel && { label: 'Release the balance', icon: Ban, onClick: () => openStep('cancel') },
    };

    if (!canView('sales.return')) {
        return <div className="p-6 text-sm text-slate-500">You do not have access to credit vouchers.</div>;
    }

    const currency = voucher?.currencyCode;

    return (
        <div className="p-4 md:p-6 space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                    <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2"><Gift size={20} className="text-[#D99A00]" /> Credit Vouchers</h1>
                    <p className="text-sm text-slate-500 mt-1">Store credit issued by sales returns. Customers spend it at the till.</p>
                </div>
                <button type="button" onClick={loadList} className="h-8 px-3 border border-slate-300 rounded-md bg-white hover:bg-slate-50 text-slate-700 flex items-center gap-1.5 text-xs font-medium">
                    <RefreshCw size={13} className={listLoading ? 'animate-spin' : ''} /> Refresh
                </button>
            </div>

            <div className="grid lg:grid-cols-[minmax(280px,340px)_1fr] gap-4 items-start">
                {/* ---- Register ---- */}
                <section className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden lg:sticky lg:top-24">
                    <div className="p-3 border-b border-slate-100 space-y-2">
                        <div className="relative">
                            <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Voucher, customer, return…"
                                className="w-full pl-8 pr-2 py-1.5 border border-slate-200 rounded-md text-sm focus:outline-none focus:border-[#F5C742]" />
                        </div>
                        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status"
                            className="w-full py-1.5 px-2 border border-slate-200 rounded-md text-sm bg-white focus:outline-none focus:border-[#F5C742]">
                            <option value="">All statuses</option>
                            {Object.entries(STATUS_STYLES).map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}
                        </select>
                    </div>
                    <ul className="max-h-[65vh] overflow-y-auto divide-y divide-slate-50">
                        {listLoading && rows.length === 0 && (
                            <li className="p-6 text-center text-slate-400 text-sm"><Loader2 size={16} className="animate-spin inline mr-1.5" /> Loading…</li>
                        )}
                        {!listLoading && rows.length === 0 && (
                            <li className="p-6 text-center text-slate-400 text-sm">No vouchers found.</li>
                        )}
                        {rows.map((r) => (
                            <li key={r.id}>
                                <button type="button" onClick={() => setSelectedId(r.id)}
                                    className={`w-full text-left px-3 py-2.5 hover:bg-[#FFF8E7] transition-colors ${selectedId === r.id ? 'bg-[#FFF8E7] border-l-2 border-[#F5C742]' : ''}`}>
                                    <div className="flex items-center justify-between gap-2">
                                        <span className="text-xs font-bold text-slate-800 truncate">{r.voucherNumber}</span>
                                        <StatusBadge voucher={r} />
                                    </div>
                                    <div className="flex items-center justify-between gap-2 mt-0.5 text-[11px] text-slate-500">
                                        <span className="truncate">{r.customerName || 'Walk-in'}</span>
                                        <CurrencyAmount value={r.remainingAmount} currency={r.currencyCode} className="tabular-nums font-semibold text-slate-700" />
                                    </div>
                                    <div className="text-[10px] text-slate-400 mt-0.5">{formatDisplayDate(r.issueDate)}{r.sourceReturnNumber ? ` · ${r.sourceReturnNumber}` : ''}</div>
                                </button>
                            </li>
                        ))}
                    </ul>
                    {meta.totalPages > 1 && (
                        <div className="flex items-center justify-between px-3 py-2 border-t border-slate-100 text-xs text-slate-500">
                            <button type="button" disabled={page <= 0} onClick={() => setPage((p) => p - 1)} aria-label="Previous page" className="p-1 disabled:opacity-30"><ChevronLeft size={14} /></button>
                            <span>Page {page + 1} of {meta.totalPages} · {meta.totalElements}</span>
                            <button type="button" disabled={page + 1 >= meta.totalPages} onClick={() => setPage((p) => p + 1)} aria-label="Next page" className="p-1 disabled:opacity-30"><ChevronRight size={14} /></button>
                        </div>
                    )}
                </section>

                {/* ---- Preview ---- */}
                <div className="min-w-0 space-y-4">
                    {!selectedId && (
                        <div className="bg-white border border-dashed border-slate-300 rounded-xl p-10 text-center text-slate-400 text-sm">
                            <Gift size={22} className="mx-auto mb-2 text-slate-300" /> Select a voucher to see its balance, history and workflow.
                        </div>
                    )}
                    {selectedId && loadState === 'loading' && (
                        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-slate-400 text-sm"><Loader2 size={18} className="animate-spin inline mr-1.5" /> Loading voucher…</div>
                    )}
                    {selectedId && (loadState === 'error' || loadState === 'forbidden') && (
                        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
                            {loadState === 'forbidden' ? 'This voucher belongs to a branch you cannot access.' : 'The voucher could not be loaded.'}
                            {loadState === 'error' && <button type="button" onClick={() => loadVoucher(selectedId)} className="ml-2 underline">Retry</button>}
                        </div>
                    )}
                    {voucher && loadState === 'ready' && (
                        <>
                            <div className="bg-white border border-slate-200 rounded-xl shadow-sm px-4 md:px-5 py-3.5">
                                <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-3">
                                    <div className="min-w-0 space-y-1.5">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <h2 className="text-lg font-bold text-slate-900"><CopyField label="Voucher Number" value={voucher.voucherNumber} className="text-slate-900" /></h2>
                                            <StatusBadge voucher={voucher} />
                                        </div>
                                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                                            <span className="flex items-center gap-1 font-medium text-slate-700"><User size={12} className="text-slate-400" /> {voucher.customerName || 'Walk-in'}</span>
                                            <span className="text-slate-300">•</span>
                                            <span className="flex items-center gap-1"><Clock size={11} className="text-slate-400" /> {formatDisplayDate(voucher.issueDate)}</span>
                                            {voucher.branchName && <><span className="text-slate-300">•</span><span>{voucher.branchName}</span></>}
                                            <span className="text-slate-300">•</span>
                                            <span>Code <CopyField label="Voucher Code" value={voucher.voucherCode} className="font-mono text-slate-700" /></span>
                                        </div>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                                        {canPrint && (
                                            <button type="button" onClick={handlePrint} disabled={printing} className="h-8 px-3 rounded-md bg-[#F5C742] hover:bg-[#E5B732] text-slate-900 flex items-center gap-1.5 text-xs font-bold disabled:opacity-50">
                                                <Printer size={13} /> {printing ? 'Printing…' : 'Reprint'}
                                            </button>
                                        )}
                                        {canCancel && (
                                            <button type="button" onClick={() => openStep('cancel')} title="Cancel voucher" className="h-8 px-3 border border-red-200 rounded-md bg-white hover:bg-red-50 text-red-600 flex items-center gap-1.5 text-xs font-medium">
                                                <Ban size={13} /> Cancel
                                            </button>
                                        )}
                                    </div>
                                </div>
                                <LifecycleStrip next={lifecycle.next} actions={lifecycleActions} />
                            </div>

                            <SummaryStrip tiles={[
                                { label: 'Issued', node: <CurrencyAmount value={voucher.originalAmount} currency={currency} className="text-sm font-bold text-slate-800 tabular-nums" /> },
                                { label: 'Redeemed', node: <CurrencyAmount value={voucher.usedAmount} currency={currency} className="text-sm font-bold text-slate-800 tabular-nums" /> },
                                {
                                    label: 'Remaining',
                                    node: <CurrencyAmount value={voucher.remainingAmount} currency={currency} className={`text-sm font-bold tabular-nums ${voucher.redeemable ? 'text-emerald-600' : 'text-slate-500'}`} />,
                                    icon: voucher.redeemable ? CheckCircle2 : AlertCircle,
                                    iconCls: voucher.redeemable ? 'text-emerald-400' : 'text-slate-400',
                                    tint: voucher.redeemable ? 'bg-emerald-50/50 border-emerald-100' : undefined,
                                },
                                { label: 'Expires', node: <span className="text-sm font-bold text-slate-800">{voucher.expiryDate ? formatDisplayDate(voucher.expiryDate) : 'Never'}</span> },
                            ]} />

                            <div className="grid xl:grid-cols-[1fr_320px] gap-4 items-start">
                                <section className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
                                    <div className="px-4 py-2.5 border-b border-slate-100 text-xs font-bold text-slate-800 flex items-center gap-2"><History size={14} className="text-[#D99A00]" /> Voucher ledger</div>
                                    {history.length === 0 ? (
                                        <p className="p-5 text-sm text-slate-400">No ledger entries.</p>
                                    ) : (
                                        <table className="w-full text-xs">
                                            <thead className="bg-slate-50 text-slate-500">
                                                <tr>
                                                    <th className="text-left px-3 py-2 font-semibold">When</th>
                                                    <th className="text-left px-3 py-2 font-semibold">Entry</th>
                                                    <th className="text-left px-3 py-2 font-semibold">Reference</th>
                                                    <th className="text-right px-3 py-2 font-semibold">Amount</th>
                                                    <th className="text-right px-3 py-2 font-semibold">Balance</th>
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-slate-50">
                                                {history.map((t) => (
                                                    <tr key={t.id} className="align-top">
                                                        <td className="px-3 py-2 text-slate-500 whitespace-nowrap">{formatDisplayDate(t.createdAt || t.businessDate)}<div className="text-[10px] text-slate-400">{t.performedBy}</div></td>
                                                        <td className="px-3 py-2 font-medium text-slate-700">{TXN_LABELS[t.type] || t.type}{t.notes ? <div className="text-[10px] text-slate-400 font-normal">{t.notes}</div> : null}</td>
                                                        <td className="px-3 py-2 text-slate-600">{t.referenceNumber || '—'}</td>
                                                        <td className="px-3 py-2 text-right tabular-nums">{Number(t.amount ?? 0).toFixed(2)}</td>
                                                        <td className="px-3 py-2 text-right tabular-nums text-slate-500">{Number(t.balanceAfter ?? 0).toFixed(2)}</td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    )}
                                </section>

                                <div className="space-y-4">
                                    <SalesLifecycleCard rows={lifecycle.rows} />
                                    <RailCard title="Customer & Source" icon={Link2} collapsible defaultOpen>
                                        <div className="divide-y divide-slate-50">
                                            <InfoRow label="Customer" value={voucher.customerName} />
                                            <InfoRow label="Code" value={voucher.customerCode} copyable copyLabel="Customer Code" />
                                            <InfoRow label="Mobile" value={voucher.customerMobile} />
                                            <InfoRow label="Sales Return" value={voucher.sourceReturnNumber} copyable copyLabel="Return Number" />
                                            <InfoRow label="Original Invoice" value={voucher.sourceInvoiceNumber} copyable copyLabel="Invoice Number" />
                                            {voucher.cancelledAt && <InfoRow label="Cancelled By" value={[voucher.cancelledBy, formatDisplayDate(voucher.cancelledAt)].filter(Boolean).join(' · ')} />}
                                            {voucher.cancelledReason && <InfoRow label="Cancellation Reason" value={voucher.cancelledReason} />}
                                            {!voucher.redeemable && voucher.notRedeemableReason && <InfoRow label="Redeemable" value={voucher.notRedeemableReason} />}
                                        </div>
                                    </RailCard>
                                </div>
                            </div>
                        </>
                    )}
                </div>
            </div>

            {step && voucher && (
                <CreditVoucherWorkflowDialog
                    key={`${voucher.id}-${step}`}
                    kind={step}
                    voucher={voucher}
                    busy={stepBusy}
                    error={stepError}
                    onCancel={closeStep}
                    onConfirm={runStep}
                />
            )}
        </div>
    );
}
