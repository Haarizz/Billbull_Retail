// Scan-mode putaway matching. Rows are the Receiving bin's contents (getPendingPutaway rows);
// bins are getWarehouseBins results ({ id, code, name, ... }).

const same = (a, b) => a != null && b != null && String(a).trim().toUpperCase() === String(b).trim().toUpperCase();

/**
 * Rows a scanned code refers to, most specific first: a serial number, then a batch number,
 * then a product code. Only rows with stock available to move are returned.
 */
export const matchScannedItemLocally = (rows, scanned) => {
  const code = String(scanned || '').trim();
  if (!code) return [];
  const movable = (rows || []).filter(r => r.availableQuantity > 0);
  const bySerial = movable.filter(r => same(r.serialNumber, code));
  if (bySerial.length) return bySerial;
  const byBatch = movable.filter(r => same(r.batchNumber, code));
  if (byBatch.length) return byBatch;
  return movable.filter(r => same(r.productCode, code));
};

/** Rows for products a barcode lookup returned (aggregate or flat product objects). */
export const matchRowsForProducts = (rows, products) => {
  const ids = new Set();
  const codes = new Set();
  (products || []).forEach(p => {
    const id = p?.product?.id ?? p?.id;
    const code = p?.product?.code ?? p?.code;
    if (id != null) ids.add(Number(id));
    if (code) codes.add(String(code).toUpperCase());
  });
  return (rows || []).filter(r => r.availableQuantity > 0
    && (ids.has(Number(r.productId)) || codes.has(String(r.productCode || '').toUpperCase())));
};

/** The bin a scanned code names (bin code, else bin name), excluding the source bin. */
export const matchScannedBin = (bins, scanned, excludeBinId = null) => {
  const code = String(scanned || '').trim();
  if (!code) return null;
  const candidates = (bins || []).filter(b => Number(b.id) !== Number(excludeBinId)
    && (!b.status || String(b.status).toLowerCase() === 'active'));
  return candidates.find(b => same(b.code, code)) || candidates.find(b => same(b.name, code)) || null;
};

/** Default quantity for a matched row: one for serials, otherwise everything available. */
export const defaultScanQuantity = (row) => (row?.serialTracked ? 1 : Math.max(0, row?.availableQuantity || 0));
