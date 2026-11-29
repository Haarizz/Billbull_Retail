// Putaway / bin-move screen logic. The backend (BinMoveService) re-checks availability and
// reservations; these helpers only build the screen's state and the request.

/** Stable key of one stock identity row (matches what the server lists for a bin). */
export const rowKey = (row) => [
  row.productId,
  row.batchNumber || '-',
  row.serialNumber || '-',
  row.expiryDate || '',
].join('|');

/** Days a row has been in its bin, or null when unknown. */
export const ageInDays = (firstReceivedOn, today = new Date()) => {
  if (!firstReceivedOn) return null;
  const start = new Date(`${firstReceivedOn}T00:00:00`);
  if (Number.isNaN(start.getTime())) return null;
  const end = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.max(0, Math.round((end - start) / 86400000));
};

/**
 * Initial per-row selection: move everything available to the product's home bin, if it has
 * one. Rows with nothing available start disabled.
 */
export const defaultSelection = (row) => ({
  selected: false,
  quantity: row.availableQuantity > 0 ? row.availableQuantity : 0,
  toBinId: row.homeBinId || null,
  setAsHomeBin: false,
});

/** Problem with one selected row, or null when it can be sent. */
export const selectionError = (row, sel, sourceBinId) => {
  if (!sel?.selected) return null;
  const qty = Number(sel.quantity);
  if (!Number.isInteger(qty) || qty <= 0) return 'Enter a quantity';
  if (qty > row.availableQuantity) return `Only ${row.availableQuantity} available`;
  if (row.serialTracked && qty !== 1) return 'Serial items move one at a time';
  if (!sel.toBinId) return 'Choose a destination bin';
  if (Number(sel.toBinId) === Number(sourceBinId)) return 'Destination is the same bin';
  return null;
};

/** Request body for createBinMove from the selected rows. */
export const buildMoveRequest = ({ warehouseId, sourceBinId, remarks, rows, selections }) => ({
  warehouseId: Number(warehouseId),
  remarks: remarks?.trim() || null,
  lines: rows
    .filter(row => selections[rowKey(row)]?.selected)
    .map(row => {
      const sel = selections[rowKey(row)];
      return {
        productId: row.productId,
        batchNumber: row.batchNumber || null,
        serialNumber: row.serialNumber || null,
        expiryDate: row.expiryDate || null,
        quantity: Number(sel.quantity),
        fromBinId: Number(sourceBinId),
        toBinId: Number(sel.toBinId),
        setAsHomeBin: Boolean(sel.setAsHomeBin),
      };
    }),
});
