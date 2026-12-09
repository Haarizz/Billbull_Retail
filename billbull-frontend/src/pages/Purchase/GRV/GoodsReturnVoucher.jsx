import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeft, ChevronDown, Plus, Search, RefreshCw, Undo2, FileText, Eye, Printer, Pencil, Send, Ban, RotateCcw,
  Calendar, PackageCheck, Warehouse as WarehouseIcon, Loader2, ClipboardList,
} from 'lucide-react';
import toast from 'react-hot-toast';
import CurrencyAmount from '@billbull/shared/components/CurrencyAmount';
import { formatDisplayDate } from '@billbull/shared/utils/dateUtils';
import { useCompany } from '@billbull/shared/context/CompanyContext';
import { useBranch } from '@billbull/shared/context/BranchContext';
import { resolveCurrencyDisplayCode } from '@billbull/shared/utils/countryCurrencyOptions';
import { exportToExcel, exportToPDF } from '@billbull/shared/utils/exportUtils';
import ExportDropdown from '../../../components/common/ExportDropdown';
import { buildDocumentHeaderProfile } from '../../../utils/branchPrintProfile';
import { getGrvs, getGrvById, postGrv, cancelGrv, reverseGrv } from '../../../api/grvApi';
import GrvEditor from './GrvEditor';
import { printGrv, settlementLabel } from './grvPrint';

const errMsg = (e, fallback) => e?.response?.data?.message || e?.message || fallback;

const STATUS_STYLE = {
  DRAFT: 'bg-slate-100 text-slate-700 border-slate-200',
  POSTED: 'bg-emerald-100 text-emerald-700 border-emerald-200',
  APPROVED: 'bg-emerald-100 text-emerald-700 border-emerald-200',
  REVERSED: 'bg-rose-100 text-rose-700 border-rose-200',
  CANCELLED: 'bg-slate-100 text-slate-400 border-slate-200 line-through',
};
const StatusBadge = ({ status }) => (
  <span className={`text-[10px] font-bold px-2.5 py-0.5 rounded border ${STATUS_STYLE[status] || STATUS_STYLE.DRAFT}`}>
    {status === 'APPROVED' ? 'POSTED' : status || '-'}
  </span>
);
const SettlementBadge = ({ mode }) => {
  if (!mode) return <span className="text-slate-300">-</span>;
  return mode === 'DEBIT_NOTE'
    ? <span className="text-[10px] font-semibold px-2 py-0.5 rounded border bg-emerald-50 text-emerald-700 border-emerald-200">Debit note</span>
    : <span className="text-[10px] font-semibold px-2 py-0.5 rounded border bg-amber-50 text-amber-700 border-amber-200">GRN clearing</span>;
};

const FILTERS = [['', 'All GRVs'], ['DRAFT', 'Drafts'], ['POSTED', 'Posted'], ['REVERSED', 'Reversed'], ['CANCELLED', 'Cancelled']];

const EXPORT_COLUMNS = [
  { header: 'GRV No', key: 'grvNumber', width: 18 },
  { header: 'Date', key: 'returnDate', width: 12 },
  { header: 'Vendor', key: 'vendorName', width: 28 },
  { header: 'Against', key: 'sourceNumber', width: 18 },
  { header: 'Warehouse', key: 'warehouseName', width: 18 },
  { header: 'Reason', key: 'reasonLabel', width: 20 },
  { header: 'Qty', key: 'totalQuantity', width: 8 },
  { header: 'Subtotal', key: 'subTotal', width: 12 },
  { header: 'VAT', key: 'taxTotal', width: 10 },
  { header: 'Total', key: 'grandTotal', width: 12 },
  { header: 'Settlement', key: 'settlementMode', width: 14 },
  { header: 'Status', key: 'status', width: 12 },
];

// ---------------------------------------------------------------- detail

