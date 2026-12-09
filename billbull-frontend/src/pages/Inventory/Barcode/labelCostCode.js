import { encodeCostCode, isValidCostCodeKey } from '@billbull/shared/utils/costCode';

/**
 * Cost code on barcode labels: the item's cost written with the shop's letter key from
 * Sales Settings (e.g. NEWBODHURQ: 125 → "NEO"), so staff can read it on the shelf and
 * customers cannot.
 *
 * A label never shows the plain cost. With no usable key, or no known cost for the label's
 * unit, the cost code is simply left off.
 */

const positive = (value) => {
    if (value === null || value === undefined || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : null;
};

/**
 * Cost of the unit this label's barcode belongs to:
 *  1. the cost carried on the queue entry (the purchase line's unit cost when labels were
 *     loaded from a purchase and the barcode is that line's unit),
 *  2. the cost of the packing whose barcode is printed,
 *  3. the product cost, only when the printed barcode is the base unit (no packing matched,
 *     or the matched packing converts 1:1). A box barcode never gets the piece cost.
 * Returns null when none applies.
 */
export const labelCostFor = (item) => {
    if (!item) return null;
    const own = positive(item.cost);
    if (own != null) return own;

    const product = item.product || {};
    const barcode = item.productBarcode || item.barcode || null;
    const packing = barcode && Array.isArray(product.packings)
        ? product.packings.find((p) => p?.barcode === barcode)
        : null;

    const packingCost = positive(packing?.cost);
    if (packingCost != null) return packingCost;

    if (packing) {
        const conversion = Number(packing.conversion ?? packing.baseQty ?? 1);
        if (Number.isFinite(conversion) && conversion > 0 && conversion !== 1) return null;
    }
    return positive(product.cost);
};

/** The encoded cost for a label, or '' when there is no key or no cost. `costCodeFormat` is a key string or a full format (prefix/suffix/decimal mark). */
export const labelCostCode = (item, costCodeFormat) => {
    if (!isValidCostCodeKey(costCodeFormat)) return '';
    const cost = labelCostFor(item);
    return cost == null ? '' : encodeCostCode(cost, costCodeFormat);
};

/**
 * Costs for labels whose source carries none (Stock Taking): fetches each distinct product once
 * through `fetchProduct(id)` (a ProductAggregateResponse) and returns Map(productId → { cost, packings }).
 * At most `concurrency` requests run at a time. A product that fails to load, or whose cost the
 * server masks for this user, is simply missing from the map; its labels print without a cost code.
 */
export const fetchLabelCosts = async (productIds, fetchProduct, concurrency = 6) => {
    const ids = [...new Set((productIds || []).filter((id) => id !== null && id !== undefined && id !== ''))];
    const out = new Map();
    let next = 0;
    const worker = async () => {
        while (next < ids.length) {
            const id = ids[next++];
            try {
                const agg = await fetchProduct(id);
                const cost = positive(agg?.pricing?.cost ?? agg?.product?.cost);
                const packings = Array.isArray(agg?.inventory?.packings) ? agg.inventory.packings : [];
                if (cost != null || packings.some((p) => positive(p?.cost) != null)) {
                    out.set(id, { cost, packings });
                }
            } catch {
                // No cost for this product: its labels print without a cost code.
            }
        }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, ids.length) }, worker));
    return out;
};

/**
 * The stock-take label product with the fetched cost and costed packings merged in. Packings
 * are only added for the cost lookup; the label's printed barcode is set on the entry itself.
 */
export const withLabelCost = (product, costInfo) => {
    if (!costInfo) return product;
    const known = Array.isArray(product?.packings) ? product.packings : [];
    const extra = costInfo.packings.filter((p) => p?.barcode && !known.some((k) => k?.barcode === p.barcode));
    const merged = known.map((k) => {
        const match = costInfo.packings.find((p) => p?.barcode && p.barcode === k?.barcode);
        return match ? { ...k, cost: match.cost, conversion: match.conversion, baseQty: match.baseQty } : k;
    });
    return { ...product, cost: costInfo.cost, packings: [...merged, ...extra] };
};

/** Cost code is opt-in: it prints only when the template explicitly enables it. */
export const templateShowsCostCode = (template) => {
    const fields = template?.fields;
    return !!fields && typeof fields === 'object' && (fields.costCode === true || fields.costCode === 'true');
};
