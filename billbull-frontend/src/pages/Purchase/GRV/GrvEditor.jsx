import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search, PackageCheck, FileText, AlertTriangle, Info, Save, Send, X, Loader2, RotateCcw, Hash, Layers,
  Warehouse as WarehouseIcon, Truck, ArrowLeft,
} from 'lucide-react';
import toast from 'react-hot-toast';
import CurrencyAmount from '@billbull/shared/components/CurrencyAmount';
import { formatDisplayDate } from '@billbull/shared/utils/dateUtils';
import {
  searchGrvSources, getGrvEligibility, createGrv, updateGrv, postGrv, getGrvReasons, getNextGrvNumber,
} from '../../../api/grvApi';
import { settlementLabel } from './grvPrint';

const errMsg = (e, fallback) => e?.response?.data?.message || e?.message || fallback;
const num = (v) => (v === '' || v === null || v === undefined ? 0 : Number(v));
const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const today = () => new Date().toISOString().slice(0, 10);

const inputCls = 'h-9 w-full px-3 text-sm border border-slate-200 rounded-md bg-white focus:outline-none focus:border-[#F5C742] focus:ring-2 focus:ring-[#F5C742]/20';
const labelCls = 'block text-[11px] font-semibold text-slate-500 uppercase tracking-wide mb-1';

// ---------------------------------------------------------------- source picker

