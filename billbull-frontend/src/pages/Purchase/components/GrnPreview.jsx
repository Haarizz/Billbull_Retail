import React, { useEffect, useMemo, useState, useCallback } from 'react';
import {
    X, Edit, Printer, Clock, Building2, Warehouse as WarehouseIcon,
    Link2, Package, ClipboardCheck, Download, Trash2, Send, Check, PackageCheck,
    Receipt, ExternalLink,
} from 'lucide-react';
import toast from 'react-hot-toast';
import RecordPreviewShell from '../../Sales/components/RecordPreviewShell';
import GrnItemsTable from './GrnItemsTable';
import { OverflowMenu, MenuItem, CopyField, InfoRow, RailCard, SummaryStrip } from './previewParts';
import {
    GrnApprovalWorkflowCard, GrnNextStepStrip, GrnDecisionDialog, isFullyInvoiced,
} from './GrnApprovalWorkflow';
import { getGrnById, submitGrnForQc, approveGrnQc, rejectGrnQc, postGrn, deleteGrn } from '../../../api/grnApi';
import { getGrnStatusBadge, getInvStatusBadge, resolveGrnSourceType } from '../utils/grnStatusBadge';
import { getAvailableGrnActions } from '../utils/grnActionRules';
import { buildGrnTimeline } from '../utils/buildGrnTimeline';
import { findVendorRecord } from '../../../utils/purchasePrintUtils';
import { formatDisplayDate } from '@billbull/shared/utils/dateUtils';
import CurrencyAmount from '@billbull/shared/components/CurrencyAmount';
import { usePermission } from '../../../hooks/usePermission';

const num = (v) => Number(v ?? 0);
const acceptedOf = (it) => it.acceptedQty ?? it.accepted ?? it.receivedQty ?? it.received ?? 0;
const rejectedOf = (it) => it.rejectedQty ?? it.rejected ?? 0;
const receivedOf = (it) => it.receivedQty ?? it.received ?? 0;
const errorMessage = (err, fallback) => err?.response?.data?.message || err?.message || fallback;

// Invoice pill from the invoices actually raised against this GRN.
function invoiceStatusOf(grn) {
    const invoices = grn?.invoices || [];
    if (invoices.length === 0) return grn?.invStatus || null;
    return isFullyInvoiced(grn) ? 'Fully Invoiced' : 'Partially Invoiced';
}

