import { describe, expect, it } from 'vitest';
import { ageInDays, buildMoveRequest, defaultSelection, rowKey, selectionError } from '../putaway';

const row = (over = {}) => ({
  productId: 1, batchNumber: null, serialNumber: null, expiryDate: null,
  quantity: 6, reservedQuantity: 2, availableQuantity: 4, serialTracked: false,
  homeBinId: 102, ...over,
});

describe('putaway helpers', () => {
  it('keys rows by their stock identity', () => {
    expect(rowKey(row())).toBe('1|-|-|');
    expect(rowKey(row({ batchNumber: 'L1', expiryDate: '2028-01-31' }))).toBe('1|L1|-|2028-01-31');
  });

  it('defaults to moving everything available to the home bin', () => {
    expect(defaultSelection(row())).toEqual({ selected: false, quantity: 4, toBinId: 102, setAsHomeBin: false });
    expect(defaultSelection(row({ availableQuantity: 0, homeBinId: null })).toBinId).toBeNull();
  });

  it('validates a selected row', () => {
    const ok = { selected: true, quantity: 4, toBinId: 102 };
    expect(selectionError(row(), ok, 500)).toBeNull();
    expect(selectionError(row(), { ...ok, selected: false, quantity: 99 }, 500)).toBeNull();
    expect(selectionError(row(), { ...ok, quantity: 5 }, 500)).toBe('Only 4 available');
    expect(selectionError(row(), { ...ok, quantity: 0 }, 500)).toBe('Enter a quantity');
    expect(selectionError(row(), { ...ok, quantity: 1.5 }, 500)).toBe('Enter a quantity');
    expect(selectionError(row(), { ...ok, toBinId: null }, 500)).toBe('Choose a destination bin');
    expect(selectionError(row(), { ...ok, toBinId: 500 }, 500)).toBe('Destination is the same bin');
    expect(selectionError(row({ serialTracked: true, availableQuantity: 1 }), { ...ok, quantity: 1 }, 500)).toBeNull();
  });

  it('builds the request from selected rows only', () => {
    const rows = [row(), row({ productId: 2, batchNumber: 'L1', expiryDate: '2028-01-31' })];
    const selections = {
      [rowKey(rows[0])]: { selected: false, quantity: 4, toBinId: 102 },
      [rowKey(rows[1])]: { selected: true, quantity: '2', toBinId: '103', setAsHomeBin: true },
    };
    expect(buildMoveRequest({ warehouseId: '7', sourceBinId: '500', remarks: '  shelf A  ', rows, selections })).toEqual({
      warehouseId: 7,
      remarks: 'shelf A',
      lines: [{
        productId: 2, batchNumber: 'L1', serialNumber: null, expiryDate: '2028-01-31',
        quantity: 2, fromBinId: 500, toBinId: 103, setAsHomeBin: true,
      }],
    });
  });

  it('computes days in the bin', () => {
    expect(ageInDays('2026-11-20', new Date(2026, 10, 26, 15, 0))).toBe(6);
    expect(ageInDays(null)).toBeNull();
    expect(ageInDays('bad')).toBeNull();
  });
});
