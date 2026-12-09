import React, { useEffect, useMemo, useRef, useState } from 'react';
import { X, Landmark, Banknote, FileText, CreditCard, Trash2, CheckCircle2, AlertCircle, Loader2, Wallet } from 'lucide-react';
import api from '@billbull/shared/api/axiosConfig';
import CurrencyAmount from '@billbull/shared/components/CurrencyAmount';
import { recordPayment } from '../../../api/purchaseInvoiceApi';

// Vendor payment against a POSTED purchase invoice. Modelled on the POS
// checkout: pick a method tile (or press its key) to add a payment line for
// whatever is still unallocated, split across methods, pay part now.
// Each line posts through POST /api/purchase-invoices/{id}/payment, which mints
// a real Payment Voucher; the voucher numbers are shown once recording ends.

const MODES = [
  { value: 'BANK_TRANSFER', label: 'Bank Transfer', key: 'B', Icon: Landmark, tone: 'blue' },
  { value: 'CASH', label: 'Cash', key: 'C', Icon: Banknote, tone: 'emerald' },
  { value: 'CHEQUE', label: 'Cheque', key: 'Q', Icon: FileText, tone: 'violet' },
  { value: 'CARD', label: 'Card', key: 'D', Icon: CreditCard, tone: 'sky' },
];
const MODE_BY_VALUE = Object.fromEntries(MODES.map(m => [m.value, m]));
const TONES = {
  blue: { tile: 'border-blue-200 hover:border-blue-400 hover:bg-blue-50/60', icon: 'bg-blue-50 text-blue-600', text: 'text-blue-700', key: 'bg-blue-100 text-blue-700' },
  emerald: { tile: 'border-emerald-200 hover:border-emerald-400 hover:bg-emerald-50/60', icon: 'bg-emerald-50 text-emerald-600', text: 'text-emerald-700', key: 'bg-emerald-100 text-emerald-700' },
  violet: { tile: 'border-violet-200 hover:border-violet-400 hover:bg-violet-50/60', icon: 'bg-violet-50 text-violet-600', text: 'text-violet-700', key: 'bg-violet-100 text-violet-700' },
  sky: { tile: 'border-sky-200 hover:border-sky-400 hover:bg-sky-50/60', icon: 'bg-sky-50 text-sky-600', text: 'text-sky-700', key: 'bg-sky-100 text-sky-700' },
};
const needsBank = (mode) => mode !== 'CASH';
const todayIso = () => new Date().toISOString().slice(0, 10);
const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
let lineSeq = 0;

const inputCls = 'w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 bg-white outline-none focus:border-[#F5C742] focus:ring-2 focus:ring-[#F5C742]/40';

