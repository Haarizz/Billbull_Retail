import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, ScanLine, CheckCircle2, AlertTriangle, MapPin, Package } from 'lucide-react';
import { useBranch } from '@billbull/shared/context/BranchContext';
import { searchProductByBarcode } from '@billbull/shared/api/productsApi';
import { getWarehouses, getWarehouseBins } from '../../../api/warehouseApi';
import { getPendingPutaway, createBinMove } from '../../../api/binMoveApi';
import { defaultScanQuantity, matchRowsForProducts, matchScannedBin, matchScannedItemLocally } from '../../../utils/scanPutaway';

// Scan-mode putaway for phones and handheld scanners: scan an item in Receiving, scan its
// destination bin, done. Scanners that type the code and press Enter work as keyboards.
const extractError = (e, fallback) => e?.response?.data?.message || fallback;

const PutawayScan = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { defaultBranch } = useBranch();
  const [warehouses, setWarehouses] = useState([]);
  const [warehouseId, setWarehouseId] = useState('');
  const [pending, setPending] = useState(null);
  const [bins, setBins] = useState([]);
  const [step, setStep] = useState('item'); // item -> pick (several matches) -> bin
  const [matches, setMatches] = useState([]);
  const [row, setRow] = useState(null);
  const [quantity, setQuantity] = useState(1);
  const [scan, setScan] = useState('');
  const [message, setMessage] = useState(null); // { type: 'ok' | 'error', text }
  const [busy, setBusy] = useState(false);
  const inputRef = useRef(null);

  const focus = () => setTimeout(() => inputRef.current?.focus(), 0);

  useEffect(() => {
    const requested = location.state?.warehouseId;
    getWarehouses().then(list => {
      const rows = Array.isArray(list) ? list : [];
      setWarehouses(rows);
      const preferred = rows.find(w => String(w.id) === String(requested))
        || rows.find(w => w.id === defaultBranch?.defaultWarehouseId) || rows[0];
      if (preferred) setWarehouseId(String(preferred.id));
    }).catch(() => setMessage({ type: 'error', text: 'Could not load warehouses' }));
  }, [defaultBranch?.defaultWarehouseId, location.state?.warehouseId]);

  const reload = useCallback(async () => {
    if (!warehouseId) return;
    try {
      const [p, b] = await Promise.all([getPendingPutaway(warehouseId), getWarehouseBins(warehouseId)]);
      setPending(p);
      setBins(Array.isArray(b) ? b : []);
    } catch (e) {
      setMessage({ type: 'error', text: extractError(e, 'Could not load the Receiving area') });
    }
  }, [warehouseId]);

  useEffect(() => { reload(); reset(); }, [reload]); // eslint-disable-line react-hooks/exhaustive-deps

  const reset = () => {
    setStep('item');
    setRow(null);
    setMatches([]);
    setScan('');
    focus();
  };

  const choose = (r) => {
    setRow(r);
    setQuantity(defaultScanQuantity(r));
    setStep('bin');
    setScan('');
    setMessage(null);
    focus();
  };

  const onItemScanned = async (code) => {
    const rows = pending?.rows || [];
    let found = matchScannedItemLocally(rows, code);
    if (!found.length) {
      try {
        found = matchRowsForProducts(rows, await searchProductByBarcode(code));
      } catch {
        found = [];
      }
    }
    if (!found.length) {
      setMessage({ type: 'error', text: `"${code}" is not waiting in Receiving` });
      setScan('');
      focus();
      return;
    }
    if (found.length === 1) {
      choose(found[0]);
    } else {
      setMatches(found);
      setStep('pick');
      setMessage({ type: 'ok', text: `${found.length} lots found: tap one, or scan its batch number` });
      setScan('');
      focus();
    }
  };

  const onBinScanned = async (code) => {
    const bin = matchScannedBin(bins, code, pending?.binId);
    if (!bin) {
      setMessage({ type: 'error', text: `No active bin "${code}" in this warehouse` });
      setScan('');
      focus();
      return;
    }
    await moveTo(bin);
  };

  const moveTo = async (bin) => {
    const qty = Number(quantity);
    if (!Number.isInteger(qty) || qty <= 0 || qty > row.availableQuantity) {
      setMessage({ type: 'error', text: `Quantity must be 1 to ${row.availableQuantity}` });
      return;
    }
    setBusy(true);
    try {
      const res = await createBinMove({
        warehouseId: Number(warehouseId),
        remarks: 'Scan putaway',
        lines: [{
          productId: row.productId,
          batchNumber: row.batchNumber || null,
          serialNumber: row.serialNumber || null,
          expiryDate: row.expiryDate || null,
          quantity: qty,
          fromBinId: pending.binId,
          toBinId: bin.id,
          setAsHomeBin: false,
        }],
      });
      setMessage({ type: 'ok', text: `${res.moveNo}: ${qty} × ${row.productCode} → ${bin.name || bin.code}` });
      await reload();
      reset();
    } catch (e) {
      setMessage({ type: 'error', text: extractError(e, 'Move failed') });
      focus();
    } finally {
      setBusy(false);
    }
  };

  const onSubmit = (e) => {
    e.preventDefault();
    const code = scan.trim();
    if (!code || busy) return;
    if (step === 'bin') onBinScanned(code);
    else if (step === 'pick') {
      const picked = matchScannedItemLocally(matches, code);
      if (picked.length === 1) choose(picked[0]);
      else { setMessage({ type: 'error', text: `"${code}" does not pick one of the lots` }); setScan(''); }
    } else onItemScanned(code);
  };

  const homeBin = row?.homeBinId ? bins.find(b => Number(b.id) === Number(row.homeBinId)) : null;
  const waiting = (pending?.rows || []).filter(r => r.availableQuantity > 0).length;

  return (
    <div className="max-w-md mx-auto p-4 flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <button onClick={() => navigate('/inventory/putaway', { state: { warehouseId } })} aria-label="Back to putaway"
          className="p-2 rounded-lg border border-slate-200 bg-white"><ArrowLeft className="h-5 w-5" /></button>
        <h1 className="text-lg font-black text-slate-900 flex items-center gap-2"><ScanLine className="h-5 w-5 text-[#F5C742]" /> Scan putaway</h1>
      </div>

      <select aria-label="Warehouse" value={warehouseId} onChange={e => setWarehouseId(e.target.value)}
        className="h-12 border border-slate-200 rounded-xl px-3 text-base bg-white">
        {warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
      </select>
      <p className="text-xs text-slate-500 -mt-2">{waiting} item{waiting === 1 ? '' : 's'} waiting in Receiving</p>

      {row && step === 'bin' && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
          <div className="flex items-center gap-2 text-base font-semibold text-slate-800"><Package className="h-5 w-5 text-slate-400" /> {row.productCode}</div>
          <div className="text-sm text-slate-500">{row.productName}</div>
          {(row.batchNumber || row.serialNumber) && (
            <div className="text-sm text-slate-600">{row.serialNumber ? `Serial ${row.serialNumber}` : `Batch ${row.batchNumber}`}</div>
          )}
          <label className="flex items-center gap-2 text-sm">
            Quantity
            <input type="number" min="1" max={row.availableQuantity} value={quantity} disabled={row.serialTracked}
              onChange={e => setQuantity(e.target.value)} aria-label="Quantity"
              className="w-24 h-10 border border-slate-200 rounded-lg px-2 text-right text-base" />
            <span className="text-slate-400">of {row.availableQuantity}</span>
          </label>
          {homeBin && (
            <button type="button" disabled={busy} onClick={() => moveTo(homeBin)}
              className="w-full h-12 rounded-xl border-2 border-emerald-300 bg-emerald-50 text-emerald-800 font-semibold flex items-center justify-center gap-2">
              <MapPin className="h-4 w-4" /> Put in home bin: {homeBin.name || homeBin.code}
            </button>
          )}
          <button type="button" onClick={reset} className="w-full text-sm text-slate-500 underline">Scan a different item</button>
        </div>
      )}

      {step === 'pick' && (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
          {matches.map(m => (
            <button key={`${m.batchNumber}|${m.serialNumber}|${m.expiryDate}`} type="button" onClick={() => choose(m)}
              className="w-full text-left px-4 py-3 text-sm">
              <span className="font-semibold">{m.batchNumber || m.serialNumber || m.productCode}</span>
              {m.expiryDate && <span className="text-slate-400"> · exp {m.expiryDate}</span>}
              <span className="text-slate-500"> · {m.availableQuantity} available</span>
            </button>
          ))}
        </div>
      )}

      <form onSubmit={onSubmit}>
        <label className="text-sm font-semibold text-slate-600" htmlFor="scan-input">
          {step === 'bin' ? 'Scan the destination bin' : step === 'pick' ? 'Scan the batch number' : 'Scan an item'}
        </label>
        <input id="scan-input" ref={inputRef} autoFocus value={scan} onChange={e => setScan(e.target.value)}
          disabled={busy} autoComplete="off" inputMode="text"
          placeholder={step === 'bin' ? 'Bin code, e.g. BIN01' : 'Barcode, item code, batch or serial'}
          className="mt-1 w-full h-14 border-2 border-[#F5C742] rounded-xl px-4 text-lg" />
      </form>

      {message && (
        <div className={`flex items-start gap-2 rounded-xl px-4 py-3 text-sm ${message.type === 'ok' ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`}>
          {message.type === 'ok' ? <CheckCircle2 className="h-5 w-5 shrink-0" /> : <AlertTriangle className="h-5 w-5 shrink-0" />}
          {message.text}
        </div>
      )}
    </div>
  );
};

export default PutawayScan;
