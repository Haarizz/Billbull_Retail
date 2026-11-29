import { describe, expect, it } from 'vitest';
import { defaultScanQuantity, matchRowsForProducts, matchScannedBin, matchScannedItemLocally } from '../scanPutaway';

const rows = [
  { productId: 1, productCode: 'A1', batchNumber: 'LOT-1', serialNumber: null, availableQuantity: 1 },
  { productId: 1, productCode: 'A1', batchNumber: 'LOT-2', serialNumber: null, availableQuantity: 1 },
  { productId: 2, productCode: 'B2', batchNumber: null, serialNumber: 'SN-9', availableQuantity: 1, serialTracked: true },
  { productId: 3, productCode: 'C3', batchNumber: null, serialNumber: null, availableQuantity: 0 },
];

describe('scan putaway matching', () => {
  it('prefers serial, then batch, then product code', () => {
    expect(matchScannedItemLocally(rows, 'sn-9')).toEqual([rows[2]]);
    expect(matchScannedItemLocally(rows, 'LOT-2')).toEqual([rows[1]]);
    expect(matchScannedItemLocally(rows, ' a1 ')).toEqual([rows[0], rows[1]]);
  });

  it('never offers rows with nothing available', () => {
    expect(matchScannedItemLocally(rows, 'C3')).toEqual([]);
    expect(matchScannedItemLocally(rows, '')).toEqual([]);
  });

  it('maps barcode lookup results (aggregate or flat) onto rows', () => {
    expect(matchRowsForProducts(rows, [{ product: { id: 2 } }])).toEqual([rows[2]]);
    expect(matchRowsForProducts(rows, [{ code: 'a1' }])).toEqual([rows[0], rows[1]]);
    expect(matchRowsForProducts(rows, [{ product: { id: 3 } }])).toEqual([]);
  });

  it('finds a bin by code, then name, skipping the source and inactive bins', () => {
    const bins = [
      { id: 5, code: 'RCV-7', name: 'Receiving' },
      { id: 1, code: 'BIN01', name: 'Bin 01' },
      { id: 2, code: 'BIN02', name: 'Bin 02', status: 'Inactive' },
    ];
    expect(matchScannedBin(bins, 'bin01')?.id).toBe(1);
    expect(matchScannedBin(bins, 'Bin 01')?.id).toBe(1);
    expect(matchScannedBin(bins, 'RCV-7', 5)).toBeNull();
    expect(matchScannedBin(bins, 'BIN02')).toBeNull();
  });

  it('defaults serials to one unit', () => {
    expect(defaultScanQuantity(rows[2])).toBe(1);
    expect(defaultScanQuantity({ availableQuantity: 4 })).toBe(4);
  });
});
