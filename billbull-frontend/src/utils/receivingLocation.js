// Receiving location control on the purchase screens (GRN, purchase invoice, LPO). The backend
// (ReceivingLocationService) is authoritative; these helpers only decide what a screen asks
// for and how it labels each line. Modes are described in src/constants/locationControl.js.
import { LOCATION_MODES } from '../constants/locationControl';

export { LOCATION_MODES };

/**
 * Validation message for a document's delivery location, or null when it is complete enough.
 * Only BIN_DIRECT insists on zone, locator and bin, and only for a document that posts stock
 * itself (an invoice against a GRN does not: the GRN placed the stock). An unknown mode (preview
 * not loaded yet) only requires the warehouse; the server still enforces BIN_DIRECT on submit.
 */
export const receivingLocationError = (formData, mode, { postsStock = true } = {}) => {
  if (!formData?.warehouseId) return 'Select a warehouse to continue';
  if (!postsStock || mode !== LOCATION_MODES.BIN_DIRECT) return null;
  if (!formData.zoneId) return 'Select a zone within the warehouse';
  if (!formData.locatorId) return 'Select a locator (aisle / rack)';
  if (!formData.binId) return 'Select a bin to complete the delivery location';
  return null;
};

/** Hint after the "Delivery Location" label. */
export const receivingLocationHint = (mode, { postsStock = true } = {}) => {
  if (!postsStock) return '(warehouse only: the GRN already placed this stock)';
  switch (mode) {
    case LOCATION_MODES.BIN_DIRECT: return '(bin required)';
    case LOCATION_MODES.BIN_MANAGED: return '(warehouse required; bin optional: items go to their home bin or Receiving)';
    case LOCATION_MODES.WAREHOUSE_ONLY: return '(this warehouse does not use bins)';
    default: return '';
  }
};

/**
 * Message to show when the user picks a location in the selector, or null. Only BIN_DIRECT
 * nudges towards a full path; picking a different warehouse clears the message because that
 * warehouse's mode is not known until its preview loads.
 */
export const partialLocationMessage = (payload, mode, { sameWarehouse = true, postsStock = true } = {}) => {
  if (!postsStock || mode !== LOCATION_MODES.BIN_DIRECT || !sameWarehouse || payload?.binId) return null;
  if (payload?.locatorId) return 'Select a bin to complete the location';
  if (payload?.zoneId) return 'Select a locator, then a bin';
  if (payload?.warehouseId) return 'Select a zone, locator, and bin';
  return null;
};

/** Bin id to send for a line: only an explicit pick. Automatic lines send null. */
export const pickedBinIdForPayload = (item) => {
  const id = Number(item?.pickedBinId);
  return Number.isFinite(id) && id > 0 ? id : null;
};

/** Row state for a line loaded from the server: keep the bin only if the user picked it. */
export const pickedBinIdFromServer = (line) =>
  line?.binSource === 'MANUAL' && line?.binId ? Number(line.binId) : null;

/** Placement shown for a posted line (from the stored fields), or null. */
export const placementFromServerLine = (line) => {
  if (!line?.binSource) return null;
  return {
    binId: line.binId ?? null,
    binCode: line.binCode ?? null,
    binName: line.binName ?? null,
    zoneName: line.zoneName ?? null,
    locatorName: line.locatorName ?? null,
    source: line.binSource,
  };
};

const SOURCE_TAGS = {
  MANUAL: 'picked',
  HOME_BIN: 'home bin',
  HEADER: 'default bin',
  RECEIVING: 'put away later',
};

/** { text, tag, tone } for a line's location chip, or null when nothing should be shown. */
export const describePlacement = (placement) => {
  if (!placement || !placement.source || placement.source === 'NONE') return null;
  if (placement.source === 'RECEIVING') {
    return { text: 'Receiving area', tag: SOURCE_TAGS.RECEIVING, tone: 'amber' };
  }
  const path = [placement.zoneName, placement.locatorName, placement.binName || placement.binCode]
    .filter(Boolean)
    .join(' / ');
  if (!path) {
    // BIN_DIRECT before the document's bin is chosen.
    return placement.source === 'HEADER'
      ? { text: 'Choose the delivery bin', tag: SOURCE_TAGS.HEADER, tone: 'slate' }
      : null;
  }
  return {
    text: path,
    tag: SOURCE_TAGS[placement.source] || '',
    tone: placement.source === 'MANUAL' ? 'blue' : 'emerald',
  };
};

/** Bins of one warehouse as picker options, labelled "Zone / Rack / Bin", active only. */
export const binOptionsForWarehouse = (bins, zones) => {
  const zoneNames = new Map((zones || []).map(z => [z.id, z.name || z.code]));
  return (bins || [])
    .filter(b => !b.status || String(b.status).toLowerCase() === 'active')
    .map(b => ({
      value: b.id,
      label: [zoneNames.get(b.zoneId), b.locatorName, b.name || b.code].filter(Boolean).join(' / '),
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
};

/**
 * Preview request lines. `lineKey`, `productIdOf` and `itemCodeOf` adapt each screen's row
 * shape; rows that identify no product are skipped.
 */
export const previewLines = (items, { productIdOf = i => i.productId, itemCodeOf = () => null } = {}) =>
  (items || [])
    .map(i => ({
      key: String(i.id),
      productId: productIdOf(i) || null,
      itemCode: itemCodeOf(i) || null,
      binId: pickedBinIdForPayload(i),
    }))
    .filter(l => l.productId || l.itemCode);

/** Stable key of what the preview depends on, so it is only refetched when that changes. */
export const previewSignature = (formData, items, accessors) => JSON.stringify([
  formData?.warehouseId || null,
  formData?.binId || null,
  previewLines(items, accessors).map(l => [l.key, l.productId, l.itemCode, l.binId]),
]);