function GrvDetail({ grv, currency, onEdit, onChanged, onPrint }) {
  const [busy, setBusy] = useState('');
  const act = async (kind) => {
    let reason = null;
    if (kind === 'post' && !window.confirm(`Post ${grv.grvNumber}? The goods leave stock and the ${grv.settlementMode === 'DEBIT_NOTE' ? 'debit note' : 'GRN clearing'} entry is posted.`)) return;
    if (kind === 'cancel') {
      reason = window.prompt(`Cancel draft ${grv.grvNumber}? Optional reason:`, '');
      if (reason === null) return;
    }
    if (kind === 'reverse') {
      reason = window.prompt(`Reverse ${grv.grvNumber}? The goods come back into stock and the journal is reversed.\nReason (required):`, '');
      if (reason === null) return;
      if (!reason.trim()) { toast.error('A reason is required to reverse'); return; }
    }
    setBusy(kind);
    try {
      const out = kind === 'post' ? await postGrv(grv.id)
        : kind === 'cancel' ? await cancelGrv(grv.id, reason) : await reverseGrv(grv.id, reason);
      toast.success(`${out.grvNumber} ${out.status.toLowerCase()}`);
      onChanged(out);
    } catch (e) {
      toast.error(errMsg(e, `Could not ${kind} the GRV`), { duration: 7000 });
    } finally {
      setBusy('');
    }
  };

  const btn = 'h-8 px-3 rounded-md text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50';
  const isPosted = grv.status === 'POSTED' || grv.status === 'APPROVED';
  return (
    <div className="space-y-4 pb-10">
      <div className="bg-white border border-slate-200 rounded-lg shadow-sm p-5">
        <div className="flex flex-col lg:flex-row justify-between gap-4">
          <div>
            <div className="flex items-center gap-3 flex-wrap">
              <h2 className="font-mono text-xl font-bold text-slate-900">{grv.grvNumber}</h2>
              <StatusBadge status={grv.status} />
              <SettlementBadge mode={grv.status === 'DRAFT' ? null : grv.settlementMode} />
            </div>
            <div className="text-sm text-slate-700 mt-1 font-medium">{grv.vendorName}{grv.vendorCode ? <span className="text-slate-400"> · {grv.vendorCode}</span> : null}</div>
            <div className="text-xs text-slate-500 mt-1 flex flex-wrap gap-x-4 gap-y-1">
              <span className="inline-flex items-center gap-1"><Calendar size={12} /> {formatDisplayDate(grv.returnDate)}</span>
              <span className="inline-flex items-center gap-1"><PackageCheck size={12} /> {grv.sourceType === 'GRN' ? 'GRN' : 'Invoice'} {grv.sourceNumber} ({formatDisplayDate(grv.sourceDate)})</span>
              <span className="inline-flex items-center gap-1"><WarehouseIcon size={12} /> {grv.warehouseName || '-'}</span>
              {grv.branchName && <span>Branch: {grv.branchName}</span>}
              {grv.vendorReference && <span>Vendor ref: {grv.vendorReference}</span>}
            </div>
          </div>
          <div className="flex flex-wrap gap-2 items-start">
            <button type="button" onClick={onPrint} className={`${btn} border border-slate-300 bg-white hover:bg-slate-50 text-slate-700`}><Printer size={14} /> Print</button>
            {grv.status === 'DRAFT' && (
              <>
                <button type="button" onClick={onEdit} className={`${btn} border border-slate-300 bg-white hover:bg-slate-50 text-slate-700`}><Pencil size={14} /> Edit</button>
                <button type="button" disabled={!!busy} onClick={() => act('cancel')} className={`${btn} border border-rose-200 bg-white hover:bg-rose-50 text-rose-600`}>
                  {busy === 'cancel' ? <Loader2 size={14} className="animate-spin" /> : <Ban size={14} />} Cancel draft
                </button>
                <button type="button" disabled={!!busy} onClick={() => act('post')} className={`${btn} bg-[#F5C742] hover:bg-[#E5B732] text-slate-900 shadow-sm`}>
                  {busy === 'post' ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} Post GRV
                </button>
              </>
            )}
            {isPosted && (
              <button type="button" disabled={!!busy} onClick={() => act('reverse')} className={`${btn} border border-rose-200 bg-white hover:bg-rose-50 text-rose-600`}>
                {busy === 'reverse' ? <Loader2 size={14} className="animate-spin" /> : <RotateCcw size={14} />} Reverse
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-5">
          {[
            ['Subtotal', <CurrencyAmount key="s" value={grv.subTotal} currency={currency} />],
            ['VAT', <CurrencyAmount key="t" value={grv.taxTotal} currency={currency} />],
            ['Total credit', <CurrencyAmount key="g" value={grv.grandTotal} currency={currency} className="font-bold" />],
            ['Inventory cost', <CurrencyAmount key="i" value={grv.inventoryCost} currency={currency} />],
          ].map(([k, v]) => (
            <div key={k} className="rounded-lg border border-slate-200 bg-[#F7F7FA] px-3 py-2">
              <div className="text-[10px] uppercase tracking-wide text-slate-500 font-semibold">{k}</div>
              <div className="text-sm text-slate-800 mt-0.5">{v}</div>
            </div>
          ))}
        </div>

        <div className="mt-4 text-xs text-slate-600 grid md:grid-cols-2 gap-2">
          <div><b>Settlement:</b> {settlementLabel(grv.settlementMode)}{grv.status === 'DRAFT' ? ' (fixed when posted)' : ''}
            {grv.linkedInvoiceNumber && grv.settlementMode === 'DEBIT_NOTE' ? ` · invoice ${grv.linkedInvoiceNumber}` : ''}</div>
          {grv.journalReference && <div><b>Journal:</b> <span className="font-mono">{grv.journalReference}</span></div>}
          {(grv.reasonLabel || grv.reason) && <div><b>Reason:</b> {grv.reasonLabel}{grv.reason ? ` — ${grv.reason}` : ''}</div>}
          {(grv.vehicleNo || grv.driverName) && <div><b>Dispatch:</b> {grv.vehicleNo} {grv.driverName ? `· ${grv.driverName}` : ''}</div>}
          {grv.notes && <div className="md:col-span-2"><b>Notes:</b> {grv.notes}</div>}
          {grv.statusReason && <div className="md:col-span-2 text-rose-600"><b>{grv.status === 'REVERSED' ? 'Reversal' : 'Cancellation'} reason:</b> {grv.statusReason}</div>}
          <div className="md:col-span-2 text-slate-400">
            Created {grv.createdBy ? `by ${grv.createdBy}` : ''} {grv.createdAt ? formatDisplayDate(grv.createdAt) : ''}
            {grv.postedAt ? ` · Posted by ${grv.postedBy} ${formatDisplayDate(grv.postedAt)}` : ''}
            {grv.reversedAt ? ` · Reversed by ${grv.reversedBy} ${formatDisplayDate(grv.reversedAt)}` : ''}
            {grv.cancelledAt ? ` · Cancelled by ${grv.cancelledBy} ${formatDisplayDate(grv.cancelledAt)}` : ''}
          </div>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg shadow-sm overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-[#F7F7FA] text-slate-500 border-b border-slate-200">
            <tr>
              <th className="px-3 py-2 text-center w-10">#</th>
              <th className="px-3 py-2 text-left">Item</th>
              <th className="px-3 py-2 text-left">Reason</th>
              <th className="px-3 py-2 text-right">Qty</th>
              <th className="px-3 py-2 text-right">Unit price</th>
              <th className="px-3 py-2 text-right">VAT</th>
              <th className="px-3 py-2 text-right">Total</th>
              <th className="px-3 py-2 text-left">{grv.status === 'DRAFT' ? 'Selected serials / batches' : 'Taken from'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {(grv.lines || []).map((l, i) => (
              <tr key={l.id || i}>
                <td className="px-3 py-2 text-center text-slate-400">{i + 1}</td>
                <td className="px-3 py-2"><div className="font-medium text-slate-800">{l.itemName}</div><div className="text-[11px] text-slate-400 font-mono">{l.itemCode}</div></td>
                <td className="px-3 py-2 text-slate-600">{l.reasonLabel || '-'}{l.remarks ? <div className="text-[11px] text-slate-400">{l.remarks}</div> : null}</td>
                <td className="px-3 py-2 text-right">{Number(l.quantity)} {l.uom}</td>
                <td className="px-3 py-2 text-right">{Number(l.unitCost).toFixed(2)}</td>
                <td className="px-3 py-2 text-right">{Number(l.taxAmount).toFixed(2)} <span className="text-slate-400">({Number(l.taxRate)}%)</span></td>
                <td className="px-3 py-2 text-right font-semibold">{((Number(l.lineTotal) || 0) + (Number(l.taxAmount) || 0)).toFixed(2)}</td>
                <td className="px-3 py-2 text-[11px] text-slate-600">
                  {(l.allocations || []).length > 0
                    ? l.allocations.map((a, k) => (
                      <div key={k}>
                        {a.binCode ? `Bin ${a.binCode}` : 'Warehouse'}
                        {a.batchNumber ? ` · ${a.batchNumber}` : ''}{a.expiryDate ? ` (exp ${formatDisplayDate(a.expiryDate)})` : ''}
                        {a.serialNumber ? ` · S/N ${a.serialNumber}` : ''} × {a.quantity}
                      </div>
                    ))
                    : [...(l.serialNumbers || []), ...(l.batchNumbers || [])].join(', ') || <span className="text-slate-300">auto</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- page

export default function GoodsReturnVoucher() {
  const navigate = useNavigate();
  const location = useLocation();
  const { company } = useCompany();
  const { branches, activeBranch } = useBranch();
  const currency = resolveCurrencyDisplayCode(company);

  const [tab, setTab] = useState('list');
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState('');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState(null);
  const [editorState, setEditorState] = useState(null); // { grv?, source? , key }

  const fetchRows = useCallback(async () => {
    setLoading(true);
    try {
      setRows(await getGrvs());
    } catch (e) {
      toast.error(errMsg(e, 'Could not load GRVs'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchRows(); }, [fetchRows]);
  useEffect(() => {
    const handler = () => fetchRows();
    window.addEventListener('billbull:branch-changed', handler);
    return () => window.removeEventListener('billbull:branch-changed', handler);
  }, [fetchRows]);

  const openDetail = async (id) => {
    try {
      setSelected(await getGrvById(id));
      setTab('detail');
    } catch (e) {
      toast.error(errMsg(e, 'Could not open the GRV'));
    }
  };

  // Deep links: from a GRN / invoice ("Create GRV") or to an existing voucher.
  useEffect(() => {
    const st = location.state || {};
    if (st.fromGrn?.id) {
      setEditorState({ source: { sourceType: 'GRN', sourceId: st.fromGrn.id }, key: Date.now() });
      setTab('editor');
    } else if (st.fromInvoice?.id) {
      setEditorState({ source: { sourceType: 'PURCHASE_INVOICE', sourceId: st.fromInvoice.id }, key: Date.now() });
      setTab('editor');
    } else if (st.grvId) {
      openDetail(st.grvId);
    }
    if (st.fromGrn || st.fromInvoice || st.grvId) navigate(location.pathname, { replace: true, state: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (filter && !(r.status === filter || (filter === 'POSTED' && r.status === 'APPROVED'))) return false;
      if (!q) return true;
      return [r.grvNumber, r.vendorName, r.sourceNumber, r.linkedInvoiceNumber, r.vendorReference, r.warehouseName]
        .some((v) => (v || '').toLowerCase().includes(q));
    });
  }, [rows, filter, search]);

  const counts = useMemo(() => ({
    drafts: rows.filter((r) => r.status === 'DRAFT').length,
    postedValue: rows.filter((r) => r.status === 'POSTED' || r.status === 'APPROVED')
      .reduce((s, r) => s + (Number(r.grandTotal) || 0), 0),
  }), [rows]);

  const newGrv = () => { setEditorState({ key: Date.now() }); setTab('editor'); };

  const handleSaved = (saved) => {
    setSelected(saved);
    setEditorState(null);
    setTab('detail');
    fetchRows();
  };

  const handlePrint = (grv) => {
    const profile = buildDocumentHeaderProfile({ company: company || {}, branches, branchId: grv.branchId });
    printGrv(grv, profile, currency);
  };

  const exportRows = () => filtered.map((r) => ({
    ...r,
    returnDate: formatDisplayDate(r.returnDate),
    settlementMode: r.settlementMode === 'DEBIT_NOTE' ? 'Debit note' : r.settlementMode === 'GRN_CLEARING' ? 'GRN clearing' : '',
  }));
  const exportMeta = () => ({ companyProfile: company, branch: activeBranch?.name || '' });
  const handleExportExcel = () => exportToExcel(exportRows(), EXPORT_COLUMNS, 'GRV_List', exportMeta());
  const handleExportPdf = () => exportToPDF(exportRows(), EXPORT_COLUMNS, 'Goods Return Vouchers (GRV)', 'GRV_List', exportMeta());

  const tabs = [
    { id: 'list', label: 'GRV List', icon: ClipboardList },
    { id: 'editor', label: editorState?.grv ? `Edit ${editorState.grv.grvNumber}` : 'Create GRV', icon: Plus },
    ...(selected ? [{ id: 'detail', label: selected.grvNumber, icon: Eye }] : []),
  ];

  return (
    <div className="min-h-screen bg-[#F7F7FA] font-sans text-slate-900 flex flex-col">
      <div className="bg-white border-b border-slate-200 px-4 md:px-6 py-5 sticky top-0 z-40 shadow-sm">
        <div className="flex flex-col xl:flex-row xl:items-start justify-between gap-4 mb-6">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm text-slate-500">
              <span>Vendors &amp; Purchases</span>
              <ChevronDown className="h-3 w-3 rotate-[-90deg]" />
              <span className="font-medium text-slate-900">GRV</span>
            </div>
            <div className="flex items-center gap-3 flex-wrap">
              <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
                <Undo2 className="text-[#F5C742]" size={28} /> Goods Return Voucher (GRV)
              </h1>
              {counts.drafts > 0 && <span className="bg-slate-100 text-slate-700 text-xs font-semibold px-2.5 py-0.5 rounded border border-slate-200">{counts.drafts} draft{counts.drafts === 1 ? '' : 's'}</span>}
            </div>
            <p className="text-sm text-slate-500">Return received goods to vendors — takes them out of stock and raises the debit note</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 w-full xl:w-auto">
            <button
              type="button"
              onClick={() => {
                if (tab === 'editor') {
                  if (!window.confirm('Any unsaved changes will be lost. Go back?')) return;
                  setEditorState(null);
                  setTab('list');
                } else if (tab === 'detail') setTab('list');
                else navigate(-1);
              }}
              className="flex-1 sm:flex-none h-8 px-3 border border-slate-300 rounded-md bg-white hover:bg-slate-50 text-slate-700 flex items-center justify-center gap-1.5 text-sm font-medium"
            >
              <ArrowLeft className="h-4 w-4" /> Back
            </button>
            <ExportDropdown onExportExcel={handleExportExcel} onExportPdf={handleExportPdf} />
            <button type="button" onClick={newGrv}
              className="flex-1 sm:flex-none h-8 px-4 rounded-md bg-[#F5C742] hover:bg-[#E5B732] text-slate-900 flex items-center justify-center gap-1.5 text-sm font-bold shadow-sm">
              <Plus className="h-4 w-4" /> New GRV
            </button>
          </div>
        </div>

        <div className="flex overflow-x-auto no-scrollbar gap-2 mb-4">
          {tabs.map((t) => {
            const Icon = t.icon;
            return (
              <button key={t.id} type="button"
                onClick={() => { if (t.id === 'editor' && !editorState) setEditorState({ key: Date.now() }); setTab(t.id); }}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium whitespace-nowrap ${tab === t.id ? 'bg-[#F5C742] text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-900 hover:bg-slate-50'}`}>
                <Icon className="h-4 w-4" /> {t.label}
              </button>
            );
          })}
        </div>

        {tab === 'list' && (
          <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
            {FILTERS.map(([v, l]) => (
              <button key={v || 'all'} type="button" onClick={() => setFilter(v)}
                className={`px-3 py-1 rounded-md text-xs font-medium whitespace-nowrap border ${filter === v ? 'bg-[#F5C742] text-slate-900 border-[#F5C742]' : 'bg-slate-50 text-slate-600 border-transparent hover:bg-slate-100'}`}>
                {l}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="p-4 md:p-6 space-y-4 flex-1">
        {tab === 'list' && (
          <div className="bg-white border border-slate-200 rounded-lg shadow-sm">
            <div className="px-4 md:px-6 py-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <FileText className="h-4 w-4 text-slate-500" />
                <h3 className="text-sm font-semibold text-slate-700">Goods Return Vouchers</h3>
                <span className="text-xs text-slate-400">· posted value <CurrencyAmount value={counts.postedValue} currency={currency} /></span>
              </div>
              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                  <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search GRV, vendor, GRN, invoice…"
                    aria-label="Search GRVs"
                    className="pl-9 pr-4 h-9 w-64 text-xs border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-[#F5C742]/50" />
                </div>
                <button type="button" onClick={fetchRows}
                  className="h-9 px-3 border border-slate-200 rounded-md bg-white hover:bg-slate-50 text-slate-600 flex items-center gap-1.5 text-xs font-medium">
                  <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} /> Refresh
                </button>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="bb-nowrap-table w-full text-xs text-left">
                <thead className="bg-[#F7F7FA] text-slate-500 font-medium border-b border-slate-200">
                  <tr>
                    <th className="px-3 py-3 text-center w-12">S.No.</th>
                    <th className="px-4 py-3">GRV No</th>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Vendor</th>
                    <th className="px-4 py-3">Against</th>
                    <th className="px-4 py-3">Warehouse</th>
                    <th className="px-4 py-3">Reason</th>
                    <th className="px-4 py-3 text-right">Qty</th>
                    <th className="px-4 py-3 text-right">Value</th>
                    <th className="px-4 py-3">Settlement</th>
                    <th className="px-4 py-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading && rows.length === 0 && (
                    <tr><td colSpan={11} className="py-10 text-center text-slate-400"><Loader2 className="inline animate-spin mr-2" size={14} />Loading…</td></tr>
                  )}
                  {!loading && filtered.length === 0 && (
                    <tr><td colSpan={11} className="py-16 text-center">
                      <Undo2 className="mx-auto h-8 w-8 text-slate-300 mb-2" />
                      <div className="text-sm text-slate-500 font-medium">No goods return vouchers{filter || search ? ' match' : ' yet'}</div>
                      {!filter && !search && <div className="text-xs text-slate-400 mt-1">Use “New GRV” to send damaged, wrong or excess goods back to a vendor.</div>}
                    </td></tr>
                  )}
                  {filtered.map((r, i) => (
                    <tr key={r.id} className="hover:bg-slate-50 cursor-pointer" onClick={() => openDetail(r.id)}>
                      <td className="px-3 py-3 text-center text-slate-400 font-mono">{i + 1}</td>
                      <td className="px-4 py-3 font-mono font-medium text-[#C99A12]">{r.grvNumber}</td>
                      <td className="px-4 py-3 text-slate-600">{formatDisplayDate(r.returnDate)}</td>
                      <td className="px-4 py-3 font-medium text-slate-900">{r.vendorName}</td>
                      <td className="px-4 py-3 text-slate-600 font-mono">{r.sourceNumber || '-'}</td>
                      <td className="px-4 py-3 text-slate-600">{r.warehouseName || '-'}</td>
                      <td className="px-4 py-3 text-slate-600">{r.reasonLabel || '-'}</td>
                      <td className="px-4 py-3 text-right">{Number(r.totalQuantity) || 0}</td>
                      <td className="px-4 py-3 text-right font-bold text-slate-900"><CurrencyAmount value={r.grandTotal} currency={currency} /></td>
                      <td className="px-4 py-3"><SettlementBadge mode={r.status === 'DRAFT' ? null : r.settlementMode} /></td>
                      <td className="px-4 py-3"><StatusBadge status={r.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'editor' && editorState && (
          <GrvEditor
            key={editorState.key}
            initialGrv={editorState.grv}
            initialSource={editorState.source}
            currency={currency}
            onSaved={handleSaved}
            onClose={() => { setEditorState(null); setTab(selected ? 'detail' : 'list'); }}
          />
        )}

        {tab === 'detail' && selected && (
          <GrvDetail
            grv={selected}
            currency={currency}
            onPrint={() => handlePrint(selected)}
            onEdit={() => { setEditorState({ grv: selected, key: Date.now() }); setTab('editor'); }}
            onChanged={(g) => { setSelected(g); fetchRows(); }}
          />
        )}
      </div>
    </div>
  );
}
