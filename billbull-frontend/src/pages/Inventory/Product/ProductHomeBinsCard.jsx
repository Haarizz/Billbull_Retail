import React, { useEffect, useState } from 'react';
import { MapPin, Plus, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { getProductHomeBins, setProductHomeBin } from '../../../api/productHomeBinApi';
import { getWarehouseBins, getWarehouseZones } from '../../../api/warehouseApi';
import { binOptionsForWarehouse } from '../../../utils/receivingLocation';

// Home bin per warehouse: where received stock of this product goes in each warehouse.
// The "Procurement Settings" location above is the primary one and appears here too.
const errorText = (e, fallback) => e?.response?.data?.message || fallback;

const ProductHomeBinsCard = ({ productId, warehouses = [], readOnly = false }) => {
  const [rows, setRows] = useState([]);
  const [adding, setAdding] = useState({ warehouseId: '', binId: '' });
  const [binOptions, setBinOptions] = useState([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!productId) return;
    getProductHomeBins(productId).then(setRows).catch(() => setRows([]));
  }, [productId]);

  useEffect(() => {
    const wid = adding.warehouseId;
    if (!wid) { setBinOptions([]); return undefined; }
    let cancelled = false;
    const receivingBinId = warehouses.find(w => String(w.id) === String(wid))?.receivingBinId;
    Promise.all([getWarehouseBins(wid), getWarehouseZones(wid)])
      .then(([bins, zones]) => {
        if (cancelled) return;
        setBinOptions(binOptionsForWarehouse(bins, zones).filter(o => Number(o.value) !== Number(receivingBinId)));
      })
      .catch(() => { if (!cancelled) setBinOptions([]); });
    return () => { cancelled = true; };
  }, [adding.warehouseId, warehouses]);

  if (!productId) {
    return (
      <p className="text-xs text-slate-400">
        Save the product first to set a home bin in more than one warehouse.
      </p>
    );
  }

  const save = async (warehouseId, binId) => {
    setBusy(true);
    try {
      setRows(await setProductHomeBin(productId, warehouseId, binId));
      setAdding({ warehouseId: '', binId: '' });
      toast.success(binId ? 'Home bin saved' : 'Home bin removed');
    } catch (e) {
      toast.error(errorText(e, 'Could not save the home bin'));
    } finally {
      setBusy(false);
    }
  };

  const used = new Set(rows.map(r => String(r.warehouseId)));
  const available = warehouses.filter(w => !used.has(String(w.id)));

  return (
    <div className="space-y-2">
      {rows.length === 0 ? (
        <p className="text-xs text-slate-400">No home bins yet. Without one, received stock waits in the warehouse's Receiving area.</p>
      ) : (
        <ul className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
          {rows.map(r => (
            <li key={r.warehouseId} className="flex items-center gap-2 px-3 py-2 text-sm">
              <MapPin className="h-3.5 w-3.5 text-slate-400 shrink-0" />
              <span className="font-medium text-slate-700">{r.warehouseName}</span>
              <span className="text-slate-500 truncate">{r.binLabel}</span>
              {r.primary && <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#FFF8E7] border border-[#FDE6A9] text-slate-600">primary</span>}
              {!readOnly && (
                <button type="button" disabled={busy} onClick={() => save(r.warehouseId, null)}
                  aria-label={`Remove home bin in ${r.warehouseName}`}
                  className="ml-auto p-1 text-slate-400 hover:text-red-500 disabled:opacity-50">
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {!readOnly && available.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Warehouse for new home bin" value={adding.warehouseId}
            onChange={e => setAdding({ warehouseId: e.target.value, binId: '' })}
            className="border border-slate-200 rounded-md px-2 py-1.5 text-xs bg-white">
            <option value="">Add warehouse…</option>
            {available.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
          <select aria-label="Home bin" value={adding.binId} disabled={!adding.warehouseId}
            onChange={e => setAdding(a => ({ ...a, binId: e.target.value }))}
            className="border border-slate-200 rounded-md px-2 py-1.5 text-xs bg-white max-w-[240px]">
            <option value="">Select bin…</option>
            {binOptions.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
          <button type="button" disabled={busy || !adding.warehouseId || !adding.binId}
            onClick={() => save(Number(adding.warehouseId), Number(adding.binId))}
            className="flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-[#F5C742] hover:bg-[#E5B732] rounded-md disabled:opacity-50">
            <Plus className="h-3.5 w-3.5" /> Add
          </button>
        </div>
      )}
    </div>
  );
};

export default ProductHomeBinsCard;
