import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Inbox, ChevronRight, Building2, RefreshCw, MapPin, History, ArrowRight, AlertTriangle, ScanLine } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { hasRole } from '@billbull/shared/api/auth';
import ReceivingBacklogCard from '../../../components/inventory/ReceivingBacklogCard';
import { getInventorySettings, updateInventorySettings } from '../../../api/inventorySettingsApi';
import toast from 'react-hot-toast';
import { useBranch } from '@billbull/shared/context/BranchContext';
import { getWarehouses, getWarehouseBins, getWarehouseZones } from '../../../api/warehouseApi';
import { getPendingPutaway, getBinContents, getBinMoveHistory, createBinMove } from '../../../api/binMoveApi';
import { binOptionsForWarehouse } from '../../../utils/receivingLocation';
import { LOCATION_MODES, locationModeLabel } from '../../../constants/locationControl';
import { ageInDays, buildMoveRequest, defaultSelection, rowKey, selectionError } from '../../../utils/putaway';

// Putaway: move received stock out of a warehouse's Receiving area into its bins.
// The same screen moves stock between any two bins (pick another source bin).
const RECEIVING = 'RECEIVING';

const extractError = (e, fallback) => e?.response?.data?.message || e?.response?.data?.error || fallback;

const Putaway = () => {
  const { defaultBranch } = useBranch();
  const [warehouses, setWarehouses] = useState([]);
  const [warehouseId, setWarehouseId] = useState('');
  const [source, setSource] = useState(RECEIVING); // RECEIVING or a bin id
  const [binOptions, setBinOptions] = useState([]);
  const [binsLoaded, setBinsLoaded] = useState(false);
  const [contents, setContents] = useState(null);
  const [selections, setSelections] = useState({});
  const [remarks, setRemarks] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState('move');
  const [history, setHistory] = useState([]);
  const location = useLocation();
  const navigate = useNavigate();
  const isAdmin = hasRole('ADMIN');
  // Lines older than this many days are flagged (Inventory Settings → receivingAgeAlertDays).
  const [alertDays, setAlertDays] = useState(3);
  const [alertDraft, setAlertDraft] = useState('');

  useEffect(() => {
    getInventorySettings()
      .then(s => {
        if (s?.receivingAgeAlertDays) {
          setAlertDays(s.receivingAgeAlertDays);
          setAlertDraft(String(s.receivingAgeAlertDays));
        }
      })
      .catch(() => {});
  }, []);

  const saveAlertDays = async () => {
    const days = Number(alertDraft);
    if (!Number.isInteger(days) || days < 1 || days > 365) {
      toast.error('Enter a whole number of days between 1 and 365');
      return;
    }
    try {
      const saved = await updateInventorySettings({ receivingAgeAlertDays: days });
      setAlertDays(saved?.receivingAgeAlertDays || days);
      toast.success('Putaway alert updated');
    } catch (e) {
      toast.error(extractError(e, 'Could not update the alert'));
    }
  };

  useEffect(() => {
    const requested = location.state?.warehouseId;
    getWarehouses()
      .then(list => {
        const rows = Array.isArray(list) ? list : [];
        setWarehouses(rows);
        const preferred = rows.find(w => String(w.id) === String(requested))
          || rows.find(w => w.id === defaultBranch?.defaultWarehouseId)
          || rows[0];
        if (preferred) setWarehouseId(String(preferred.id));
      })
      .catch(() => toast.error('Failed to load warehouses'));
  }, [defaultBranch?.defaultWarehouseId, location.state?.warehouseId]);

  const warehouse = warehouses.find(w => String(w.id) === String(warehouseId)) || null;

  useEffect(() => {
    if (!warehouseId) return undefined;
    let cancelled = false;
    setBinsLoaded(false);
    Promise.all([getWarehouseBins(warehouseId), getWarehouseZones(warehouseId)])
      .then(([bins, zones]) => {
        if (!cancelled) { setBinOptions(binOptionsForWarehouse(bins, zones)); setBinsLoaded(true); }
      })
      .catch(() => { if (!cancelled) setBinOptions([]); });
    return () => { cancelled = true; };
  }, [warehouseId]);

  const load = useCallback(async () => {
    if (!warehouseId) return;
    setLoading(true);
    try {
      const data = source === RECEIVING ? await getPendingPutaway(warehouseId) : await getBinContents(source);
      setContents(data);
      const next = {};
      (data?.rows || []).forEach(r => { next[rowKey(r)] = defaultSelection(r); });
      setSelections(next);
    } catch (e) {
      toast.error(extractError(e, 'Failed to load bin stock'));
      setContents(null);
    } finally {
      setLoading(false);
    }
  }, [warehouseId, source]);

  useEffect(() => { load(); }, [load]);

  const loadHistory = useCallback(async () => {
    if (!warehouseId) return;
    try {
      setHistory(await getBinMoveHistory(warehouseId));
    } catch (e) {
      toast.error(extractError(e, 'Failed to load move history'));
    }
  }, [warehouseId]);

  useEffect(() => { if (tab === 'history') loadHistory(); }, [tab, loadHistory]);

  const rows = useMemo(() => contents?.rows || [], [contents]);
  const sourceBinId = contents?.binId || null;
  const destinationOptions = binOptions.filter(o => Number(o.value) !== Number(sourceBinId));
  // Only once the bin list has loaded, so the hint does not flash while it is in flight.
  const noDestination = binsLoaded && destinationOptions.length === 0;
  const selectedRows = rows.filter(r => selections[rowKey(r)]?.selected);
  const errors = Object.fromEntries(rows.map(r => [rowKey(r), selectionError(r, selections[rowKey(r)], sourceBinId)]));
  const hasErrors = selectedRows.some(r => errors[rowKey(r)]);

  const update = (row, patch) => {
    setSelections(prev => ({ ...prev, [rowKey(row)]: { ...prev[rowKey(row)], ...patch } }));
  };
  const toggleAll = (checked) => {
    setSelections(prev => {
      const next = { ...prev };
      rows.forEach(r => { if (r.availableQuantity > 0) next[rowKey(r)] = { ...next[rowKey(r)], selected: checked }; });
      return next;
    });
  };

  const submit = async () => {
    if (!selectedRows.length || hasErrors) return;
    setSaving(true);
    try {
      const res = await createBinMove(buildMoveRequest({ warehouseId, sourceBinId, remarks, rows, selections }));
      toast.success(`${res.moveNo}: moved ${res.lines.length} line${res.lines.length === 1 ? '' : 's'}`);
      setRemarks('');
      await load();
    } catch (e) {
      toast.error(extractError(e, 'Move failed'));
    } finally {
      setSaving(false);
    }
  };

  const noBins = warehouse?.effectiveLocationControl === LOCATION_MODES.WAREHOUSE_ONLY;
  const allSelected = rows.length > 0 && rows.filter(r => r.availableQuantity > 0).every(r => selections[rowKey(r)]?.selected);

  return (
    <div className="flex flex-col gap-4 p-4 md:p-6">
      {/* Header */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-1.5 text-[11px] text-slate-400 mb-1.5">
              <Building2 className="h-3 w-3" />
              <span>Inventory & Registries</span>
              <ChevronRight className="h-3 w-3" />
              <span className="text-slate-600 font-medium">Putaway</span>
            </div>
            <h1 className="text-xl font-black text-slate-900 flex items-center gap-2.5">
              <span className="p-1.5 bg-[#F5C742]/10 rounded-lg"><Inbox className="h-5 w-5 text-[#F5C742]" /></span>
              Putaway &amp; Bin Moves
            </h1>
            <p className="text-xs text-slate-500 mt-1">Move received stock from the Receiving area into bins, or between bins</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Warehouse"
              value={warehouseId}
              onChange={e => { setWarehouseId(e.target.value); setSource(RECEIVING); }}
              className="h-9 border border-slate-200 rounded-lg px-2 text-sm bg-white"
            >
              {warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
            <select
              aria-label="Source bin"
              value={source}
              onChange={e => setSource(e.target.value === RECEIVING ? RECEIVING : Number(e.target.value))}
              className="h-9 border border-slate-200 rounded-lg px-2 text-sm bg-white max-w-[260px]"
            >
              <option value={RECEIVING}>Receiving area</option>
              {binOptions
                .filter(o => Number(o.value) !== Number(warehouse?.receivingBinId))
                .map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            <button onClick={load} className="h-9 px-3 border border-slate-200 hover:bg-slate-50 text-slate-600 rounded-lg text-xs font-medium flex items-center gap-1.5">
              <RefreshCw className="h-3.5 w-3.5" /> Refresh
            </button>
            <button onClick={() => navigate('/inventory/putaway/scan', { state: { warehouseId } })}
              className="h-9 px-3 bg-[#F5C742] hover:bg-[#E5B732] text-slate-900 rounded-lg text-xs font-bold flex items-center gap-1.5">
              <ScanLine className="h-3.5 w-3.5" /> Scan mode
            </button>
          </div>
        </div>
        <div className="flex items-center gap-4 mt-4 pt-3 border-t border-slate-100 text-xs">
          {['move', 'history'].map(t => (
            <button key={t} onClick={() => setTab(t)}
              className={`pb-1 font-semibold border-b-2 ${tab === t ? 'border-[#F5C742] text-slate-900' : 'border-transparent text-slate-400 hover:text-slate-600'}`}>
              {t === 'move' ? 'Move stock' : 'History'}
            </button>
          ))}
          <span className="ml-auto flex items-center gap-3 text-slate-400">
            {isAdmin ? (
              <label className="flex items-center gap-1">
                Flag after
                <input type="number" min="1" max="365" value={alertDraft} aria-label="Putaway alert days"
                  onChange={e => setAlertDraft(e.target.value)} onBlur={saveAlertDays}
                  className="w-12 border border-slate-200 rounded px-1 py-0.5 text-right text-slate-700" />
                days
              </label>
            ) : (
              <span>Flagged after {alertDays} days</span>
            )}
            {warehouse?.effectiveLocationControl && (
              <span>Bin control: {locationModeLabel(warehouse.effectiveLocationControl)}</span>
            )}
          </span>
        </div>
      </div>

      {noBins && (
        <div className="flex items-center gap-2 bg-[#FFF8E7] border border-[#FDE6A9] rounded-xl px-4 py-3 text-sm text-slate-700">
          <AlertTriangle className="h-4 w-4 text-amber-500" />
          This warehouse is set to "Warehouse only", so its stock is not held in bins.
        </div>
      )}

      {tab === 'move' && source === RECEIVING && <ReceivingBacklogCard />}

      {tab === 'move' ? (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between px-5 py-3 border-b border-slate-100">
            <div className="text-sm font-semibold text-slate-700 flex items-center gap-2">
              <MapPin className="h-4 w-4 text-slate-400" />
              {contents?.binLabel || (source === RECEIVING ? 'Receiving area' : 'Bin')}
              <span className="text-xs font-normal text-slate-400">· {rows.length} item{rows.length === 1 ? '' : 's'}</span>
            </div>
          </div>

          {loading ? (
            <div className="p-10 text-center text-sm text-slate-400">Loading…</div>
          ) : rows.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-400">
              {source === RECEIVING ? 'Nothing is waiting in the Receiving area.' : 'This bin holds no stock.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              {noDestination && (
                <div className="mx-5 mt-3 flex items-center gap-2 rounded-lg border border-[#FDE6A9] bg-[#FFF8E7] px-3 py-2 text-xs text-slate-700">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-500" />
                  There are no other bins in this warehouse to move stock to. Add bins in Warehouses &amp; Storages
                  {noBins ? ', and change its bin control from "Warehouse only"' : ''} to use putaway.
                </div>
              )}
              <table className="w-full min-w-[960px] text-sm">
                <thead className="bg-slate-50 text-slate-500 text-xs">
                  <tr>
                    <th className="p-3 w-10 text-center">
                      <input type="checkbox" aria-label="Select all" checked={allSelected} onChange={e => toggleAll(e.target.checked)} />
                    </th>
                    <th className="p-3 text-left font-medium">Item</th>
                    <th className="p-3 text-left font-medium">Batch / Serial</th>
                    <th className="p-3 text-right font-medium">On hand</th>
                    <th className="p-3 text-right font-medium">Reserved</th>
                    <th className="p-3 text-center font-medium">Days here</th>
                    <th className="p-3 text-center font-medium">Move qty</th>
                    <th className="p-3 text-left font-medium">Destination bin</th>
                    <th className="p-3 text-center font-medium">Make home bin</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-50">
                  {rows.map(r => {
                    const key = rowKey(r);
                    const sel = selections[key] || defaultSelection(r);
                    const err = errors[key];
                    const age = ageInDays(r.firstReceivedOn);
                    const disabled = r.availableQuantity <= 0;
                    return (
                      <tr key={key} className={disabled ? 'opacity-50' : 'hover:bg-slate-50'}>
                        <td className="p-3 text-center">
                          <input type="checkbox" aria-label={`Select ${r.productCode}`} disabled={disabled}
                            checked={Boolean(sel.selected)} onChange={e => update(r, { selected: e.target.checked })} />
                        </td>
                        <td className="p-3">
                          <div className="font-medium text-slate-800">{r.productCode}</div>
                          <div className="text-xs text-slate-500">{r.productName}</div>
                        </td>
                        <td className="p-3 text-xs text-slate-600">
                          {r.serialNumber ? `SN ${r.serialNumber}` : r.batchNumber || '—'}
                          {r.expiryDate && <div className="text-slate-400">Exp {r.expiryDate}</div>}
                        </td>
                        <td className="p-3 text-right">{r.quantity}</td>
                        <td className="p-3 text-right text-slate-500">{r.reservedQuantity || 0}</td>
                        <td className={`p-3 text-center text-xs ${age != null && age > alertDays ? 'text-amber-600 font-semibold' : 'text-slate-500'}`}>
                          {age ?? '—'}
                        </td>
                        <td className="p-3 text-center">
                          <input type="number" min="1" max={r.availableQuantity} step="1" aria-label={`Quantity for ${r.productCode}`}
                            disabled={disabled || r.serialTracked}
                            value={sel.quantity}
                            onChange={e => update(r, { quantity: e.target.value, selected: true })}
                            className="w-20 border border-slate-200 rounded px-2 py-1 text-right text-sm" />
                          <div className="text-[10px] text-slate-400">of {r.availableQuantity}</div>
                        </td>
                        <td className="p-3">
                          <select aria-label={`Destination for ${r.productCode}`} disabled={disabled || noDestination}
                            value={sel.toBinId || ''}
                            onChange={e => update(r, { toBinId: e.target.value ? Number(e.target.value) : null, selected: true })}
                            className="w-full max-w-[280px] border border-slate-200 rounded px-2 py-1 text-xs bg-white disabled:bg-slate-50 disabled:text-slate-400">
                            <option value="">{noDestination ? 'No other bins in this warehouse' : 'Choose bin…'}</option>
                            {destinationOptions.map(o => (
                              <option key={o.value} value={o.value}>
                                {o.label}{Number(o.value) === Number(r.homeBinId) ? '  (home bin)' : ''}
                              </option>
                            ))}
                          </select>
                          {err && sel.selected && <div className="text-[11px] text-red-600 mt-1">{err}</div>}
                        </td>
                        <td className="p-3 text-center">
                          <input type="checkbox" aria-label={`Make home bin for ${r.productCode}`} disabled={disabled || !sel.toBinId}
                            checked={Boolean(sel.setAsHomeBin)}
                            onChange={e => update(r, { setAsHomeBin: e.target.checked })} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 border-t border-slate-100">
            <input value={remarks} onChange={e => setRemarks(e.target.value)} maxLength={500}
              placeholder="Remarks (optional)" className="flex-1 min-w-[200px] border border-slate-200 rounded-lg px-3 py-2 text-sm" />
            <button onClick={submit} disabled={saving || !selectedRows.length || hasErrors}
              className="px-5 py-2 text-sm font-bold text-slate-900 bg-[#F5C742] hover:bg-[#E5B732] rounded-lg disabled:opacity-50 flex items-center gap-2">
              {source === RECEIVING ? 'Put away' : 'Move'} {selectedRows.length ? `(${selectedRows.length})` : ''}
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm">
          <div className="px-5 py-3 border-b border-slate-100 text-sm font-semibold text-slate-700 flex items-center gap-2">
            <History className="h-4 w-4 text-slate-400" /> Recent moves
          </div>
          {history.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-400">No moves in this warehouse yet.</div>
          ) : (
            <div className="divide-y divide-slate-100">
              {history.map(m => (
                <details key={m.id} className="px-5 py-3">
                  <summary className="cursor-pointer text-sm flex flex-wrap items-center gap-3">
                    <span className="font-semibold text-slate-800">{m.moveNo}</span>
                    <span className="text-xs px-2 py-0.5 rounded bg-slate-100 text-slate-600">{m.moveType === 'PUTAWAY' ? 'Putaway' : 'Bin move'}</span>
                    <span className="text-xs text-slate-500">{m.movedAt?.replace('T', ' ').slice(0, 16)}</span>
                    <span className="text-xs text-slate-500">by {m.movedBy || '—'}</span>
                    <span className="text-xs text-slate-400">{m.lines.length} line{m.lines.length === 1 ? '' : 's'}</span>
                    {m.remarks && <span className="text-xs text-slate-400 italic">"{m.remarks}"</span>}
                  </summary>
                  <table className="w-full text-xs mt-2">
                    <tbody>
                      {m.lines.map(l => (
                        <tr key={l.id} className="text-slate-600">
                          <td className="py-1 pr-3 font-medium">{l.productCode}</td>
                          <td className="py-1 pr-3">{l.serialNumber ? `SN ${l.serialNumber}` : l.batchNumber || ''}</td>
                          <td className="py-1 pr-3 text-right">{l.quantity}</td>
                          <td className="py-1 pr-3">{l.fromBinLabel}</td>
                          <td className="py-1 pr-3"><ArrowRight className="h-3 w-3 inline" /> {l.toBinLabel}</td>
                          <td className="py-1">{l.homeBinUpdated ? 'home bin set' : ''}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </details>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default Putaway;
