import { useEffect, useState } from 'react';
import { getWarehouseBins, getWarehouseZones } from '../api/warehouseApi';
import { binOptionsForWarehouse, previewLines, previewSignature } from '../utils/receivingLocation';

/**
 * Location control for a purchase editor (GRN, purchase invoice, LPO): the delivery warehouse's
 * effective mode, where each line will be put away, and the warehouse's bins for the picker.
 *
 * @param previewFn    the document's preview API call ({ warehouseId, headerBinId, lines }) => response
 * @param formData     { warehouseId, binId }
 * @param items        rows with an `id` and optional `pickedBinId`
 * @param accessors    { productIdOf, itemCodeOf } to read each row's product
 * @param enabled      false to stop previewing (posted / read-only documents)
 * @param initialMode  mode the server already returned with the document, shown until a preview lands
 */
export default function useReceivingLocationPreview({
  previewFn, formData, items, accessors, enabled = true, initialMode = null,
}) {
  const [locationMode, setLocationMode] = useState(initialMode || null);
  const [placements, setPlacements] = useState({}); // String(row.id) -> placement
  const [binOptions, setBinOptions] = useState([]);
  const signature = previewSignature(formData, items, accessors);

  useEffect(() => {
    if (initialMode) setLocationMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    if (!enabled || !formData?.warehouseId || !previewFn) return undefined;
    let cancelled = false;
    const timer = setTimeout(() => {
      previewFn({
        warehouseId: Number(formData.warehouseId),
        headerBinId: formData.binId ? Number(formData.binId) : null,
        lines: previewLines(items, accessors),
      })
        .then(res => {
          if (cancelled || !res) return;
          setLocationMode(res.locationControl || null);
          const next = {};
          (res.lines || []).forEach(line => { next[line.key] = line; });
          setPlacements(next);
        })
        .catch(err => console.error('Failed to preview receiving locations', err));
    }, 300);
    return () => { cancelled = true; clearTimeout(timer); };
    // `signature` captures every input the preview reads (warehouse, default bin, lines).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, enabled]);

  const warehouseId = formData?.warehouseId;
  useEffect(() => {
    if (!warehouseId) { setBinOptions([]); return undefined; }
    let cancelled = false;
    Promise.all([getWarehouseBins(warehouseId), getWarehouseZones(warehouseId)])
      .then(([bins, zones]) => { if (!cancelled) setBinOptions(binOptionsForWarehouse(bins, zones)); })
      .catch(err => console.error('Failed to load warehouse bins', err));
    return () => { cancelled = true; };
  }, [warehouseId]);

  /** Call when the user switches warehouse: the old mode and placements no longer apply. */
  const resetForWarehouseChange = () => {
    setPlacements({});
    setLocationMode(null);
  };

  return { locationMode, placements, binOptions, resetForWarehouseChange };
}