const PurchasePaymentModal = ({ invoice, onClose, onRecorded }) => {
  const outstanding = round2(invoice?.outstanding);
  const total = round2(invoice?.total);
  const paidBefore = round2(invoice?.amountPaid ?? Math.max(total - outstanding, 0));

  const [lines, setLines] = useState([]);
  const [bankAccounts, setBankAccounts] = useState([]);
  const [banksLoading, setBanksLoading] = useState(true);
  const [phase, setPhase] = useState('input'); // input | saving | done
  const [error, setError] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const [vouchers, setVouchers] = useState([]);
  const amountRefs = useRef({});

  useEffect(() => {
    let alive = true;
    api.get('/api/ledger/accounts/bank-accounts')
      .then(r => { if (alive) setBankAccounts(r.data || []); })
      .catch(() => { if (alive) setBankAccounts([]); })
      .finally(() => { if (alive) setBanksLoading(false); });
    return () => { alive = false; };
  }, []);

  const allocated = useMemo(() => round2(lines.reduce((s, l) => s + (Number(l.amount) || 0), 0)), [lines]);
  const remaining = round2(outstanding - allocated);
  const overAllocated = remaining < -0.004;
  const progress = outstanding > 0 ? Math.min(allocated / outstanding, 1) * 100 : 0;

  const lineIssue = (l) => {
    if (!(Number(l.amount) > 0)) return 'Enter an amount';
    if (needsBank(l.mode) && !l.bankAccount) return 'Select a bank account';
    if (l.mode === 'CHEQUE' && !l.chequeDate) return 'Enter the cheque date';
    return '';
  };
  const pendingLines = lines.filter(l => !l.recorded);
  const firstIssue = pendingLines.map(lineIssue).find(Boolean) || '';
  const canSubmit = phase === 'input' && pendingLines.length > 0 && !overAllocated && !firstIssue;

  const addLine = (mode) => {
    if (phase !== 'input') return;
    setError('');
    const amt = remaining > 0.004 ? remaining : 0;
    // A single untouched line just switches method, like re-picking a tile.
    if (amt === 0 && pendingLines.length === 1 && lines.length === 1) {
      setLines(prev => prev.map(l => ({ ...l, mode, bankAccount: needsBank(mode) ? l.bankAccount : '' })));
      return;
    }
    const id = ++lineSeq;
    setLines(prev => [...prev, { id, mode, amount: amt ? amt.toFixed(2) : '', bankAccount: '', reference: '', chequeDate: todayIso(), recorded: false }]);
    setTimeout(() => amountRefs.current[id]?.focus(), 30);
  };

  const patchLine = (id, patch) => setLines(prev => prev.map(l => (l.id === id ? { ...l, ...patch } : l)));
  const removeLine = (id) => setLines(prev => prev.filter(l => l.id !== id));

  // Keyboard: method keys when not typing, Esc closes.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape' && phase !== 'saving') { e.preventDefault(); onClose(); return; }
      const tag = (e.target?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'select' || tag === 'textarea' || e.ctrlKey || e.metaKey || e.altKey) return;
      const m = MODES.find(x => x.key.toLowerCase() === e.key.toLowerCase());
      if (m) { e.preventDefault(); addLine(m.value); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const handleSubmit = async () => {
    if (!canSubmit) { setShowErrors(true); return; }
    setPhase('saving');
    setError('');
    const knownIds = new Set((invoice.payments || []).map(p => p.id));
    const minted = [...vouchers];
    let anyRecorded = false;
    for (const line of lines) {
      if (line.recorded) continue;
      patchLine(line.id, { saving: true });
      try {
        const res = await recordPayment(
          invoice.dbId,
          round2(line.amount).toFixed(2),
          line.mode,
          needsBank(line.mode) ? line.bankAccount : null,
          line.mode === 'CHEQUE' ? line.chequeDate : null,
          line.reference,
        );
        anyRecorded = true;
        (res?.payments || []).forEach(p => {
          if (p?.id != null && !knownIds.has(p.id)) { knownIds.add(p.id); minted.push(p); }
        });
        patchLine(line.id, { saving: false, recorded: true });
      } catch (err) {
        patchLine(line.id, { saving: false });
        const msg = err?.response?.data?.message || err?.message || 'Unknown error';
        setError(`${MODE_BY_VALUE[line.mode]?.label || line.mode} payment of ${round2(line.amount).toFixed(2)} failed: ${msg}`);
        setVouchers(minted);
        if (anyRecorded) onRecorded?.();
        setPhase('input');
        return;
      }
    }
    setVouchers(minted);
    onRecorded?.();
    setPhase('done');
  };

  if (!invoice) return null;

  const recordedTotal = round2(lines.filter(l => l.recorded).reduce((s, l) => s + (Number(l.amount) || 0), 0));
  const paidNow = phase === 'done' ? recordedTotal : allocated;
  const balanceAfter = round2(Math.max(outstanding - paidNow, 0));

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="bg-white rounded-xl shadow-2xl w-[720px] max-w-[96vw] max-h-[94vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="px-6 py-4 bg-[#F5C742] flex items-center justify-between">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-lg bg-slate-900 text-[#F5C742] flex items-center justify-center shrink-0">
              <Wallet size={20} />
            </div>
            <div className="min-w-0">
              <h3 className="text-lg font-bold text-slate-900 leading-tight">Vendor Payment</h3>
              <p className="text-xs text-slate-800/80 truncate">
                {invoice.id}{invoice.vendor ? <> · <strong>{invoice.vendor}</strong></> : null}
                {invoice.vendorInvoiceNo ? <> · Vendor inv. {invoice.vendorInvoiceNo}</> : null}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-4">
            <div className="text-right">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-800/70">Outstanding</p>
              <CurrencyAmount value={outstanding} className="text-2xl font-extrabold text-slate-900" />
            </div>
            <button
              onClick={onClose}
              disabled={phase === 'saving'}
              className="w-9 h-9 rounded-lg bg-black/10 hover:bg-black/20 flex items-center justify-center text-slate-900 disabled:opacity-40"
              aria-label="Close"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4 bg-slate-50/60">
          {/* Summary */}
          <div className="grid grid-cols-3 gap-3">
            <div className="rounded-lg border border-slate-200 bg-white px-4 py-3">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Invoice Total</p>
              <CurrencyAmount value={total} className="text-base font-bold text-slate-800" />
            </div>
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3">
              <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-600">Paid {phase === 'done' ? '' : 'incl. this'}</p>
              <CurrencyAmount value={round2(paidBefore + paidNow)} className="text-base font-bold text-emerald-700" />
            </div>
            <div className="rounded-lg border border-orange-200 bg-orange-50 px-4 py-3">
              <p className="text-[10px] font-bold uppercase tracking-wider text-orange-600">Balance After</p>
              <CurrencyAmount value={balanceAfter} className="text-base font-bold text-orange-700" />
            </div>
          </div>

          {phase === 'done' ? (
            <div className="space-y-4">
              <div className="flex items-center gap-3 px-4 py-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800">
                <CheckCircle2 size={22} className="text-emerald-500 shrink-0" />
                <div className="text-sm">
                  <p className="font-bold">Payment recorded</p>
                  <p className="text-xs text-emerald-700">
                    {balanceAfter <= 0.004 ? 'The invoice is now fully paid.' : 'The invoice is partially paid; the balance stays outstanding.'}
                  </p>
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white divide-y divide-slate-100">
                <div className="px-4 py-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Payment Voucher{vouchers.length === 1 ? '' : 's'}
                </div>
                {vouchers.length === 0 && (
                  <div className="px-4 py-3 text-sm text-slate-500">Recorded. The voucher numbers are in Vendor Payments.</div>
                )}
                {vouchers.map(v => (
                  <div key={v.id} className="px-4 py-3 flex items-center justify-between">
                    <div>
                      <p className="text-sm font-bold text-slate-800 tracking-wide">{v.voucherNumber || `PV #${v.id}`}</p>
                      <p className="text-[11px] text-slate-500">
                        {MODE_BY_VALUE[v.paymentMode]?.label || v.paymentMode}
                        {v.bankAccount ? ` · ${v.bankAccount}` : ''}
                        {v.status ? ` · ${String(v.status).replace(/_/g, ' ')}` : ''}
                      </p>
                    </div>
                    <CurrencyAmount value={v.paidAmount} className="text-sm font-bold text-slate-800" />
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <>
              {/* Method tiles */}
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="flex items-center justify-between mb-3">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Add Payment</p>
                  <p className="text-[11px] text-slate-400">Press the highlighted key</p>
                </div>
                <div className="grid grid-cols-4 gap-3">
                  {MODES.map(({ value, label, key, Icon, tone }) => {
                    const t = TONES[tone];
                    return (
                      <button
                        key={value}
                        type="button"
                        onClick={() => addLine(value)}
                        disabled={phase !== 'input'}
                        className={`relative flex flex-col items-center gap-2 py-4 rounded-xl border-2 bg-white transition-all active:scale-[0.98] disabled:opacity-50 ${t.tile}`}
                      >
                        <span className={`absolute top-1.5 right-1.5 text-[10px] font-bold w-4 h-4 rounded flex items-center justify-center ${t.key}`}>{key}</span>
                        <span className={`w-9 h-9 rounded-lg flex items-center justify-center ${t.icon}`}><Icon size={18} /></span>
                        <span className={`text-sm font-semibold ${t.text}`}>{label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Allocation */}
              <div className={`rounded-xl border-2 p-4 ${overAllocated ? 'border-red-300 bg-red-50' : remaining <= 0.004 && allocated > 0 ? 'border-emerald-300 bg-emerald-50/60' : 'border-[#F5C742] bg-[#FFF8E7]'}`}>
                <div className="flex items-end justify-between">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      {overAllocated ? 'Over-allocated by' : 'Remaining to allocate'}
                    </p>
                    <CurrencyAmount value={Math.abs(remaining)} className={`text-3xl font-extrabold ${overAllocated ? 'text-red-600' : 'text-slate-900'}`} />
                  </div>
                  <p className="text-sm text-slate-500">
                    <span className="font-bold text-slate-800">{allocated.toFixed(2)}</span> / {outstanding.toFixed(2)}
                  </p>
                </div>
                <div className="mt-3 h-1.5 rounded-full bg-black/5 overflow-hidden">
                  <div className={`h-full transition-all ${overAllocated ? 'bg-red-500' : 'bg-emerald-500'}`} style={{ width: `${overAllocated ? 100 : progress}%` }} />
                </div>
                {overAllocated && (
                  <p className="mt-2 text-xs font-medium text-red-600 flex items-center gap-1">
                    <AlertCircle size={12} /> A vendor payment can't exceed the outstanding amount.
                  </p>
                )}
              </div>

              {/* Lines */}
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-3">Payment Entries</p>
                {lines.length === 0 ? (
                  <div className="border-2 border-dashed border-slate-200 rounded-lg py-8 text-center">
                    <Wallet className="mx-auto text-slate-300" size={28} />
                    <p className="mt-2 text-sm font-semibold text-slate-500">No payments added yet</p>
                    <p className="text-xs text-slate-400">Pick a payment method above. You can split across methods or pay part now.</p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {lines.map((line, idx) => {
                      const m = MODE_BY_VALUE[line.mode];
                      const t = TONES[m.tone];
                      const issue = showErrors && !line.recorded ? lineIssue(line) : '';
                      const locked = line.recorded || line.saving || phase !== 'input';
                      return (
                        <div key={line.id} className={`rounded-lg border p-3 ${line.recorded ? 'border-emerald-200 bg-emerald-50/50' : issue ? 'border-red-300 bg-red-50/40' : 'border-slate-200'}`}>
                          <div className="flex items-center justify-between mb-2">
                            <div className="flex items-center gap-2">
                              <span className="w-5 h-5 rounded-full bg-slate-900 text-white text-[11px] font-bold flex items-center justify-center">{idx + 1}</span>
                              <span className={`w-6 h-6 rounded flex items-center justify-center ${t.icon}`}><m.Icon size={13} /></span>
                              <select
                                value={line.mode}
                                disabled={locked}
                                onChange={e => patchLine(line.id, { mode: e.target.value, bankAccount: needsBank(e.target.value) ? line.bankAccount : '' })}
                                className="text-sm font-bold text-slate-700 bg-transparent outline-none cursor-pointer disabled:cursor-default"
                              >
                                {MODES.map(x => <option key={x.value} value={x.value}>{x.label}</option>)}
                              </select>
                              {line.recorded && <span className="text-[11px] font-bold text-emerald-700 flex items-center gap-1"><CheckCircle2 size={12} /> Recorded</span>}
                              {line.saving && <span className="text-[11px] font-bold text-slate-500 flex items-center gap-1"><Loader2 size={12} className="animate-spin" /> Recording…</span>}
                            </div>
                            {!locked && (
                              <button onClick={() => removeLine(line.id)} className="text-slate-400 hover:text-red-500 p-1" aria-label="Remove entry"><Trash2 size={15} /></button>
                            )}
                          </div>
                          <div className="grid grid-cols-2 gap-3">
                            <div>
                              <label className="block text-[11px] font-semibold text-slate-500 mb-1">Amount</label>
                              <div className="flex gap-1.5">
                                <input
                                  ref={el => { amountRefs.current[line.id] = el; }}
                                  type="number" min="0" step="0.01" inputMode="decimal"
                                  value={line.amount}
                                  disabled={locked}
                                  onChange={e => patchLine(line.id, { amount: e.target.value })}
                                  className={`${inputCls} font-semibold disabled:bg-slate-50`}
                                />
                                {!locked && remaining > 0.004 && (
                                  <button
                                    type="button"
                                    onClick={() => patchLine(line.id, { amount: round2((Number(line.amount) || 0) + remaining).toFixed(2) })}
                                    className="shrink-0 px-2 rounded-lg border border-slate-200 text-[11px] font-bold text-slate-600 hover:bg-[#FFF8E7] hover:border-[#F5C742]"
                                    title="Add the remaining amount to this entry"
                                  >
                                    + Rest
                                  </button>
                                )}
                              </div>
                            </div>
                            {needsBank(line.mode) ? (
                              <div>
                                <label className="block text-[11px] font-semibold text-slate-500 mb-1">Paid from (bank account) <span className="text-red-500">*</span></label>
                                <select
                                  value={line.bankAccount}
                                  disabled={locked || banksLoading}
                                  onChange={e => patchLine(line.id, { bankAccount: e.target.value })}
                                  className={`${inputCls} disabled:bg-slate-50`}
                                >
                                  <option value="">{banksLoading ? 'Loading bank accounts…' : bankAccounts.length ? 'Select bank account…' : 'No bank accounts set up'}</option>
                                  {bankAccounts.map(acc => (
                                    <option key={acc.id} value={acc.name}>{acc.code} — {acc.name}</option>
                                  ))}
                                </select>
                              </div>
                            ) : (
                              <div>
                                <label className="block text-[11px] font-semibold text-slate-500 mb-1">Paid from</label>
                                <div className="px-3 py-2 text-sm rounded-lg bg-slate-50 border border-slate-100 text-slate-500">Cash account</div>
                              </div>
                            )}
                            <div className={line.mode === 'CHEQUE' ? '' : 'col-span-2'}>
                              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                                {line.mode === 'CHEQUE' ? 'Cheque No.' : 'Reference / Transaction ID'} <span className="font-normal text-slate-400">(optional)</span>
                              </label>
                              <input
                                type="text"
                                maxLength={200}
                                value={line.reference}
                                disabled={locked}
                                placeholder={line.mode === 'CHEQUE' ? 'e.g. 000123' : 'Bank TXN ID, slip no. or note'}
                                onChange={e => patchLine(line.id, { reference: e.target.value })}
                                className={`${inputCls} disabled:bg-slate-50`}
                              />
                            </div>
                            {line.mode === 'CHEQUE' && (
                              <div>
                                <label className="block text-[11px] font-semibold text-slate-500 mb-1">Cheque Date <span className="text-red-500">*</span></label>
                                <input
                                  type="date"
                                  value={line.chequeDate}
                                  disabled={locked}
                                  onChange={e => patchLine(line.id, { chequeDate: e.target.value })}
                                  className={`${inputCls} disabled:bg-slate-50`}
                                />
                                {line.chequeDate > todayIso() && (
                                  <p className="mt-1 text-[11px] text-violet-600">Post-dated: stays pending until the cheque clears.</p>
                                )}
                              </div>
                            )}
                          </div>
                          {issue && (
                            <p className="mt-2 text-xs font-medium text-red-600 flex items-center gap-1"><AlertCircle size={12} /> {issue}</p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {error && (
                <div className="flex items-start gap-2 px-4 py-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">
                  <AlertCircle size={16} className="mt-0.5 shrink-0" />
                  <div>
                    <p className="font-semibold">{error}</p>
                    {lines.some(l => l.recorded) && (
                      <p className="text-xs mt-0.5">Entries marked Recorded were saved. Fix the issue and record the rest.</p>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-4 border-t border-slate-200 bg-white flex items-center gap-3">
          {phase === 'done' ? (
            <button
              onClick={onClose}
              className="ml-auto flex items-center gap-2 px-8 py-3 rounded-xl bg-[#F5C742] text-slate-900 font-bold hover:bg-[#E5B732]"
            >
              <CheckCircle2 size={18} /> Done
            </button>
          ) : (
            <>
              <button
                onClick={onClose}
                disabled={phase === 'saving'}
                className="px-6 py-3 rounded-xl border-2 border-slate-200 text-sm font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={handleSubmit}
                disabled={phase === 'saving'}
                title={firstIssue || (overAllocated ? 'Amount exceeds outstanding' : '')}
                className={`flex-1 flex items-center justify-center gap-3 py-3 rounded-xl font-bold transition-colors ${canSubmit || phase === 'saving' ? 'bg-[#F5C742] text-slate-900 hover:bg-[#E5B732]' : 'bg-slate-200 text-slate-400'}`}
              >
                {phase === 'saving'
                  ? <><Loader2 size={18} className="animate-spin" /> Recording payment…</>
                  : <>
                      <CheckCircle2 size={18} />
                      {pendingLines.length === 0 ? 'Add a payment to continue' : pendingLines.length > 1 ? `Record ${pendingLines.length} Payments` : 'Record Payment'}
                      {pendingLines.length > 0 && (
                        <span className="px-3 py-1 rounded-lg bg-white/60">
                          <CurrencyAmount value={round2(pendingLines.reduce((s, l) => s + (Number(l.amount) || 0), 0))} />
                        </span>
                      )}
                    </>}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default PurchasePaymentModal;