function SourcePicker({ onPick, initialQuery = '' }) {
  const [type, setType] = useState('');
  const [query, setQuery] = useState(initialQuery);
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    const mine = ++seq.current;
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const rows = await searchGrvSources({ q: query.trim(), type });
        if (mine === seq.current) setResults(rows || []);
      } catch (e) {
        if (mine === seq.current) toast.error(errMsg(e, 'Could not search receipts'));
      } finally {
        if (mine === seq.current) setLoading(false);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [query, type]);

  return (
    <div className="bg-white border border-slate-200 rounded-lg shadow-sm">
      <div className="px-5 py-4 border-b border-slate-100">
        <h3 className="text-sm font-semibold text-slate-800 flex items-center gap-2">
          <Search size={15} className="text-slate-400" /> Step 1 — Find the receipt the goods came in on
        </h3>
        <p className="text-xs text-slate-500 mt-1">
          Goods can go back against a <b>posted GRN</b>, or a <b>posted purchase invoice</b> that received stock directly.
        </p>
        <div className="flex flex-col sm:flex-row gap-2 mt-3">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="GRN / invoice no, vendor, vendor invoice no, LPO…"
              className={`${inputCls} pl-9`}
              aria-label="Search receipts"
            />
          </div>
          <div className="flex gap-1 bg-slate-50 p-1 rounded-md border border-slate-200">
            {[['', 'All'], ['GRN', 'GRN'], ['PURCHASE_INVOICE', 'Purchase Invoice']].map(([v, l]) => (
              <button
                key={v || 'all'}
                type="button"
                onClick={() => setType(v)}
                className={`px-3 py-1 rounded text-xs font-medium ${type === v ? 'bg-[#F5C742] text-slate-900 shadow-sm' : 'text-slate-600 hover:bg-white'}`}
              >
                {l}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="max-h-[480px] overflow-y-auto divide-y divide-slate-100">
        {loading && results.length === 0 && (
          <div className="p-8 text-center text-slate-400 text-sm"><Loader2 className="animate-spin inline mr-2" size={16} />Searching…</div>
        )}
        {!loading && results.length === 0 && (
          <div className="p-8 text-center text-slate-400 text-sm">No posted receipts match.</div>
        )}
        {results.map((r) => (
          <button
            key={`${r.sourceType}-${r.sourceId}`}
            type="button"
            onClick={() => onPick(r)}
            className="w-full text-left px-5 py-3 hover:bg-[#FFF8E7] transition-colors flex items-center gap-4"
          >
            <div className={`w-9 h-9 rounded-md flex items-center justify-center shrink-0 ${r.sourceType === 'GRN' ? 'bg-blue-50 text-blue-600' : 'bg-violet-50 text-violet-600'}`}>
              {r.sourceType === 'GRN' ? <PackageCheck size={18} /> : <FileText size={18} />}
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-mono font-semibold text-sm text-slate-800">{r.sourceNumber}</span>
                <span className="text-[10px] px-1.5 py-0.5 rounded border bg-slate-50 text-slate-600 border-slate-200">
                  {r.sourceType === 'GRN' ? 'GRN' : 'Purchase Invoice'}
                </span>
                {r.invoiced
                  ? <span className="text-[10px] px-1.5 py-0.5 rounded border bg-emerald-50 text-emerald-700 border-emerald-200">Invoiced{r.sourceType === 'GRN' && r.invoiceNumber ? ` · ${r.invoiceNumber}` : ''}</span>
                  : <span className="text-[10px] px-1.5 py-0.5 rounded border bg-amber-50 text-amber-700 border-amber-200">Not invoiced</span>}
              </div>
              <div className="text-xs text-slate-500 mt-0.5 truncate">
                {r.vendorName} · {formatDisplayDate(r.sourceDate)}
                {r.warehouseName ? ` · ${r.warehouseName}` : ''}
                {r.vendorInvoiceNo ? ` · Vendor inv ${r.vendorInvoiceNo}` : ''}
                {r.lpoNumber ? ` · ${r.lpoNumber}` : ''}
              </div>
            </div>
            <div className="text-right shrink-0">
              <div className="text-sm font-semibold text-slate-800">{(Number(r.value) || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}</div>
              <div className="text-[11px] text-slate-400">{r.lineCount} line{r.lineCount === 1 ? '' : 's'}</div>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- tracking pickers

function SerialPicker({ line, selected, needed, onChange }) {
  const toggle = (sn) => {
    if (selected.includes(sn)) onChange(selected.filter((s) => s !== sn));
    else if (selected.length < needed) onChange([...selected, sn]);
    else toast.error(`Only ${needed} serial${needed === 1 ? '' : 's'} needed for this quantity`);
  };
  if (!line.availableSerials?.length) {
    return <div className="text-[11px] text-rose-600">No serials from this receipt are still in stock.</div>;
  }
  return (
    <div>
      <div className="text-[11px] text-slate-500 mb-1 flex items-center gap-1">
        <Hash size={11} /> Select serials — {selected.length}/{needed}
      </div>
      <div className="flex flex-wrap gap-1">
        {line.availableSerials.map((s) => {
          const on = selected.includes(s.serialNumber);
          return (
            <button
              key={s.serialNumber}
              type="button"
              onClick={() => toggle(s.serialNumber)}
              title={s.binCode ? `Bin ${s.binCode}` : undefined}
              className={`px-2 py-0.5 rounded border text-[11px] font-mono ${on ? 'bg-[#F5C742] border-[#E5B732] text-slate-900' : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300'}`}
            >
              {s.serialNumber}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function BatchPicker({ line, selected, onChange }) {
  if (!line.availableBatches?.length) {
    return <div className="text-[11px] text-rose-600">No batches from this receipt are still in stock.</div>;
  }
  const toggle = (b) => onChange(selected.includes(b) ? selected.filter((x) => x !== b) : [...selected, b]);
  return (
    <div>
      <div className="text-[11px] text-slate-500 mb-1 flex items-center gap-1">
        <Layers size={11} /> Batches to take first (optional — otherwise earliest expiry first)
      </div>
      <div className="flex flex-wrap gap-1">
        {line.availableBatches.map((b) => {
          const on = selected.includes(b.batchNumber);
          return (
            <button
              key={`${b.batchNumber}-${b.binId}`}
              type="button"
              onClick={() => toggle(b.batchNumber)}
              className={`px-2 py-0.5 rounded border text-[11px] ${on ? 'bg-[#F5C742] border-[#E5B732] text-slate-900' : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300'}`}
            >
              <span className="font-mono">{b.batchNumber}</span>
              {b.expiryDate ? ` · exp ${formatDisplayDate(b.expiryDate)}` : ''} · {Number(b.quantity)}
              {b.binCode ? ` · ${b.binCode}` : ''}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- editor

export default function GrvEditor({ initialGrv, initialSource, currency, onSaved, onClose }) {
  const editing = Boolean(initialGrv?.id);
  const [eligibility, setEligibility] = useState(null);
  const [loadingSource, setLoadingSource] = useState(false);
  const [reasons, setReasons] = useState([]);
  const [nextNumber, setNextNumber] = useState('');
  const [saving, setSaving] = useState(false);
  const [header, setHeader] = useState(() => ({
    returnDate: initialGrv?.returnDate || today(),
    reasonCode: initialGrv?.reasonCode || '',
    reason: initialGrv?.reason || '',
    vendorReference: initialGrv?.vendorReference || '',
    vehicleNo: initialGrv?.vehicleNo || '',
    driverName: initialGrv?.driverName || '',
    notes: initialGrv?.notes || '',
  }));
  // sourceLineId -> { quantity, unitCost, reasonCode, remarks, serialNumbers, batchNumbers }
  const [entries, setEntries] = useState({});

  useEffect(() => {
    getGrvReasons().then(setReasons).catch(() => setReasons([]));
    if (!editing) getNextGrvNumber().then((n) => setNextNumber(n || '')).catch(() => {});
  }, [editing]);

  const loadSource = async (sourceType, sourceId) => {
    setLoadingSource(true);
    try {
      const data = await getGrvEligibility(sourceType, sourceId, initialGrv?.id);
      setEligibility(data);
      if (editing) {
        const pre = {};
        (initialGrv.lines || []).forEach((l) => {
          pre[l.sourceLineId] = {
            quantity: String(Number(l.quantity) || ''),
            unitCost: l.unitCost != null ? String(Number(l.unitCost)) : '',
            reasonCode: l.reasonCode || '',
            remarks: l.remarks || '',
            serialNumbers: l.serialNumbers || [],
            batchNumbers: l.batchNumbers || [],
          };
        });
        setEntries(pre);
      } else {
        setEntries({});
      }
    } catch (e) {
      toast.error(errMsg(e, 'Could not load the receipt'));
    } finally {
      setLoadingSource(false);
    }
  };

  useEffect(() => {
    if (editing) loadSource(initialGrv.sourceType, initialGrv.sourceId);
    else if (initialSource?.sourceType && initialSource?.sourceId) loadSource(initialSource.sourceType, initialSource.sourceId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setEntry = (id, patch) => setEntries((prev) => ({ ...prev, [id]: { ...(prev[id] || {}), ...patch } }));

  const lines = useMemo(() => eligibility?.lines || [], [eligibility]);

  const computed = useMemo(() => {
    let sub = 0; let tax = 0; let count = 0; const problems = {};
    lines.forEach((l) => {
      const e = entries[l.sourceLineId];
      const q = num(e?.quantity);
      if (!e || q <= 0) return;
      count += 1;
      const price = e.unitCost === '' || e.unitCost === undefined ? Number(l.unitCost) || 0 : num(e.unitCost);
      const lineTotal = round2(price * q);
      const lineTax = round2(lineTotal * (Number(l.taxRate) || 0) / 100);
      sub += lineTotal; tax += lineTax;
      if (!Number.isInteger(q)) problems[l.sourceLineId] = 'Whole numbers only';
      else if (q > Number(l.returnableQty)) problems[l.sourceLineId] = `Max ${Number(l.returnableQty)}`;
      else if (l.serialTracked) {
        const needed = Math.round(q * (Number(l.conversion) || 1));
        if ((e.serialNumbers || []).length !== needed) problems[l.sourceLineId] = `Select ${needed} serial${needed === 1 ? '' : 's'}`;
      }
    });
    return { sub: round2(sub), tax: round2(tax), total: round2(sub + tax), count, problems };
  }, [lines, entries]);

  const returnAll = () => {
    const next = { ...entries };
    lines.forEach((l) => {
      if (Number(l.returnableQty) > 0 && !l.serialTracked) {
        next[l.sourceLineId] = { ...(next[l.sourceLineId] || {}), quantity: String(Number(l.returnableQty)) };
      }
    });
    setEntries(next);
  };

  const buildPayload = () => ({
    sourceType: eligibility.sourceType,
    sourceId: eligibility.sourceId,
    returnDate: header.returnDate || null,
    reasonCode: header.reasonCode || null,
    reason: header.reason,
    notes: header.notes,
    vendorReference: header.vendorReference,
    vehicleNo: header.vehicleNo,
    driverName: header.driverName,
    lines: lines
      .filter((l) => num(entries[l.sourceLineId]?.quantity) > 0)
      .map((l) => {
        const e = entries[l.sourceLineId];
        return {
          sourceLineId: l.sourceLineId,
          quantity: num(e.quantity),
          unitCost: e.unitCost === '' || e.unitCost === undefined ? null : num(e.unitCost),
          reasonCode: e.reasonCode || null,
          remarks: e.remarks || null,
          serialNumbers: l.serialTracked ? (e.serialNumbers || []) : [],
          batchNumbers: l.lotTracked ? (e.batchNumbers || []) : [],
        };
      }),
  });

  const save = async (andPost) => {
    if (!eligibility) return;
    if (computed.count === 0) { toast.error('Enter a return quantity on at least one line'); return; }
    if (Object.keys(computed.problems).length) { toast.error('Fix the highlighted lines first'); return; }
    if (andPost && !window.confirm(
      `Post this GRV now?\n\nThe goods will be taken out of ${eligibility.warehouseName || 'the warehouse'} and `
      + (eligibility.settlementMode === 'DEBIT_NOTE'
        ? `a debit note of ${computed.total.toFixed(2)} will reduce what is owed to ${eligibility.vendorName}.`
        : `the GRN accrual will be reduced by ${computed.total.toFixed(2)}.`)
      + '\nThis cannot be edited afterwards (only reversed).',
    )) return;
    setSaving(true);
    try {
      let saved = editing ? await updateGrv(initialGrv.id, buildPayload()) : await createGrv(buildPayload());
      if (andPost) {
        try {
          saved = await postGrv(saved.id);
          toast.success(`${saved.grvNumber} posted`);
        } catch (e) {
          toast.error(`Saved as draft, but posting failed: ${errMsg(e, 'error')}`, { duration: 7000 });
        }
      } else {
        toast.success(`${saved.grvNumber} saved as draft`);
      }
      onSaved?.(saved);
    } catch (e) {
      toast.error(errMsg(e, 'Could not save the GRV'), { duration: 6000 });
    } finally {
      setSaving(false);
    }
  };

  if (!eligibility) {
    return loadingSource
      ? <div className="bg-white border border-slate-200 rounded-lg p-12 text-center text-slate-400"><Loader2 className="animate-spin inline mr-2" />Loading receipt…</div>
      : <SourcePicker onPick={(r) => loadSource(r.sourceType, r.sourceId)} />;
  }

  return (
    <div className="space-y-4 pb-4">
      {/* Source summary */}
      <div className="bg-white border border-slate-200 rounded-lg shadow-sm p-5">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div>
            <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
              {editing ? `Editing ${initialGrv.grvNumber}` : `New GRV${nextNumber ? ` · ${nextNumber}` : ''}`} — returning against
            </div>
            <div className="flex items-center gap-2 mt-1 flex-wrap">
              {eligibility.sourceType === 'GRN' ? <PackageCheck size={18} className="text-blue-600" /> : <FileText size={18} className="text-violet-600" />}
              <span className="font-mono font-bold text-lg text-slate-900">{eligibility.sourceNumber}</span>
              <span className="text-sm text-slate-500">· {formatDisplayDate(eligibility.sourceDate)}</span>
            </div>
            <div className="text-sm text-slate-700 mt-1 font-medium">{eligibility.vendorName}</div>
            <div className="text-xs text-slate-500 mt-0.5 flex items-center gap-3 flex-wrap">
              <span className="inline-flex items-center gap-1"><WarehouseIcon size={12} /> {eligibility.warehouseName || '-'}</span>
              {eligibility.branchName && <span>Branch: {eligibility.branchName}</span>}
              {eligibility.vendorInvoiceNo && <span>Vendor inv: {eligibility.vendorInvoiceNo}</span>}
            </div>
          </div>
          <div className={`rounded-lg border px-4 py-3 max-w-md ${eligibility.settlementMode === 'DEBIT_NOTE' ? 'bg-emerald-50 border-emerald-200' : 'bg-amber-50 border-amber-200'}`}>
            <div className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
              <Info size={13} /> Settles as: {settlementLabel(eligibility.settlementMode)}
            </div>
            <div className="text-[11px] text-slate-600 mt-1">
              {eligibility.settlementMode === 'DEBIT_NOTE'
                ? `Goods were invoiced${eligibility.linkedInvoiceNumber ? ` on ${eligibility.linkedInvoiceNumber}` : ''}. Posting debits Accounts Payable, so ${eligibility.vendorName} owes this value back.`
                : 'This GRN has not been invoiced yet. Posting reduces the GRN accrual, and the invoice drafted from this GRN will leave the returned goods out.'}
            </div>
          </div>
          {!editing && (
            <button type="button" onClick={() => { setEligibility(null); setEntries({}); }}
              className="h-8 px-3 border border-slate-300 rounded-md bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium flex items-center gap-1.5 shrink-0">
              <ArrowLeft size={14} /> Change receipt
            </button>
          )}
        </div>
        {(eligibility.warnings || []).map((w) => (
          <div key={w} className="mt-3 text-xs bg-amber-50 border border-amber-200 text-amber-800 rounded-md px-3 py-2 flex gap-2">
            <AlertTriangle size={14} className="shrink-0 mt-0.5" /> {w}
          </div>
        ))}
        {!eligibility.eligible && (
          <div className="mt-3 text-xs bg-rose-50 border border-rose-200 text-rose-700 rounded-md px-3 py-2 flex gap-2">
            <AlertTriangle size={14} className="shrink-0 mt-0.5" /> {eligibility.ineligibleReason}
          </div>
        )}
      </div>

      {/* Header fields */}
      <div className="bg-white border border-slate-200 rounded-lg shadow-sm p-5 grid grid-cols-1 md:grid-cols-3 gap-4">
        <div>
          <label className={labelCls} htmlFor="grv-date">Return date</label>
          <input id="grv-date" type="date" className={inputCls} value={header.returnDate}
            min={eligibility.sourceDate || undefined}
            onChange={(e) => setHeader({ ...header, returnDate: e.target.value })} />
        </div>
        <div>
          <label className={labelCls} htmlFor="grv-reason">Return reason</label>
          <select id="grv-reason" className={inputCls} value={header.reasonCode}
            onChange={(e) => setHeader({ ...header, reasonCode: e.target.value })}>
            <option value="">Select reason…</option>
            {reasons.map((r) => <option key={r.code} value={r.code}>{r.label}</option>)}
          </select>
        </div>
        <div>
          <label className={labelCls} htmlFor="grv-ref">Vendor RMA / reference</label>
          <input id="grv-ref" className={inputCls} value={header.vendorReference} placeholder="Vendor return authorisation no."
            onChange={(e) => setHeader({ ...header, vendorReference: e.target.value })} />
        </div>
        <div className="md:col-span-3">
          <label className={labelCls} htmlFor="grv-narr">Reason details</label>
          <input id="grv-narr" className={inputCls} value={header.reason} placeholder="What is wrong with the goods"
            onChange={(e) => setHeader({ ...header, reason: e.target.value })} />
        </div>
        <div>
          <label className={labelCls} htmlFor="grv-vehicle"><Truck size={11} className="inline mr-1" />Vehicle no</label>
          <input id="grv-vehicle" className={inputCls} value={header.vehicleNo}
            onChange={(e) => setHeader({ ...header, vehicleNo: e.target.value })} />
        </div>
        <div>
          <label className={labelCls} htmlFor="grv-driver">Driver / collected by</label>
          <input id="grv-driver" className={inputCls} value={header.driverName}
            onChange={(e) => setHeader({ ...header, driverName: e.target.value })} />
        </div>
        <div>
          <label className={labelCls} htmlFor="grv-notes">Notes</label>
          <input id="grv-notes" className={inputCls} value={header.notes}
            onChange={(e) => setHeader({ ...header, notes: e.target.value })} />
        </div>
      </div>

      {/* Lines */}
      <div className="bg-white border border-slate-200 rounded-lg shadow-sm overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-100 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-800">Step 2 — Quantities going back</h3>
          <button type="button" onClick={returnAll}
            className="h-8 px-3 border border-slate-200 rounded-md bg-white hover:bg-slate-50 text-slate-600 text-xs font-medium flex items-center gap-1.5">
            <RotateCcw size={13} /> Return everything returnable
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-[#F7F7FA] text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-3 py-2 text-left">Item</th>
                <th className="px-3 py-2 text-right">Received</th>
                <th className="px-3 py-2 text-right">Returned</th>
                <th className="px-3 py-2 text-right">Returnable</th>
                <th className="px-3 py-2 text-right" title="Base units on hand in the source warehouse">On hand</th>
                <th className="px-3 py-2 text-right w-24">Return qty</th>
                <th className="px-3 py-2 text-right w-28">Unit price</th>
                <th className="px-3 py-2 text-right">VAT</th>
                <th className="px-3 py-2 text-right">Total</th>
                <th className="px-3 py-2 text-left w-40">Reason</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {lines.map((l) => {
                const e = entries[l.sourceLineId] || {};
                const q = num(e.quantity);
                const price = e.unitCost === '' || e.unitCost === undefined ? Number(l.unitCost) || 0 : num(e.unitCost);
                const lineTotal = round2(price * q);
                const lineTax = round2(lineTotal * (Number(l.taxRate) || 0) / 100);
                const problem = computed.problems[l.sourceLineId];
                const disabled = Number(l.returnableQty) <= 0;
                return (
                  <React.Fragment key={l.sourceLineId}>
                    <tr className={disabled ? 'bg-slate-50/60 text-slate-400' : ''}>
                      <td className="px-3 py-2">
                        <div className="font-medium text-slate-800">{l.itemName}</div>
                        <div className="text-[11px] text-slate-400 font-mono">
                          {l.itemCode} · {l.uom || 'unit'}
                          {l.serialTracked && <span className="ml-1 text-violet-600">· serial</span>}
                          {l.lotTracked && <span className="ml-1 text-teal-600">· batch</span>}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-right">{Number(l.receivedQty)}</td>
                      <td className="px-3 py-2 text-right">
                        {Number(l.returnedQty)}
                        {Number(l.pendingQty) > 0 && <div className="text-[10px] text-amber-600">+{Number(l.pendingQty)} on drafts</div>}
                      </td>
                      <td className="px-3 py-2 text-right font-semibold">{Number(l.returnableQty)}</td>
                      <td className="px-3 py-2 text-right text-slate-500">{Number(l.onHandBase)}</td>
                      <td className="px-3 py-2">
                        <input
                          type="number" min="0" step="1" inputMode="numeric" disabled={disabled}
                          aria-label={`Return quantity for ${l.itemCode}`}
                          value={e.quantity ?? ''}
                          onChange={(ev) => setEntry(l.sourceLineId, { quantity: ev.target.value })}
                          className={`h-8 w-20 px-2 text-right border rounded-md text-xs focus:outline-none focus:ring-2 focus:ring-[#F5C742]/30 ${problem ? 'border-rose-400 bg-rose-50' : 'border-slate-200'}`}
                        />
                        {problem && <div className="text-[10px] text-rose-600 mt-0.5 text-right">{problem}</div>}
                      </td>
                      <td className="px-3 py-2">
                        <input
                          type="number" min="0" step="0.01" disabled={disabled}
                          aria-label={`Unit price for ${l.itemCode}`}
                          value={e.unitCost ?? ''}
                          placeholder={Number(l.unitCost).toFixed(2)}
                          onChange={(ev) => setEntry(l.sourceLineId, { unitCost: ev.target.value })}
                          className="h-8 w-24 px-2 text-right border border-slate-200 rounded-md text-xs focus:outline-none focus:ring-2 focus:ring-[#F5C742]/30"
                        />
                      </td>
                      <td className="px-3 py-2 text-right">{Number(l.taxRate)}%{q > 0 && <div className="text-[10px] text-slate-400">{lineTax.toFixed(2)}</div>}</td>
                      <td className="px-3 py-2 text-right font-semibold text-slate-800">{q > 0 ? (lineTotal + lineTax).toFixed(2) : '-'}</td>
                      <td className="px-3 py-2">
                        <select
                          disabled={disabled}
                          aria-label={`Reason for ${l.itemCode}`}
                          value={e.reasonCode || ''}
                          onChange={(ev) => setEntry(l.sourceLineId, { reasonCode: ev.target.value })}
                          className="h-8 w-full px-2 border border-slate-200 rounded-md text-xs bg-white"
                        >
                          <option value="">Same as header</option>
                          {reasons.map((r) => <option key={r.code} value={r.code}>{r.label}</option>)}
                        </select>
                      </td>
                    </tr>
                    {q > 0 && (l.serialTracked || l.lotTracked) && (
                      <tr className="bg-[#FFFDF6]">
                        <td colSpan={10} className="px-3 py-2">
                          {l.serialTracked
                            ? <SerialPicker line={l} selected={e.serialNumbers || []}
                                needed={Math.round(q * (Number(l.conversion) || 1))}
                                onChange={(s) => setEntry(l.sourceLineId, { serialNumbers: s })} />
                            : <BatchPicker line={l} selected={e.batchNumbers || []}
                                onChange={(b) => setEntry(l.sourceLineId, { batchNumbers: b })} />}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Sticky footer */}
      <div className="sticky bottom-0 z-30 bg-white/95 backdrop-blur border border-slate-200 rounded-lg px-4 md:px-5 py-3 flex flex-col sm:flex-row items-center justify-between gap-3 shadow-[0_-4px_12px_rgba(0,0,0,0.06)]">
        <div className="flex items-center gap-5 text-sm">
          <span className="text-slate-500">{computed.count} line{computed.count === 1 ? '' : 's'}</span>
          <span className="text-slate-500">Subtotal <CurrencyAmount value={computed.sub} currency={currency} className="font-medium text-slate-700" /></span>
          <span className="text-slate-500">VAT <CurrencyAmount value={computed.tax} currency={currency} className="font-medium text-slate-700" /></span>
          <span className="text-slate-800 font-semibold">Total <CurrencyAmount value={computed.total} currency={currency} className="font-bold" /></span>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={onClose} disabled={saving}
            className="h-9 px-4 border border-slate-300 rounded-md bg-white hover:bg-slate-50 text-slate-700 text-sm font-medium flex items-center gap-1.5">
            <X size={15} /> Close
          </button>
          <button type="button" onClick={() => save(false)} disabled={saving || (!eligibility.eligible && !editing)}
            className="h-9 px-4 border border-slate-300 rounded-md bg-white hover:bg-slate-50 text-slate-800 text-sm font-semibold flex items-center gap-1.5 disabled:opacity-50">
            {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />} Save draft
          </button>
          <button type="button" onClick={() => save(true)} disabled={saving || (!eligibility.eligible && !editing)}
            className="h-9 px-4 rounded-md bg-[#F5C742] hover:bg-[#E5B732] text-slate-900 text-sm font-bold shadow-sm flex items-center gap-1.5 disabled:opacity-50">
            <Send size={15} /> Save &amp; post
          </button>
        </div>
      </div>
    </div>
  );
}