// Transaction Preview for a Goods Receipt Note — receipt/QC-centric. Shows the
// QC approval workflow and runs its steps (submit → approve/reject → post →
// invoice) in place; edit/print/download/delete are delegated to the GRN page.
export default function GrnPreview({
    grnId,
    vendorsList = [],
    grnCurrency,
    onBack,
    onEdit,
    onPrint,
    onDownload,
    onCreateInvoice,
    onOpenLpo,
    onChanged,
    isPrinting = false,
}) {
    const [grn, setGrn] = useState(null);
    const [loadState, setLoadState] = useState('loading');
    const [dialog, setDialog] = useState(null); // 'submit' | 'approve' | 'reject' | 'post'
    const [busy, setBusy] = useState(false);
    const { canEdit, canDelete } = usePermission('PURCHASES');

    const fetchGrn = useCallback(async () => {
        if (!grnId) return;
        setLoadState('loading');
        try {
            const data = await getGrnById(grnId);
            if (!data) { setLoadState('not-found'); return; }
            setGrn(data);
            setLoadState('ready');
        } catch (err) {
            const status = err?.response?.status;
            if (status === 404) setLoadState('not-found');
            else if (status === 403) setLoadState('forbidden');
            else setLoadState('error');
        }
    }, [grnId]);

    // eslint-disable-next-line react-hooks/set-state-in-effect
    useEffect(() => { fetchGrn(); }, [fetchGrn]);

    const timeline = useMemo(() => buildGrnTimeline(grn), [grn]);

    const vendor = useMemo(
        () => (grn ? findVendorRecord(vendorsList, grn, grn?.vendor, grn?.vendorName, grn?.vendorCode) : null),
        [grn, vendorsList]
    );

    const actions = useMemo(
        () => getAvailableGrnActions(grn?.status, { fullyInvoiced: isFullyInvoiced(grn) }),
        [grn]
    );

    if (!grnId) return null;

    const canEditGrn = canEdit && actions.edit;
    const canDeleteGrn = (canDelete ?? canEdit) && actions.delete;
    const canAct = canEdit; // QC decisions and posting need edit rights (backend: requireCanEdit)

    const statusBadge = grn ? getGrnStatusBadge(grn.status) : null;
    const invoiceStatus = grn ? invoiceStatusOf(grn) : null;
    const invBadge = invoiceStatus ? getInvStatusBadge(invoiceStatus) : null;
    const sourceType = grn ? resolveGrnSourceType(grn) : null;
    const currency = grnCurrency;

    const grnNo = grn?.grnNo || grn?.idDisplay || grn?.grnNumber;
    const grnDate = grn?.date || grn?.grnDate;
    const vendorName = grn?.vendor || grn?.vendorName;
    const warehouseName = grn?.warehouseName || grn?.warehouse;
    const items = (grn?.items) || [];
    const lineCount = items.length;
    const totalReceived = items.reduce((s, i) => s + num(receivedOf(i)), 0);
    const totalAccepted = items.reduce((s, i) => s + num(acceptedOf(i)), 0);
    const totalRejected = items.reduce((s, i) => s + num(rejectedOf(i)), 0);
    // Detail DTO carries grandTotal (incl. tax, same as the GRN list); list rows carry value.
    const totalValue = num(grn?.grandTotal ?? grn?.value ?? grn?.totalValue);
    const packages = grn?.packageCount ?? grn?.packages;
    const lpoNumber = grn?.lpoNumber && grn.lpoNumber !== '-' ? grn.lpoNumber : null;
    const manualRef = !lpoNumber && grn?.docRef && !['Manual', '(Link-Lost)'].includes(grn.docRef) ? grn.docRef : null;

    const notes = grn?.remarks || grn?.notes || '';

    // ---- workflow step execution (stays on this preview, then refreshes) ----
    const runStep = async (mode, remarks) => {
        if (!grn?.id) return;
        setBusy(true);
        try {
            if (mode === 'submit') {
                await submitGrnForQc(grn.id);
                toast.success(`${grnNo} submitted for QC.`);
            } else if (mode === 'approve') {
                await approveGrnQc(grn.id, remarks);
                toast.success(`QC approved for ${grnNo}. It can now be posted to stock.`);
            } else if (mode === 'reject') {
                await rejectGrnQc(grn.id, remarks);
                toast.success(`${grnNo} sent back to draft.`);
            } else if (mode === 'post') {
                await postGrn(grn.id);
                toast.success(`${grnNo} posted. Stock has been added to ${warehouseName || 'the warehouse'}.`);
            }
            setDialog(null);
            await fetchGrn();
            onChanged?.();
        } catch (err) {
            toast.error(errorMessage(err, 'Action failed.'));
            // Someone else may have moved it on — show the current state.
            if (err?.response?.status === 409) { setDialog(null); await fetchGrn(); onChanged?.(); }
        } finally {
            setBusy(false);
        }
    };

    const handleDelete = async () => {
        if (!grn?.id) return;
        if (!window.confirm(`Delete ${grnNo}? This cannot be undone.`)) return;
        setBusy(true);
        try {
            await deleteGrn(grn.id);
            toast.success(`${grnNo} deleted.`);
            onChanged?.();
            onBack?.();
        } catch (err) {
            toast.error(errorMessage(err, 'Failed to delete GRN.'));
        } finally {
            setBusy(false);
        }
    };

    // The one action that moves the GRN forward, shown as the primary button.
    const primary = (() => {
        if (!grn || !canAct) return null;
        if (actions.submitQc) return { label: 'Submit for QC', icon: Send, onClick: () => setDialog('submit') };
        if (actions.approveQc) return { label: 'Approve QC', icon: Check, onClick: () => setDialog('approve'), tone: 'emerald' };
        if (actions.post) return { label: 'Post to Stock', icon: PackageCheck, onClick: () => setDialog('post') };
        if (actions.createInvoice && onCreateInvoice) return { label: 'Create Invoice', icon: Receipt, onClick: () => onCreateInvoice(grn) };
        return null;
    })();

    const primaryClass = primary?.tone === 'emerald'
        ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
        : 'bg-[#F5C742] hover:bg-[#E5B732] text-slate-900';

    const secondaryActions = (
        <>
            {canEditGrn && <MenuItem onClick={() => onEdit?.(grn)} icon={Edit}>Edit</MenuItem>}
            {actions.rejectQc && canAct && <MenuItem onClick={() => setDialog('reject')} icon={X} danger>Reject QC</MenuItem>}
            {actions.download && onDownload && <MenuItem onClick={() => onDownload(grn)} icon={Download}>Download PDF</MenuItem>}
            {lpoNumber && onOpenLpo && <MenuItem onClick={() => onOpenLpo(lpoNumber)} icon={ExternalLink}>Open LPO {lpoNumber}</MenuItem>}
            {canDeleteGrn && <MenuItem onClick={handleDelete} icon={Trash2} danger disabled={busy}>Delete</MenuItem>}
        </>
    );
    const hasSecondary = canEditGrn || (actions.rejectQc && canAct) || (actions.download && onDownload) || (lpoNumber && onOpenLpo) || canDeleteGrn;

    const headerContent = grn && (
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm px-4 md:px-5 py-3.5">
            <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-3">
                <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                        <h1 className="text-lg font-bold text-slate-900 flex items-center gap-1.5 min-w-0">
                            <CopyField label="GRN Number" value={grnNo} className="text-slate-900" />
                        </h1>
                        {statusBadge && <span className={statusBadge.colorClasses}>{statusBadge.label}</span>}
                        {invBadge && <span className={invBadge.colorClasses}>{invBadge.label}</span>}
                        {sourceType && <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${sourceType.color}`}>{sourceType.label}</span>}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                        <span className="flex items-center gap-1 font-medium text-slate-700 min-w-0 max-w-full">
                            <Building2 size={12} className="text-slate-400 shrink-0" />
                            <span className="truncate" title={vendorName}>{vendorName || '—'}</span>
                        </span>
                        <span className="text-slate-300">•</span>
                        <span className="flex items-center gap-1 whitespace-nowrap"><Clock size={11} className="text-slate-400" /> {formatDisplayDate(grnDate)}</span>
                        {warehouseName && <><span className="text-slate-300">•</span><span className="flex items-center gap-1 whitespace-nowrap"><WarehouseIcon size={11} className="text-slate-400" /> {warehouseName}</span></>}
                        {sourceType?.ref && <><span className="text-slate-300">•</span><span className="whitespace-nowrap font-mono">{sourceType.ref}</span></>}
                    </div>
                </div>

                <div className="hidden md:flex flex-wrap items-center justify-end gap-2 shrink-0 max-w-full">
                    {primary && (
                        <button onClick={primary.onClick} disabled={busy} className={`h-8 px-3 rounded-md flex items-center gap-1.5 text-xs font-bold disabled:opacity-50 ${primaryClass}`}>
                            <primary.icon size={13} /> {primary.label}
                        </button>
                    )}
                    {actions.rejectQc && canAct && (
                        <button onClick={() => setDialog('reject')} disabled={busy} className="h-8 px-3 rounded-md border border-red-200 bg-white hover:bg-red-50 text-red-600 flex items-center gap-1.5 text-xs font-bold disabled:opacity-50">
                            <X size={13} /> Reject QC
                        </button>
                    )}
                    {actions.print && (
                        <button onClick={() => onPrint?.(grn)} disabled={isPrinting}
                            className={`h-8 px-3 rounded-md flex items-center gap-1.5 text-xs disabled:opacity-50 ${primary
                                ? 'border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-medium'
                                : 'bg-[#F5C742] hover:bg-[#E5B732] text-slate-900 font-bold'}`}>
                            <Printer size={13} /> Print
                        </button>
                    )}
                    <div className="hidden xl:flex items-center gap-2">
                        {actions.download && onDownload && (
                            <button onClick={() => onDownload(grn)} title="Download PDF" className="h-8 px-3 border border-slate-300 rounded-md bg-white hover:bg-slate-50 text-slate-700 flex items-center gap-1.5 text-xs font-medium">
                                <Download size={13} /> PDF
                            </button>
                        )}
                        {canEditGrn && (
                            <button onClick={() => onEdit?.(grn)} title="Edit GRN" className="h-8 px-3 border border-slate-300 rounded-md bg-white hover:bg-slate-50 text-slate-700 flex items-center gap-1.5 text-xs font-medium">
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
            <GrnNextStepStrip grn={grn} />
        </div>
    );

    const summaryTiles = [
        { label: 'GRN Value', node: <CurrencyAmount value={totalValue} currency={currency} className="text-sm font-bold text-slate-800 tabular-nums" /> },
        { label: 'Lines', node: <span className="text-sm font-bold text-slate-800 tabular-nums">{lineCount}</span> },
        { label: 'Received', node: <span className="text-sm font-bold text-slate-800 tabular-nums">{totalReceived}</span> },
        { label: 'Accepted', node: <span className="text-sm font-bold text-emerald-600 tabular-nums">{totalAccepted}</span> },
        {
            label: 'Rejected',
            node: <span className={`text-sm font-bold tabular-nums ${totalRejected > 0 ? 'text-red-500' : 'text-slate-800'}`}>{totalRejected}</span>,
            tint: totalRejected > 0 ? 'bg-red-50/50 border-red-100' : undefined,
        },
        { label: 'Packages', node: <span className="text-sm font-bold text-slate-800 tabular-nums">{packages ?? '—'}</span> },
        { label: 'Warehouse', node: <span className="text-sm font-bold text-slate-800 truncate">{warehouseName || '—'}</span> },
    ];

    const summaryContent = grn && <SummaryStrip tiles={summaryTiles} />;

    const itemsTable = grn && <GrnItemsTable grn={grn} currency={currency} />;

    const tabbedContent = grn && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
            <div className="border-b border-slate-100 flex items-center gap-1 px-2" role="tablist">
                <span className="relative px-3 py-2.5 text-xs font-semibold flex items-center gap-1.5 text-[#8A6200]">
                    <ClipboardCheck size={13} className="text-[#D99A00]" /> Receipt Timeline
                    {timeline.length > 0 && <span className="ml-0.5 px-1.5 rounded-full text-[9px] font-bold bg-[#F5C742] text-slate-900">{timeline.length}</span>}
                    <span className="absolute left-0 right-0 -bottom-px h-0.5 bg-[#F5C742]" />
                </span>
            </div>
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
                                <span className={`mt-1 w-2 h-2 rounded-full shrink-0 ${ev.key === 'qc-rejected' ? 'bg-red-500' : 'bg-[#F5C742]'}`} />
                                <div className="min-w-0">
                                    <div className="font-medium text-slate-700 wrap-break-word">{ev.label}</div>
                                    <div className="text-slate-400">{ev._display || formatDisplayDate(ev.date)}{ev.by ? ` · ${ev.by}` : ''}</div>
                                    {ev.remarks && <div className="mt-0.5 text-[11px] italic text-slate-500 wrap-break-word">“{ev.remarks}”</div>}
                                </div>
                            </li>
                        ))}
                    </ol>
                )}
            </div>
        </section>
    );

    const primaryContent = grn && (<>{itemsTable}{tabbedContent}</>);

    const invoices = grn?.invoices || [];

    const rightRail = grn && (
        <>
            <GrnApprovalWorkflowCard
                grn={grn}
                canAct={canAct}
                busy={busy}
                onApproveQc={() => setDialog('approve')}
                onRejectQc={() => setDialog('reject')}
                onPost={() => setDialog('post')}
            />

            <RailCard title="Vendor Information" icon={Building2} collapsible defaultOpen>
                <div className="divide-y divide-slate-50">
                    <InfoRow label="Name" value={vendorName} />
                    <InfoRow label="Code" value={grn.vendorCode || vendor?.code || vendor?.vendorCode} copyable copyLabel="Vendor Code" />
                    <InfoRow label="Phone" value={vendor?.phone || vendor?.mobile || vendor?.contactNumber} />
                    <InfoRow label="Email" value={vendor?.email} />
                    <InfoRow label="VAT / TRN" value={vendor?.trn || vendor?.vatNumber || vendor?.taxRegistrationNumber} copyable copyLabel="TRN" />
                </div>
            </RailCard>

            <RailCard title="Receipt Details" icon={Package} collapsible defaultOpen>
                <div className="divide-y divide-slate-50">
                    <InfoRow label="Warehouse" value={warehouseName} />
                    <InfoRow label="Branch" value={grn.branchName} />
                    <InfoRow label="Packages" value={packages} />
                    <InfoRow label="Received By" value={grn.receivedBy} />
                    <InfoRow label="Checked By" value={grn.checkedBy} />
                    {manualRef && <InfoRow label="Reference" value={manualRef} copyable copyLabel="Reference" />}
                    <InfoRow label="Invoice Status" value={invoiceStatus || 'Not Invoiced'} />
                </div>
            </RailCard>

            {(lpoNumber || invoices.length > 0) && (
                <RailCard title="Related Documents" icon={Link2} collapsible defaultOpen>
                    <div className="flex flex-wrap gap-1.5">
                        {lpoNumber && (
                            onOpenLpo ? (
                                <button type="button" onClick={() => onOpenLpo(lpoNumber)}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-blue-200 bg-blue-50 hover:bg-blue-100 text-[10px] text-blue-700 max-w-full" title={`Open LPO ${lpoNumber}`}>
                                    <span className="text-blue-400 shrink-0">LPO:</span>
                                    <span className="font-medium truncate">{lpoNumber}</span>
                                    <ExternalLink size={10} className="shrink-0" />
                                </button>
                            ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 bg-slate-50 text-[10px] text-slate-600">
                                    <span className="text-slate-400">LPO:</span><span className="font-medium text-slate-700">{lpoNumber}</span>
                                </span>
                            )
                        )}
                        {invoices.map((inv) => (
                            <span key={inv.id} className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 bg-slate-50 text-[10px] text-slate-600 max-w-full" title={`Purchase Invoice ${inv.invoiceNumber} (${inv.status})`}>
                                <span className="text-slate-400 shrink-0">Invoice:</span>
                                <span className="font-medium text-slate-700 truncate">{inv.invoiceNumber}</span>
                                <span className="text-slate-400 lowercase">· {String(inv.status || '').replace(/_/g, ' ')}</span>
                            </span>
                        ))}
                    </div>
                </RailCard>
            )}

            {notes && (
                <RailCard title="Remarks" icon={ClipboardCheck} collapsible defaultOpen={false}>
                    <div className="text-xs text-slate-700 whitespace-pre-wrap">{notes}</div>
                </RailCard>
            )}
        </>
    );

    const mobileActionBar = grn && (
        <div className="flex items-center gap-2">
            {primary ? (
                <button onClick={primary.onClick} disabled={busy} className={`flex-1 h-10 rounded-md flex items-center justify-center gap-1.5 text-xs font-bold disabled:opacity-50 ${primaryClass}`}>
                    <primary.icon size={14} /> {primary.label}
                </button>
            ) : actions.print && (
                <button onClick={() => onPrint?.(grn)} disabled={isPrinting} className="flex-1 h-10 rounded-md bg-[#F5C742] hover:bg-[#E5B732] text-slate-900 flex items-center justify-center gap-1.5 text-xs font-bold disabled:opacity-50">
                    <Printer size={14} /> Print
                </button>
            )}
            {primary && actions.print && (
                <button onClick={() => onPrint?.(grn)} disabled={isPrinting} aria-label="Print" className="h-10 w-10 border border-slate-300 rounded-md bg-white text-slate-700 flex items-center justify-center">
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
                onRetry={fetchGrn}
                headerContent={headerContent}
                summaryContent={summaryContent}
                primaryContent={primaryContent}
                rightRail={rightRail}
                mobileActionBar={mobileActionBar}
            />
            <GrnDecisionDialog
                key={dialog || 'none'}
                mode={dialog}
                grnNo={grnNo}
                busy={busy}
                onCancel={() => setDialog(null)}
                onConfirm={(remarks) => runStep(dialog, remarks)}
            />
        </>
    );
}
