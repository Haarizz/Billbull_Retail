import { describe, expect, it } from 'vitest';
import {
  LOCATION_MODES,
  binOptionsForWarehouse,
  describePlacement,
  receivingLocationError,
  receivingLocationHint,
  pickedBinIdForPayload,
  pickedBinIdFromServer,
  placementFromServerLine,
  previewSignature,
  previewLines,
  partialLocationMessage,
} from '../receivingLocation';

describe('receivingLocationError', () => {
  const full = { warehouseId: 7, zoneId: 1, locatorId: 2, binId: 3 };

  it('always needs a warehouse', () => {
    for (const mode of [...Object.values(LOCATION_MODES), null]) {
      expect(receivingLocationError({}, mode)).toBe('Select a warehouse to continue');
    }
  });

  it('only BIN_DIRECT insists on zone, locator and bin', () => {
    expect(receivingLocationError({ warehouseId: 7 }, LOCATION_MODES.BIN_DIRECT)).toBe('Select a zone within the warehouse');
    expect(receivingLocationError({ warehouseId: 7, zoneId: 1 }, LOCATION_MODES.BIN_DIRECT)).toBe('Select a locator (aisle / rack)');
    expect(receivingLocationError({ warehouseId: 7, zoneId: 1, locatorId: 2 }, LOCATION_MODES.BIN_DIRECT))
      .toBe('Select a bin to complete the delivery location');
    expect(receivingLocationError(full, LOCATION_MODES.BIN_DIRECT)).toBeNull();
  });

  it('BIN_MANAGED, WAREHOUSE_ONLY and an unknown mode accept a warehouse alone', () => {
    expect(receivingLocationError({ warehouseId: 7 }, LOCATION_MODES.BIN_MANAGED)).toBeNull();
    expect(receivingLocationError({ warehouseId: 7 }, LOCATION_MODES.WAREHOUSE_ONLY)).toBeNull();
    expect(receivingLocationError({ warehouseId: 7 }, null)).toBeNull();
  });

  it('hint text follows the mode', () => {
    expect(receivingLocationHint(LOCATION_MODES.BIN_DIRECT)).toBe('(bin required)');
    expect(receivingLocationHint(LOCATION_MODES.BIN_MANAGED)).toMatch(/bin optional/);
    expect(receivingLocationHint(null)).toBe('');
  });
});

describe('picked bins', () => {
  it('sends only an explicit pick', () => {
    expect(pickedBinIdForPayload({ pickedBinId: '12' })).toBe(12);
    expect(pickedBinIdForPayload({ pickedBinId: null })).toBeNull();
    expect(pickedBinIdForPayload({})).toBeNull();
    // A resolved (automatic) bin from the server is not a pick.
    expect(pickedBinIdForPayload({ binId: 5, binSource: 'HOME_BIN' })).toBeNull();
  });

  it('keeps a loaded bin only when the user picked it', () => {
    expect(pickedBinIdFromServer({ binId: 5, binSource: 'MANUAL' })).toBe(5);
    expect(pickedBinIdFromServer({ binId: 5, binSource: 'HOME_BIN' })).toBeNull();
    expect(pickedBinIdFromServer({ binId: 5, binSource: 'RECEIVING' })).toBeNull();
    expect(pickedBinIdFromServer({ binId: null, binSource: 'MANUAL' })).toBeNull();
  });
});

describe('describePlacement', () => {
  const at = (source) => ({ source, zoneName: 'Zone A', locatorName: 'Aisle 1 Rack A', binName: 'Bin 01' });

  it('labels each source', () => {
    expect(describePlacement(at('HOME_BIN'))).toEqual({ text: 'Zone A / Aisle 1 Rack A / Bin 01', tag: 'home bin', tone: 'emerald' });
    expect(describePlacement(at('MANUAL'))).toMatchObject({ tag: 'picked', tone: 'blue' });
    expect(describePlacement(at('HEADER'))).toMatchObject({ tag: 'default bin' });
  });

  it('shows the receiving area even before its bin exists', () => {
    expect(describePlacement({ source: 'RECEIVING', binId: null }))
      .toEqual({ text: 'Receiving area', tag: 'put away later', tone: 'amber' });
  });

  it('shows nothing for warehouse-only lines or missing data', () => {
    expect(describePlacement({ source: 'NONE' })).toBeNull();
    expect(describePlacement(null)).toBeNull();
  });

  it('asks for the delivery bin when BIN_DIRECT has no header bin yet', () => {
    expect(describePlacement({ source: 'HEADER', binId: null })).toMatchObject({ text: 'Choose the delivery bin' });
  });

  it('reads a posted line from its stored fields', () => {
    const line = { binId: 9, binCode: 'RCV-7', binName: 'Receiving', zoneName: 'Receiving Area', locatorName: 'Receiving', binSource: 'RECEIVING' };
    expect(placementFromServerLine(line)).toMatchObject({ binId: 9, source: 'RECEIVING' });
    expect(placementFromServerLine({ binId: 9 })).toBeNull();
  });
});

