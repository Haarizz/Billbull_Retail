// Warehouse location control (backend: inventory.warehouse.LocationControlMode). Set
// tenant-wide in Inventory Settings and overridable per warehouse.
//   WAREHOUSE_ONLY - no bins; stock is held at warehouse level.
//   BIN_MANAGED    - purchases pick the warehouse only; each line goes to the bin picked on it,
//                    else the product's home bin, else the document's default bin, else the
//                    warehouse's Receiving area.
//   BIN_DIRECT     - every receipt must name zone, rack and bin (previous behaviour).

export const LOCATION_MODES = Object.freeze({
  WAREHOUSE_ONLY: 'WAREHOUSE_ONLY',
  BIN_MANAGED: 'BIN_MANAGED',
  BIN_DIRECT: 'BIN_DIRECT',
});

/** Warehouse setting that means "use the tenant default". */
export const INHERIT_LOCATION_MODE = 'INHERIT';

export const LOCATION_MODE_OPTIONS = [
  {
    value: LOCATION_MODES.BIN_MANAGED,
    label: 'Product home bin, else Receiving',
    hint: 'Purchases pick the warehouse only. Items go to their home bin; others wait in the Receiving area for putaway.',
  },
  {
    value: LOCATION_MODES.BIN_DIRECT,
    label: 'Pick a bin on every receipt',
    hint: 'Each receipt must name zone, rack and bin (previous behaviour).',
  },
  {
    value: LOCATION_MODES.WAREHOUSE_ONLY,
    label: 'Warehouse only (no bins)',
    hint: 'Stock is held at warehouse level. Bins are not used.',
  },
];

export const locationModeLabel = (mode) =>
  LOCATION_MODE_OPTIONS.find(o => o.value === mode)?.label || mode || '';

export const locationModeHint = (mode) =>
  LOCATION_MODE_OPTIONS.find(o => o.value === mode)?.hint || '';
