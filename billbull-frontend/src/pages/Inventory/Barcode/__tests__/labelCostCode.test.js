import { describe, expect, it } from 'vitest';
import { fetchLabelCosts, labelCostCode, labelCostFor, templateShowsCostCode, withLabelCost } from '../labelCostCode';
import { buildLabelZpl } from '../../../../utils/zebraZpl';

const KEY = 'NEWBODHURQ';

describe('labelCostFor', () => {
    it('prefers the cost carried on the queue entry (purchase line)', () => {
        expect(labelCostFor({ cost: 40, product: { cost: 10 } })).toBe(40);
    });

    it('uses the printed packing cost for a packing barcode', () => {
        const item = {
            productBarcode: 'BOX',
            product: { cost: 10, packings: [{ barcode: 'PC', conversion: 1, cost: 10 }, { barcode: 'BOX', conversion: 12, cost: 115 }] },
        };
        expect(labelCostFor(item)).toBe(115);
    });

    it('never gives a multi-unit packing the base cost', () => {
        const item = { productBarcode: 'BOX', product: { cost: 10, packings: [{ barcode: 'BOX', conversion: 12 }] } };
        expect(labelCostFor(item)).toBeNull();
    });

    it('falls back to the product cost for the base unit', () => {
        expect(labelCostFor({ productBarcode: 'PC', product: { cost: 12.5, packings: [{ barcode: 'PC', conversion: 1 }] } })).toBe(12.5);
        expect(labelCostFor({ product: { cost: 125 } })).toBe(125);
    });

    it('returns null without a positive cost', () => {
        expect(labelCostFor({ product: {} })).toBeNull();
        expect(labelCostFor({ product: { cost: 0 } })).toBeNull();
    });
});

describe('labelCostCode', () => {
    it('encodes with the key', () => {
        expect(labelCostCode({ product: { cost: 125 } }, KEY)).toBe('NEO');
        expect(labelCostCode({ cost: 12.5 }, 'newbodhurq')).toBe('NE.OQ');
    });

    it('prints nothing (never the plain cost) without a valid key', () => {
        expect(labelCostCode({ product: { cost: 125 } }, '')).toBe('');
        expect(labelCostCode({ product: { cost: 125 } }, 'ABC')).toBe('');
    });
});

describe('templateShowsCostCode', () => {
    it('is opt-in: legacy templates without fields do not show cost', () => {
        expect(templateShowsCostCode({})).toBe(false);
        expect(templateShowsCostCode({ fields: { price: true } })).toBe(false);
        expect(templateShowsCostCode({ fields: { costCode: true } })).toBe(true);
    });
});

describe('ZPL', () => {
    it('places the cost code text on the label', () => {
        const zpl = buildLabelZpl({
            labelWidthMm: 50, labelHeightMm: 30,
            fields: [
                { type: 'text', id: 'productName', enabled: true, value: 'Widget' },
                { type: 'barcode', id: 'productBarcode', enabled: true, value: '12345' },
                { type: 'text', id: 'costCode', enabled: true, value: 'NEO' },
            ],
        });
        expect(zpl).toContain('^FDNEO^FS');
    });
});

describe('stock-take cost lookup', () => {
    const aggregates = {
        1: { product: { id: 1 }, pricing: { cost: 125 }, inventory: { packings: [{ barcode: 'P1', conversion: 1, cost: 125 }, { barcode: 'B1', conversion: 6, cost: 700 }] } },
        2: { product: { id: 2 }, pricing: {}, inventory: { packings: [{ barcode: 'P2', conversion: 1 }] } }, // cost masked
    };
    const fetchProduct = async (id) => {
        if (id === 3) throw new Error('404');
        return aggregates[id];
    };

    it('fetches each product once and skips failures and masked costs', async () => {
        const calls = [];
        const costs = await fetchLabelCosts([1, 1, 2, 3, null], async (id) => { calls.push(id); return fetchProduct(id); });
        expect(calls.sort()).toEqual([1, 2, 3]);
        expect([...costs.keys()]).toEqual([1]);
        expect(costs.get(1).cost).toBe(125);
    });

    it('labels a stock-take product with the cost of its printed barcode', async () => {
        const costs = await fetchLabelCosts([1], fetchProduct);
        const base = withLabelCost({ packings: [{ isSale: true, barcode: 'P1' }] }, costs.get(1));
        expect(labelCostCode({ productBarcode: 'P1', product: base }, KEY)).toBe('NEO');
        const box = withLabelCost({ packings: [{ isSale: true, barcode: 'B1' }] }, costs.get(1));
        expect(labelCostCode({ productBarcode: 'B1', product: box }, KEY)).toBe('HQQ');
        // Barcode not among the product's packings: base cost.
        expect(labelCostCode({ productBarcode: 'X', product: withLabelCost({ packings: [] }, costs.get(1)) }, KEY)).toBe('NEO');
    });

    it('leaves the product untouched without cost info', () => {
        const p = { packings: [] };
        expect(withLabelCost(p, undefined)).toBe(p);
    });
});

describe('labelCostCode with prefix / suffix / decimal mark', () => {
    it('prints the full formatted code from the Sales Settings format', () => {
        expect(labelCostCode({ cost: 12.5 }, { key: KEY, prefix: 'Z', suffix: 'A', decimalMark: 'X' })).toBe('ZNEXOQA');
        expect(labelCostCode({ cost: 12.5 }, { key: KEY, decimalMark: 'D' })).toBe('');
    });
});