describe('binOptionsForWarehouse', () => {
  it('labels active bins as Zone / Rack / Bin, sorted', () => {
    const zones = [{ id: 1, name: 'Zone B' }, { id: 2, name: 'Zone A' }];
    const bins = [
      { id: 10, code: 'B-01', name: 'Bin 01', zoneId: 1, locatorName: 'Rack 1', status: 'Active' },
      { id: 11, code: 'A-01', name: 'Bin 01', zoneId: 2, locatorName: 'Rack 1', status: 'Active' },
      { id: 12, code: 'A-02', name: 'Bin 02', zoneId: 2, locatorName: 'Rack 1', status: 'Inactive' },
    ];
    expect(binOptionsForWarehouse(bins, zones)).toEqual([
      { value: 11, label: 'Zone A / Rack 1 / Bin 01' },
      { value: 10, label: 'Zone B / Rack 1 / Bin 01' },
    ]);
  });
});

describe('previewSignature', () => {
  const base = { warehouseId: 7, binId: null };
  const items = [{ id: 1, productId: 5, pickedBinId: null, received: 3 }];

  it('ignores fields the preview does not depend on', () => {
    expect(previewSignature(base, items))
      .toBe(previewSignature(base, [{ ...items[0], received: 99, name: 'renamed' }]));
  });

  it('changes when the warehouse, header bin, products or picks change', () => {
    const sig = previewSignature(base, items);
    expect(previewSignature({ ...base, warehouseId: 8 }, items)).not.toBe(sig);
    expect(previewSignature({ ...base, binId: 3 }, items)).not.toBe(sig);
    expect(previewSignature(base, [{ ...items[0], productId: 6 }])).not.toBe(sig);
    expect(previewSignature(base, [{ ...items[0], pickedBinId: 4 }])).not.toBe(sig);
  });

  it('skips rows without a product', () => {
    expect(previewSignature(base, [...items, { id: 2, productId: null }])).toBe(previewSignature(base, items));
  });
});

describe('documents that post no stock (invoice against a GRN)', () => {
  it('need only the warehouse even in BIN_DIRECT', () => {
    expect(receivingLocationError({ warehouseId: 7 }, LOCATION_MODES.BIN_DIRECT, { postsStock: false })).toBeNull();
    expect(receivingLocationError({}, LOCATION_MODES.BIN_DIRECT, { postsStock: false })).toBe('Select a warehouse to continue');
    expect(receivingLocationHint(LOCATION_MODES.BIN_DIRECT, { postsStock: false })).toMatch(/GRN already placed/);
  });
});

describe('partialLocationMessage', () => {
  it('nudges towards a full path only in BIN_DIRECT on the same warehouse', () => {
    expect(partialLocationMessage({ warehouseId: 7 }, LOCATION_MODES.BIN_DIRECT)).toBe('Select a zone, locator, and bin');
    expect(partialLocationMessage({ warehouseId: 7, zoneId: 1 }, LOCATION_MODES.BIN_DIRECT)).toBe('Select a locator, then a bin');
    expect(partialLocationMessage({ warehouseId: 7, zoneId: 1, locatorId: 2 }, LOCATION_MODES.BIN_DIRECT))
      .toBe('Select a bin to complete the location');
    expect(partialLocationMessage({ warehouseId: 7, binId: 3 }, LOCATION_MODES.BIN_DIRECT)).toBeNull();
    expect(partialLocationMessage({ warehouseId: 7 }, LOCATION_MODES.BIN_MANAGED)).toBeNull();
    expect(partialLocationMessage({ warehouseId: 8 }, LOCATION_MODES.BIN_DIRECT, { sameWarehouse: false })).toBeNull();
    expect(partialLocationMessage({ warehouseId: 7 }, LOCATION_MODES.BIN_DIRECT, { postsStock: false })).toBeNull();
  });
});

describe('previewLines', () => {
  it('identifies invoice rows by item code when they carry no product id', () => {
    const rows = [{ id: 1, code: 'A1', pickedBinId: 4 }, { id: 2, code: '' }];
    expect(previewLines(rows, { productIdOf: () => null, itemCodeOf: r => r.code }))
      .toEqual([{ key: '1', productId: null, itemCode: 'A1', binId: 4 }]);
  });
});
