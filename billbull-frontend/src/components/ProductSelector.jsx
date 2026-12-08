
import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
    Search, Plus, Sparkles, X, Box, Loader2, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight,
    Clock, Package, Tag, MapPin, LayoutList, LayoutGrid, Filter, ArrowUpDown, Barcode, Layers,
    ShieldCheck, CalendarClock, Hash, Percent, AlertTriangle, ShoppingCart, Boxes, Info, Truck,
} from 'lucide-react';
import { getProductRackLocation } from '@billbull/shared/utils/productRackLocation';
import { getImageUrl } from '@billbull/shared/utils/urlUtils';
import { getProductsList, getProductById } from '@billbull/shared/api/productsApi';
import { getDepartments } from '@billbull/shared/api/departmentsApi';
import { getBrands } from '@billbull/shared/api/brandsApi';
import { getStockAvailability } from '@billbull/shared/api/stockAvailabilityApi';
import QuickAddProductModal from '@billbull/shared/components/inventory/QuickAddProductModal';
import CurrencyAmount from '@billbull/shared/components/CurrencyAmount';
import CostValue from '@billbull/shared/components/CostValue';
import toast from 'react-hot-toast';
import { pickSalesItemPrice } from '../utils/salesPricing';
import { useBranch } from '@billbull/shared/context/BranchContext';
const PAGE_SIZE = 15;
const RECENT_KEY = 'billbull_recent_products';
const MAX_RECENT = 5;
const VIEW_KEY = 'billbull_product_selector_view';
const SORT_KEY = 'billbull_product_selector_sort';
const SORT_OPTIONS = [
    { value: 'name', label: 'Name (A – Z)' },
    { value: 'code', label: 'Item code' },
    { value: 'latest', label: 'Newest first' },
];
const LOW_STOCK_LIMIT = 10;

const readPref = (key, allowed, fallback) => {
    try {
        const value = localStorage.getItem(key);
        return allowed.includes(value) ? value : fallback;
    } catch {
        return fallback;
    }
};

const writePref = (key, value) => {
    try { localStorage.setItem(key, value); } catch { /* private mode */ }
};

const asList = (data) => (Array.isArray(data) ? data : Array.isArray(data?.content) ? data.content : []);

const toFiniteNumber = (value) => {
    if (value == null || value === '') return null;
    const n = parseFloat(value);
    return Number.isFinite(n) ? n : null;
};

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Bolds the part of `text` that matches the search term. */
const Highlight = ({ text, query }) => {
    const value = text == null ? '' : String(text);
    const term = (query || '').trim();
    if (!term || !value) return value;
    const parts = value.split(new RegExp(`(${escapeRegExp(term)})`, 'ig'));
    return parts.map((part, i) => (
        part.toLowerCase() === term.toLowerCase()
            ? <mark key={i} className="bg-amber-100 text-slate-900 rounded-sm px-0.5">{part}</mark>
            : <React.Fragment key={i}>{part}</React.Fragment>
    ));
};

const stockState = (stock) => {
    if (stock > LOW_STOCK_LIMIT) return { key: 'ok', label: 'In stock', dot: 'bg-emerald-500', text: 'text-emerald-700', chip: 'bg-emerald-50 text-emerald-700 border-emerald-100' };
    if (stock > 0) return { key: 'low', label: 'Low stock', dot: 'bg-amber-500', text: 'text-amber-600', chip: 'bg-amber-50 text-amber-700 border-amber-100' };
    return { key: 'out', label: 'Out of stock', dot: 'bg-red-500', text: 'text-red-600', chip: 'bg-red-50 text-red-600 border-red-100' };
};

// ── Helpers ───────────────────────────────────────────────────────────────────

const normalizeProductId = (value) => {
    const numericId = Number(value);
    return Number.isInteger(numericId) && numericId > 0 ? numericId : null;
};

const normalizeRecentIds = (value) => {
    if (!Array.isArray(value)) return [];

    const normalizedIds = value
        .map(item => {
            if (item == null) return null;
            if (typeof item === 'object') return normalizeProductId(item.id ?? item.productId);
            return normalizeProductId(item);
        })
        .filter(Boolean);

    return [...new Set(normalizedIds)].slice(0, MAX_RECENT);
};

const persistRecentIds = (ids) => {
    try {
        localStorage.setItem(RECENT_KEY, JSON.stringify(normalizeRecentIds(ids)));
    } catch {
        // Ignore localStorage write failures in private mode or restricted browsers.
    }
};

const getRecentIds = () => {
    try {
        const stored = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
        const normalizedIds = normalizeRecentIds(stored);

        // Migrate older localStorage entries that stored full product snapshots.
        if (JSON.stringify(stored) !== JSON.stringify(normalizedIds)) {
            persistRecentIds(normalizedIds);
        }

        return normalizedIds;
    } catch {
        return [];
    }
};

const normalizeRecentProduct = (product, detail = null) => {
    const detailProduct = detail?.product || {};
    const detailPricing = detail?.effectivePricing || detail?.pricing || null;
    const primaryUnitName = detail?.inventory?.defaultUnit?.name || '';
    const detailPackings = Array.isArray(detail?.inventory?.packings) ? detail.inventory.packings : [];
    const derivedUnits = detailPackings
        .map(packing => packing?.unitName || packing?.unit?.name)
        .filter(Boolean);
    const derivedConversions = detailPackings.reduce((acc, packing) => {
        const unitName = packing?.unitName || packing?.unit?.name;
        if (unitName && packing?.conversion != null) acc[unitName] = packing.conversion;
        return acc;
    }, {});
    const derivedPrices = detailPackings.reduce((acc, packing) => {
        const unitName = packing?.unitName || packing?.unit?.name;
        if (unitName && packing?.price != null) acc[unitName] = packing.price;
        return acc;
    }, {});
    const derivedCosts = detailPackings.reduce((acc, packing) => {
        const unitName = packing?.unitName || packing?.unit?.name;
        if (unitName && packing?.cost != null) acc[unitName] = packing.cost;
        return acc;
    }, {});
    const normalizedId = normalizeProductId(product?.id ?? detailProduct?.id);
    const primaryBarcode = detail?.inventory?.packings?.find?.(packing => packing?.barcode)?.barcode || '';
    const primaryImage =
        detail?.primaryImage ||
        detailProduct?.primaryImage ||
        product?.primaryImage ||
        product?.image ||
        '';

    return {
        ...detailProduct,
        ...product,
        id: normalizedId,
        name: detailProduct?.name || product?.name || '',
        code: detailProduct?.code || product?.code || '',
        sku: detailProduct?.sku || product?.sku || detailProduct?.code || product?.code || '',
        description:
            detailProduct?.shortDesc ||
            detailProduct?.description ||
            product?.description ||
            product?.shortDesc ||
            detailProduct?.name ||
            product?.name ||
            '',
        image: primaryImage,
        primaryImage,
        barcode: product?.barcode || primaryBarcode || '',
        cost: detailPricing?.cost ?? product?.cost ?? null,
        retailPrice: detailPricing?.retailPrice ?? product?.retailPrice ?? product?.sellingPrice ?? null,
        sellingPrice: detailPricing?.retailPrice ?? product?.sellingPrice ?? product?.retailPrice ?? null,
        // Expose min/max sale prices so the configured Sales Item Price
        // Policy (RETAIL / MAX_SALE / MIN_SALE) can pick the right default.
        minPrice: detailPricing?.minPrice ?? product?.minPrice ?? null,
        maxPrice: detailPricing?.maxPrice ?? product?.maxPrice ?? null,
        stock: product?.stock ?? detailProduct?.stock ?? 0,
        isSerial: Boolean(detailProduct?.isSerial ?? product?.isSerial),
        isBatch: Boolean(detailProduct?.isBatch ?? product?.isBatch),
        category:
            product?.category ||
            product?.departmentName ||
            detailProduct?.category ||
            detailProduct?.department?.name ||
            'General',
        departmentName: product?.departmentName || detailProduct?.department?.name || null,
        // GET /api/products/{id} returns the raw entity, whose `brand` is an object.
        // Callers send brand on as a String (e.g. QuotationItem.brandName), so expose the name.
        brandName: product?.brandName || detailProduct?.brandName || detailProduct?.brand?.name || null,
        unitName: product?.unitName || detailProduct?.unitName || detailProduct?.unit || primaryUnitName || '',
        availableUnits: product?.availableUnits || derivedUnits,
        unitConversions: product?.unitConversions || derivedConversions,
        unitPrices: product?.unitPrices || derivedPrices,
        unitCosts: product?.unitCosts || derivedCosts,
        pricing: detailPricing || product?.pricing || null,
        inventory: detail?.inventory || product?.inventory || null,
        packings: product?.packings || detail?.inventory?.packings || [],
    };
};

const saveRecent = (product) => {
    const productId = normalizeProductId(product?.id);
    if (!productId) return [];

    const next = [productId, ...getRecentIds().filter(id => id !== productId)].slice(0, MAX_RECENT);
    persistRecentIds(next);
    return next;
};

// ── Skeleton ──────────────────────────────────────────────────────────────────

const SkeletonRow = () => (
    <div className="flex items-center gap-3 px-3 py-3 border-b border-slate-100 animate-pulse">
        <div className="w-9 h-9 shrink-0 bg-slate-200 rounded-md" />
        <div className="flex-1 space-y-1.5">
            <div className="h-2.5 bg-slate-200 rounded w-24" />
            <div className="h-3.5 bg-slate-200 rounded w-2/3" />
        </div>
        <div className="h-3 bg-slate-200 rounded w-20" />
        <div className="h-3 bg-slate-200 rounded w-12" />
        <div className="h-4 bg-slate-200 rounded w-16" />
        <div className="h-7 bg-slate-200 rounded w-20" />
    </div>
);

// ── Presentational pieces ─────────────────────────────────────────────────────

const Thumb = ({ product, size = 'w-9 h-9', icon = 16 }) => (
    <div className={`${size} rounded-md bg-slate-50 border border-slate-100 flex items-center justify-center shrink-0 overflow-hidden`}>
        {product.image ? (
            <img src={getImageUrl(product.image)} alt={product.name} className="w-full h-full object-cover" />
        ) : (
            <Package size={icon} className="text-slate-300" />
        )}
    </div>
);

const RackLocation = ({ rack, className = '', stacked = false }) => (
    stacked ? (
        // Narrow table column: zone and locator on their own lines so neither is cut off.
        <span className={`flex items-start gap-1 text-slate-500 min-w-0 leading-tight ${className}`} data-testid="product-rack-location">
            <MapPin size={12} className="text-slate-400 shrink-0 mt-0.5" />
            <span className="min-w-0">
                <span className="block truncate">Zone: <span className="font-semibold text-slate-700">{rack.zone || '-'}</span></span>
                <span className="block truncate">Locator: <span className="font-semibold text-slate-700">{rack.locator || '-'}</span></span>
            </span>
        </span>
    ) : (
        <span className={`flex items-center gap-1 text-slate-500 min-w-0 ${className}`} data-testid="product-rack-location">
            <MapPin size={12} className="text-slate-400 shrink-0" />
            <span className="truncate">
                Zone: <span className="font-semibold text-slate-700">{rack.zone || '-'}</span>
                <span className="text-slate-300 mx-1">|</span>
                Locator: <span className="font-semibold text-slate-700">{rack.locator || '-'}</span>
            </span>
        </span>
    )
);

const TrackingFlags = ({ product }) => (
    <>
        {product.isSerial && (
            <span className="inline-flex items-center gap-0.5 text-[9px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-violet-50 text-violet-700 border border-violet-100" title="Serial tracked">
                <Hash size={9} /> Serial
            </span>
        )}
        {product.isBatch && (
            <span className="inline-flex items-center gap-0.5 text-[9px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-100" title="Batch tracked">
                <Layers size={9} /> Batch
            </span>
        )}
        {product.expiryEnabled && (
            <span className="inline-flex items-center gap-0.5 text-[9px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-100" title={product.fefoEnabled ? 'Expiry tracked · FEFO' : 'Expiry tracked'}>
                <CalendarClock size={9} /> {product.fefoEnabled ? 'FEFO' : 'Expiry'}
            </span>
        )}
        {product.productType && product.productType !== 'GOODS' && product.productType !== 'STOCK' && (
            <span className="text-[9px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200">
                {String(product.productType).replace(/_/g, ' ').toLowerCase()}
            </span>
        )}
    </>
);

const DetailRow = ({ label, children }) => (
    <div className="flex items-center justify-between gap-3 py-1.5 border-b border-dashed border-slate-100 last:border-0">
        <span className="text-[11px] text-slate-500">{label}</span>
        <span className="text-[12px] font-semibold text-slate-800 text-right min-w-0 truncate">{children}</span>
    </div>
);

// ── Main Component ────────────────────────────────────────────────────────────

/**
 * ProductSelector — ERP-grade server-side search + pagination.
 *
 * Features:
 *  • Self-fetching (no products prop needed)
 *  • AbortController — cancels stale requests, prevents race-condition overwrites
 *  • Debounced search (350 ms), page auto-resets to 0 on every new search
 *  • Keyboard nav: ↑↓ arrows, Enter to add highlighted item, Esc to close
 *  • Stock-aware badges: green > 10, orange > 0, red = out-of-stock
 *  • Out-of-stock cards dimmed but still selectable
 *  • Recently-selected memory (last 5, via localStorage), shown on empty search
 *  • Skeleton cards on first load; spinner overlay on subsequent fetches
 *  • Stable min-height + always-rendered footer — no layout shift
 */
const ProductSelector = ({
    isOpen,
    onClose,
    onSelect,
    onInlineAdd = null,
    title = 'Select Items from Products / Services',
    actionLabel = 'Add to Quotation',
    mode = 'sales',
    warehouseId = null,
    customFetchFn = null,  // (search, page, pageSize, signal) => Promise<{ content, totalPages, totalElements }>
    // Configured Sales Item Price Policy (RETAIL / MAX_SALE / MIN_SALE).
    // When set, the inline-entry default price uses this master field
    // instead of the legacy retailPrice. Ignored in 'purchase' mode.
    salesItemPricePolicy = null,
    // Sales Settings cost display ({ mode, key } from salesCostDisplay()); NORMAL when omitted.
    // COST_CODE writes the card's cost in the shop's letter code and drops the GP %, which with
    // the price beside it would give the cost away. Ignored in 'purchase' mode.
    costDisplay = null,
    // FAST-ENTRY: when the parent opens the selector with a pre-typed
    // string (from the in-row inline search), seed the search and force
    // the first fetch with that query instead of an empty list.
    initialSearch = '',
}) => {
    const [searchQuery, setSearchQuery] = useState('');
    const [products, setProducts] = useState([]);
    const [totalFound, setTotalFound] = useState(0);
    const [loading, setLoading] = useState(false);
    const [initialLoad, setInitialLoad] = useState(true);
    const [page, setPage] = useState(0);
    const [totalPages, setTotalPages] = useState(0);
    const [focusedIdx, setFocusedIdx] = useState(-1);   // keyboard nav index
    const [recentProducts, setRecentProducts] = useState([]);
    const [showQuickAdd, setShowQuickAdd] = useState(false);
    const [selectedProduct, setSelectedProduct] = useState(null);
    const [entryQty, setEntryQty] = useState('1');
    const [entryPrice, setEntryPrice] = useState('');
    const [entryDisc, setEntryDisc] = useState('0');
    const [hoverIdx, setHoverIdx] = useState(null);     // mouse preview (does not move the keyboard focus)
    const [viewMode, setViewMode] = useState(() => readPref(VIEW_KEY, ['table', 'cards'], 'table'));
    const [sortKey, setSortKey] = useState(() => readPref(SORT_KEY, SORT_OPTIONS.map(o => o.value), 'name'));
    const [departmentId, setDepartmentId] = useState('');
    const [brandId, setBrandId] = useState('');
    const [departments, setDepartments] = useState([]);
    const [brands, setBrands] = useState([]);
    const { activeBranchId } = useBranch();

    // Department / brand / sort go to the server (the list is paginated there). A custom
    // fetch function has its own query contract, so the filters are hidden for it.
    const filtersEnabled = !customFetchFn;
    const filtersRef = useRef({ departmentId: '', brandId: '', sort: 'name' });
    const lookupsLoadedRef = useRef(false);
    const incomingCacheRef = useRef(new Map());          // itemCode → 'loading' | 'done'
    const [incomingByCode, setIncomingByCode] = useState({});
    const prevFilterKeyRef = useRef(null);

    const debounceRef = useRef(null);
    const abortRef = useRef(null);   // AbortController for current in-flight request
    const searchInputRef = useRef(null);
    const listRef = useRef(null);
    const qtyInputRef = useRef(null);
    const priceInputRef = useRef(null);
    const discInputRef = useRef(null);

    const inlineEntryEnabled = typeof onInlineAdd === 'function';
    const priceLabel = mode === 'purchase' ? 'Cost' : 'Price';

    // Keep the filter ref current before any other effect in this render fetches.
    useEffect(() => {
        filtersRef.current = { departmentId, brandId, sort: sortKey };
    });

    // ── Fetch (with AbortController) ─────────────────────────────────────────
    const fetchProducts = useCallback(async (query, pageNum, whId) => {
        if (abortRef.current) abortRef.current.abort();
        const controller = new AbortController();
        abortRef.current = controller;

        setLoading(true);
        setHoverIdx(null);
        try {
            const filters = filtersRef.current;
            const data = customFetchFn
                ? await customFetchFn(query, pageNum, PAGE_SIZE, controller.signal)
                : await getProductsList(
                    pageNum, PAGE_SIZE, query, controller.signal, whId,
                    filters.departmentId || null, filters.brandId || null, null, null, filters.sort || null,
                );
            setProducts(data.content || []);
            setTotalFound(data.totalElements || 0);
            setTotalPages(data.totalPages || 0);
            setPage(data.page ?? pageNum);
            setFocusedIdx((data.content || []).length > 0 ? 0 : -1);
        } catch (err) {
            if (err.name !== 'AbortError' && err.name !== 'CanceledError') {
                console.error('ProductSelector fetch error:', err);
            }
        } finally {
            if (abortRef.current === controller) {
                setLoading(false);
                setInitialLoad(false);
            }
        }
    }, [customFetchFn]);

    const loadRecentProducts = useCallback(async (isActive = () => true) => {
        const recentIds = getRecentIds();
        if (!recentIds.length) {
            if (isActive()) setRecentProducts([]);
            return;
        }

        const detailResults = await Promise.all(
            recentIds.map(async (id) => {
                try {
                    const detail = await getProductById(id);
                    return normalizeRecentProduct({ id }, detail);
                } catch (error) {
                    console.error(`Failed to refresh recent product ${id}:`, error);
                    return null;
                }
            })
        );

        const detailMap = new Map(
            detailResults
                .filter(product => Number.isInteger(product?.id))
                .map(product => [product.id, product])
        );
        const nextRecentProducts = recentIds
            .map(id => detailMap.get(id))
            .filter(Boolean)
            .slice(0, MAX_RECENT);

        persistRecentIds(nextRecentProducts.map(product => product.id));

        if (isActive()) {
            setRecentProducts(nextRecentProducts);
        }
    }, []);

    const syncRecentProducts = useCallback((product) => {
        const normalizedProduct = normalizeRecentProduct(product);
        setRecentProducts(prev => [
            normalizedProduct,
            ...prev.filter(item => item.id !== normalizedProduct.id)
        ].slice(0, MAX_RECENT));
    }, []);

    const clearInlineEntry = useCallback((nextSearch = '') => {
        setSelectedProduct(null);
        setEntryQty('1');
        setEntryPrice('');
        setEntryDisc('0');
        setSearchQuery(nextSearch);
        setTimeout(() => searchInputRef.current?.focus(), 60);
    }, []);

    const getInlineDefaults = useCallback((product) => {
        const normalizedProduct = normalizeRecentProduct(product);
        // In sales mode, honour the configured Sales Item Price Policy
        // (RETAIL / MAX_SALE / MIN_SALE) — picks the matching master field
        // and falls back to retail → selling. Purchase mode keeps using cost.
        const rawDefaultPrice = mode === 'purchase'
            ? normalizedProduct.cost
            : pickSalesItemPrice(normalizedProduct, salesItemPricePolicy);
        const parsedDefaultPrice = parseFloat(rawDefaultPrice);
        const parsedDefaultDiscount = parseFloat(normalizedProduct.maxDiscount ?? 0);

        return {
            normalizedProduct,
            qty: 1,
            price: Number.isFinite(parsedDefaultPrice) ? parsedDefaultPrice : 0,
            disc: Number.isFinite(parsedDefaultDiscount) ? parsedDefaultDiscount : 0,
        };
    }, [mode, salesItemPricePolicy]);

    const primeInlineEntry = useCallback((product) => {
        const defaults = getInlineDefaults(product);

        setSelectedProduct(defaults.normalizedProduct);
        setEntryQty(String(defaults.qty));
        setEntryPrice(String(defaults.price));
        setEntryDisc(String(defaults.disc));
        setTimeout(() => qtyInputRef.current?.focus(), 60);
    }, [getInlineDefaults]);

    const handleImmediateSelect = useCallback((product) => {
        saveRecent(product);
        syncRecentProducts(product);
        onSelect(product);
        onClose(); // ✅ Force close modal after immediate selection
    }, [onSelect, syncRecentProducts, onClose]);

    const handleInlineAdd = useCallback(() => {
        if (!selectedProduct || !inlineEntryEnabled) return;

        const parsedQty = parseFloat(entryQty) || 1;
        const parsedPrice = parseFloat(entryPrice) || 0;
        const parsedDisc = parseFloat(entryDisc) || 0;

        onInlineAdd(selectedProduct, parsedQty, parsedPrice, parsedDisc);
        saveRecent(selectedProduct);
        syncRecentProducts(selectedProduct);
        clearInlineEntry('');
        fetchProducts('', 0, warehouseId);
    }, [
        clearInlineEntry,
        entryDisc,
        entryPrice,
        entryQty,
        fetchProducts,
        inlineEntryEnabled,
        onInlineAdd,
        selectedProduct,
        syncRecentProducts,
        warehouseId,
    ]);

    const handleInlineButtonAdd = useCallback((product) => {
        // ✅ ALWAYS call handleImmediateSelect for the card's "Select" button.
        // This ensures clicking the button closes the modal and adds the item.
        handleImmediateSelect(product);
    }, [handleImmediateSelect]);

    // Reset + load when modal opens; clean up on close
    useEffect(() => {
        let active = true;

        if (isOpen) {
            // FAST-ENTRY: honour pre-typed search from the in-row input.
            const seed = typeof initialSearch === 'string' ? initialSearch : '';
            setSearchQuery(seed);
            setPage(0);
            setInitialLoad(true);
            setProducts([]);
            setFocusedIdx(-1);
            setRecentProducts([]);
            setSelectedProduct(null);
            setEntryQty('1');
            setEntryPrice('');
            setEntryDisc('0');
            loadRecentProducts(() => active);
            fetchProducts(seed, 0, warehouseId);
            setTimeout(() => searchInputRef.current?.focus(), 50);
        } else {
            // Cancel any in-flight request when modal is closed
            if (abortRef.current) abortRef.current.abort();
            setProducts([]);
            setTotalFound(0);
            setTotalPages(0);
            setInitialLoad(true);
            setRecentProducts([]);
            setSelectedProduct(null);
            setEntryQty('1');
            setEntryPrice('');
            setEntryDisc('0');
            setHoverIdx(null);
            // Department / brand filters are per-visit: a filter left over from the last
            // line would silently hide products the next time the picker opens.
            setDepartmentId('');
            setBrandId('');
            filtersRef.current = { ...filtersRef.current, departmentId: '', brandId: '' };
        }

        return () => {
            active = false;
        };
    }, [isOpen, warehouseId, activeBranchId, loadRecentProducts]); // eslint-disable-line react-hooks/exhaustive-deps

    // Department / brand lists for the filter bar, loaded once. A role without access to
    // them just gets no filter options; the picker itself keeps working.
    useEffect(() => {
        if (!isOpen || !filtersEnabled || lookupsLoadedRef.current) return;
        lookupsLoadedRef.current = true;
        getDepartments().then(d => setDepartments(asList(d))).catch(() => setDepartments([]));
        getBrands().then(b => setBrands(asList(b))).catch(() => setBrands([]));
    }, [isOpen, filtersEnabled]);

    // A filter / sort change re-runs the current search from page 1.
    useEffect(() => {
        const key = `${departmentId}|${brandId}|${sortKey}`;
        const changed = prevFilterKeyRef.current !== null && prevFilterKeyRef.current !== key;
        prevFilterKeyRef.current = key;
        if (!isOpen || !changed || !filtersEnabled) return;
        filtersRef.current = { departmentId, brandId, sort: sortKey };
        setPage(0);
        fetchProducts(searchQuery, 0, warehouseId);
    }, [departmentId, brandId, sortKey]); // eslint-disable-line react-hooks/exhaustive-deps

    // Incoming stock on open LPOs for the item in the details pane. Loaded after the
    // highlight settles (hovering down the list must not fire a request per row), cached
    // per item code for this visit. A role without inventory access just sees "unavailable".
    const previewCode = (() => {
        const idx = hoverIdx ?? focusedIdx;
        return idx != null && idx >= 0 ? (products[idx]?.code || null) : null;
    })();

    useEffect(() => {
        if (!isOpen) {
            incomingCacheRef.current = new Map();
            setIncomingByCode({});
        }
    }, [isOpen]);

    useEffect(() => {
        if (!isOpen || !previewCode || incomingCacheRef.current.has(previewCode)) return undefined;
        const controller = new AbortController();
        const timer = setTimeout(async () => {
            incomingCacheRef.current.set(previewCode, 'loading');
            setIncomingByCode(prev => ({ ...prev, [previewCode]: { status: 'loading', lpos: [] } }));
            try {
                const data = await getStockAvailability(previewCode, controller.signal);
                if (data === null) {               // aborted: let the next highlight retry
                    incomingCacheRef.current.delete(previewCode);
                    return;
                }
                const lpos = Array.isArray(data?.incomingLpos) ? data.incomingLpos : [];
                incomingCacheRef.current.set(previewCode, 'done');
                setIncomingByCode(prev => ({ ...prev, [previewCode]: { status: 'ok', lpos } }));
            } catch {
                if (controller.signal.aborted) {
                    incomingCacheRef.current.delete(previewCode);
                    return;
                }
                incomingCacheRef.current.set(previewCode, 'done');
                setIncomingByCode(prev => ({ ...prev, [previewCode]: { status: 'error', lpos: [] } }));
            }
        }, 250);
        return () => {
            clearTimeout(timer);
            controller.abort();
            if (incomingCacheRef.current.get(previewCode) === 'loading') incomingCacheRef.current.delete(previewCode);
        };
    }, [isOpen, previewCode]);

    const changeViewMode = (mode) => { setViewMode(mode); writePref(VIEW_KEY, mode); };
    const changeSort = (value) => { setSortKey(value); writePref(SORT_KEY, value); };
    const clearFilters = () => { setDepartmentId(''); setBrandId(''); };
    const hasActiveFilters = Boolean(departmentId || brandId);

    // Debounce search → always reset to page 0
    useEffect(() => {
        if (!isOpen) return;
        clearTimeout(debounceRef.current);
        debounceRef.current = setTimeout(() => {
            setPage(0);
            fetchProducts(searchQuery, 0, warehouseId);
        }, 350);
        return () => clearTimeout(debounceRef.current);
    }, [searchQuery, isOpen, activeBranchId]); // eslint-disable-line react-hooks/exhaustive-deps

    // ── Keyboard navigation ──────────────────────────────────────────────────
    const handleKeyDown = (e) => {
        if (!isOpen) return;

        if (e.key === 'Escape') {
            e.preventDefault();
            onClose();
            return;
        }

        if (e.target !== searchInputRef.current) return;

        switch (e.key) {
            case 'ArrowDown':
                e.preventDefault();
                setHoverIdx(null);
                setFocusedIdx(prev => {
                    const next = Math.min(prev + 1, products.length - 1);
                    // Scroll focused card into view
                    listRef.current?.children[next]?.scrollIntoView({ block: 'nearest' });
                    return next;
                });
                break;
            case 'ArrowUp':
                e.preventDefault();
                setHoverIdx(null);
                setFocusedIdx(prev => {
                    const next = Math.max(prev - 1, -1);
                    if (next >= 0) listRef.current?.children[next]?.scrollIntoView({ block: 'nearest' });
                    return next;
                });
                break;
            case 'PageDown':
                e.preventDefault();
                handlePageChange(page + 1);
                break;
            case 'PageUp':
                e.preventDefault();
                handlePageChange(page - 1);
                break;
            case 'Enter':
                e.preventDefault();
                if (focusedIdx >= 0 && products[focusedIdx]) {
                    handleSelect(products[focusedIdx]);
                }
                break;
            case 'Tab':
                // FAST-ENTRY: Tab while focused in the search input picks the
                // first matching result and closes the modal — skipping the
                // inline qty/price form entirely so the user lands back in
                // the row's Qty input. Shift+Tab keeps normal focus behaviour.
                if (e.shiftKey) break;
                if (products.length > 0) {
                    e.preventDefault();
                    const pick = focusedIdx >= 0 ? products[focusedIdx] : products[0];
                    handleImmediateSelect(pick);
                }
                break;
            default:
                break;
        }
    };

    const handlePageChange = (newPage) => {
        if (newPage < 0 || newPage >= totalPages) return;
        setPage(newPage);
        fetchProducts(searchQuery, newPage, warehouseId);
    };

    // Keyboard / Enter → show inline entry form (fast entry flow)
    const handleSelect = useCallback((product) => {
        if (inlineEntryEnabled) {
            primeInlineEntry(product);
            return;
        }

        handleImmediateSelect(product);
    }, [handleImmediateSelect, inlineEntryEnabled, primeInlineEntry]);

    // Mouse click → add immediately with defaults and close the modal
    const handleMouseSelect = useCallback((product) => {
        if (inlineEntryEnabled) {
            const defaults = getInlineDefaults(product);
            onInlineAdd(defaults.normalizedProduct, defaults.qty, defaults.price, defaults.disc);
            saveRecent(defaults.normalizedProduct);
            syncRecentProducts(defaults.normalizedProduct);
            onClose();
            return;
        }
        handleImmediateSelect(product);
    }, [getInlineDefaults, handleImmediateSelect, inlineEntryEnabled, onClose, onInlineAdd, syncRecentProducts]);

    if (!isOpen) return null;

    // Show recently-selected section only when search is empty and we have recents
    const showRecent = !searchQuery && recentProducts.length > 0 && !initialLoad;

    // ── Display helpers (pure presentation; selection logic lives above) ────────
    const isPurchase = mode === 'purchase';
    const showCost = isPurchase || costDisplay?.mode !== 'HIDDEN';
    // GP next to a price gives a coded cost away, so it only shows when cost is in the clear.
    const showGp = isPurchase || !costDisplay || costDisplay.mode === 'NORMAL';
    const costDisplayFor = isPurchase ? null : costDisplay;

    const describe = (product) => {
        const linePrice = isPurchase
            ? (product.cost != null ? parseFloat(product.cost) : 0)
            : pickSalesItemPrice(product, salesItemPricePolicy);
        const cost = toFiniteNumber(product.cost);
        const gpRaw = linePrice > 0 && cost != null ? ((linePrice - cost) / linePrice) * 100 : null;
        const gp = product.gp ?? (gpRaw != null ? `${gpRaw.toFixed(1)}%` : null);
        const stock = Number(product.stock ?? 0) || 0;
        return {
            linePrice,
            cost,
            gp,
            gpRaw,
            stock,
            state: stockState(stock),
            category: product.category ?? product.departmentName ?? 'General',
            unit: product.unitName ?? product.unit ?? '',
            rack: getProductRackLocation(product),
        };
    };

    const previewIdx = hoverIdx ?? focusedIdx;
    const previewProduct = previewIdx != null && previewIdx >= 0 ? products[previewIdx] : null;
    const firstRow = totalFound === 0 ? 0 : page * PAGE_SIZE + 1;
    const lastRow = Math.min(totalFound, page * PAGE_SIZE + products.length);
    const actionText = inlineEntryEnabled ? 'Select' : actionLabel;

    // Inline entry: running line total + a below-cost warning (only when cost is in the clear).
    const entryTotals = (() => {
        if (!selectedProduct) return null;
        const q = parseFloat(entryQty) || 0;
        const p = parseFloat(entryPrice) || 0;
        const d = Math.min(Math.max(parseFloat(entryDisc) || 0, 0), 100);
        const gross = q * p;
        const discount = gross * (d / 100);
        const net = gross - discount;
        const cost = toFiniteNumber(selectedProduct.cost);
        const unitNet = p * (1 - d / 100);
        const belowCost = !isPurchase && showGp && cost != null && cost > 0 && q > 0 && unitNet < cost;
        const minPrice = toFiniteNumber(selectedProduct.minPrice);
        const belowMin = !isPurchase && minPrice != null && minPrice > 0 && p > 0 && p < minPrice;
        const stock = Number(selectedProduct.stock ?? 0) || 0;
        const overStock = !isPurchase && q > stock;
        const inc = selectedProduct.code ? incomingByCode[selectedProduct.code] : null;
        const onOrder = inc?.status === 'ok' ? inc.lpos.reduce((sum, lpo) => sum + (Number(lpo.quantity) || 0), 0) : 0;
        return { gross, discount, net, belowCost, belowMin, minPrice, overStock, stock, onOrder };
    })();

    const kbd = 'px-1.5 py-0.5 border border-slate-200 border-b-2 rounded bg-white text-[10px] font-sans font-semibold text-slate-600';
    const selectCls = 'h-9 rounded-lg border border-slate-200 bg-white pl-2.5 pr-7 text-[12px] font-medium text-slate-700 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-50 max-w-[170px]';

    const renderSelectButton = (product, compact = false) => (
        <button
            type="button"
            onClick={(e) => { e.stopPropagation(); handleMouseSelect(product); }}
            className={`bg-[#F5C742] text-slate-900 rounded-md font-bold flex items-center gap-1.5 hover:bg-[#EAB308] active:scale-[0.98] transition-all shadow-sm ${compact ? 'px-3 py-1.5 text-[11px]' : 'px-4 py-1.5 text-[11px]'}`}
        >
            <Plus size={12} strokeWidth={2.5} /> {actionText}
        </button>
    );




    // ── Row (table view) ────────────────────────────────────────────────────────
    const TABLE_COLS = 'grid grid-cols-[28px_minmax(0,2.6fr)_minmax(0,1.15fr)_minmax(0,1.35fr)_64px_84px_118px_96px] gap-3 items-center';

    const renderTableRow = (product, idx) => {
        const d = describe(product);
        const isFocused = idx === focusedIdx;
        const isHovered = idx === hoverIdx;
        return (
            <div
                key={product.id}
                onClick={() => handleMouseSelect(product)}
                onMouseEnter={() => setHoverIdx(idx)}
                className={`${TABLE_COLS} px-3 py-2 border-b border-slate-100 cursor-pointer transition-colors relative
                    ${isFocused ? 'bg-emerald-50/70 shadow-[inset_3px_0_0_0_#10b981]' : isHovered ? 'bg-slate-50' : 'bg-white'}
                    ${d.state.key === 'out' ? 'text-slate-500' : ''}`}
            >
                <span className="text-[10px] font-mono text-slate-400 text-right">{page * PAGE_SIZE + idx + 1}</span>

                <div className="flex items-center gap-2.5 min-w-0">
                    <Thumb product={product} />
                    <div className="min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-[10.5px] font-bold text-slate-500 tracking-wider font-mono truncate">
                                <Highlight text={product.code} query={searchQuery} />
                            </span>
                            <TrackingFlags product={product} />
                        </div>
                        <div className="font-semibold text-slate-800 text-[13px] leading-tight truncate" title={product.name}>
                            <Highlight text={product.name} query={searchQuery} />
                        </div>
                        <div className="text-[10.5px] text-slate-400 truncate">
                            {product.sku && product.sku !== product.code && <>SKU <Highlight text={product.sku} query={searchQuery} /></>}
                            {product.barcode && <>{product.sku && product.sku !== product.code ? ' · ' : ''}<Barcode size={10} className="inline -mt-0.5 mr-0.5" /><Highlight text={product.barcode} query={searchQuery} /></>}
                            {!product.barcode && !(product.sku && product.sku !== product.code) && (product.description || product.localName || '')}
                        </div>
                    </div>
                </div>

                <div className="min-w-0">
                    <span className="inline-block max-w-full truncate text-[10px] px-2 py-0.5 text-blue-700 bg-blue-50 rounded font-semibold uppercase tracking-wide">{d.category}</span>
                    {product.brandName && <div className="text-[10.5px] text-slate-500 truncate mt-0.5 flex items-center gap-1"><Tag size={10} className="text-slate-400 shrink-0" />{product.brandName}</div>}
                </div>

                <RackLocation rack={d.rack} className="text-[11px]" stacked />

                <span className="text-[11px] text-slate-600 truncate">{d.unit || '—'}</span>

                <div className="text-right">
                    <div className={`text-[13px] font-bold tabular-nums ${d.state.text}`}>{d.stock}</div>
                    <div className="flex items-center justify-end gap-1 text-[9.5px] text-slate-400">
                        <span className={`w-1.5 h-1.5 rounded-full ${d.state.dot}`} />{d.state.label}
                    </div>
                </div>

                <div className="text-right min-w-0">
                    <CurrencyAmount value={d.linePrice} className="text-[13.5px] font-bold text-slate-800 tabular-nums" />
                    <div className="flex justify-end gap-1.5 text-[9.5px] text-slate-400 whitespace-nowrap">
                        {d.cost != null && showCost && (
                            <span>C: <CostValue value={d.cost} display={costDisplayFor} /></span>
                        )}
                        {d.gp != null && showGp && (
                            <span className={d.gpRaw != null && d.gpRaw < 0 ? 'text-red-500 font-semibold' : ''}>GP {d.gp}</span>
                        )}
                    </div>
                </div>

                <div className="flex justify-end">
                    {renderSelectButton(product, true)}
                </div>
            </div>
        );
    };

    // ── Card (comfortable view) ─────────────────────────────────────────────────
    const renderCard = (product, idx) => {
        const d = describe(product);
        const isFocused = idx === focusedIdx;
        return (
            <div
                key={product.id}
                onClick={() => handleMouseSelect(product)}
                onMouseEnter={() => setHoverIdx(idx)}
                className={`bg-white border rounded-lg p-3.5 flex justify-between items-start gap-4 cursor-pointer transition-all duration-150 mb-2.5
                    ${d.state.key === 'out' ? 'opacity-85' : 'hover:shadow-md hover:border-emerald-200'}
                    ${isFocused ? 'border-emerald-500 ring-2 ring-emerald-500/20 shadow-md' : 'border-slate-200 shadow-sm'}`}
            >
                <div className="flex gap-3.5 flex-1 min-w-0">
                    <Thumb product={product} size="w-14 h-14" icon={22} />
                    <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 mb-1 flex-wrap">
                            <span className="text-[11px] font-bold text-slate-500 tracking-wider font-mono"><Highlight text={product.code} query={searchQuery} /></span>
                            <span className="text-[10px] px-2 py-0.5 text-blue-700 bg-blue-50 rounded font-semibold uppercase tracking-wide">{d.category}</span>
                            <span className={`text-[10px] px-2 py-0.5 rounded font-semibold border ${d.state.chip}`}>{d.state.label}</span>
                            <TrackingFlags product={product} />
                        </div>
                        <h3 className="font-bold text-slate-800 text-[14.5px] leading-snug truncate" title={product.name}>
                            <Highlight text={product.name} query={searchQuery} />
                        </h3>
                        {(product.description || product.localName) && (
                            <p className="text-[11px] text-slate-500 truncate">{product.description || product.localName}</p>
                        )}
                        <div className="flex items-center gap-x-4 gap-y-1 text-[11px] mt-1.5 flex-wrap">
                            <span className="flex items-center gap-1.5 text-slate-500">
                                <Boxes size={12} className="text-slate-400" /> Stock:
                                <span className={`font-bold ${d.state.text}`}>{d.stock}</span>
                                {d.unit && <span className="text-slate-400">{d.unit}</span>}
                            </span>
                            <span className="text-slate-400">SKU: <Highlight text={product.sku || '-'} query={searchQuery} /></span>
                            {product.brandName && <span className="flex items-center gap-1 text-slate-500"><Tag size={11} className="text-slate-400" />{product.brandName}</span>}
                            <RackLocation rack={d.rack} />
                        </div>
                    </div>
                </div>
                <div className="text-right shrink-0 flex flex-col items-end">
                    <CurrencyAmount value={d.linePrice} className="text-[15px] font-bold text-slate-800 mb-1" />
                    <div className="flex gap-2 mb-2.5 text-[9.5px] text-slate-400">
                        {d.cost != null && showCost && <div>Cost: <CostValue value={d.cost} display={costDisplayFor} /></div>}
                        {d.gp != null && showGp && <div>GP: {d.gp}</div>}
                    </div>
                    {renderSelectButton(product)}
                </div>
            </div>
        );
    };

    // ── Detail pane ─────────────────────────────────────────────────────────────

    const renderDetail = () => {
        if (!previewProduct) {
            return (
                <div className="h-full flex flex-col items-center justify-center text-center px-6 text-slate-400">
                    <Info size={28} className="mb-2 text-slate-300" />
                    <p className="text-[12px] font-medium">Highlight an item to see its pricing, stock and tracking details.</p>
                    <p className="text-[11px] mt-2">Use <kbd className={kbd}>↑</kbd> <kbd className={kbd}>↓</kbd> or hover a row.</p>
                </div>
            );
        }
        const p = previewProduct;
        const d = describe(p);
        const retail = toFiniteNumber(p.retailPrice ?? p.sellingPrice);
        const minPrice = toFiniteNumber(p.minPrice);
        const maxPrice = toFiniteNumber(p.maxPrice);
        const wholesale = toFiniteNumber(p.wholesalePrice);
        const tax = toFiniteNumber(p.salesTax);
        const maxDisc = toFiniteNumber(p.maxDiscount);
        const units = Array.isArray(p.availableUnits) ? p.availableUnits.filter(Boolean) : [];
        const unitAmounts = isPurchase ? (p.unitCosts || {}) : (p.unitPrices || {});
        const showUnitAmounts = !isPurchase || showCost;
        const packingBarcodes = Array.isArray(p.packings) ? p.packings.filter(pk => pk?.barcode) : [];
        const incoming = p.code ? incomingByCode[p.code] : null;
        const incomingTotal = incoming?.status === 'ok'
            ? incoming.lpos.reduce((sum, lpo) => sum + (Number(lpo.quantity) || 0), 0)
            : 0;
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        return (
            <div className="p-4 space-y-4">
                <div className="flex gap-3">
                    <Thumb product={p} size="w-16 h-16" icon={24} />
                    <div className="min-w-0">
                        <div className="text-[10.5px] font-mono font-bold text-slate-500 tracking-wider">{p.code}</div>
                        <div className="text-[14px] font-bold text-slate-800 leading-snug line-clamp-2" title={p.name}>{p.name}</div>
                        {p.localName && <div className="text-[12px] text-slate-500 truncate" dir="auto">{p.localName}</div>}
                    </div>
                </div>

                <div className="flex flex-wrap gap-1">
                    <span className="text-[10px] px-2 py-0.5 text-blue-700 bg-blue-50 rounded font-semibold uppercase tracking-wide">{d.category}</span>
                    {p.brandName && <span className="text-[10px] px-2 py-0.5 text-slate-700 bg-slate-100 rounded font-semibold">{p.brandName}</span>}
                    <TrackingFlags product={p} />
                </div>

                {/* Stock */}
                <div className={`rounded-lg border p-3 ${d.state.chip}`}>
                    <div className="flex items-center justify-between">
                        <span className="text-[10px] font-bold uppercase tracking-wider opacity-80">On hand</span>
                        <span className="flex items-center gap-1 text-[10px] font-bold uppercase"><span className={`w-1.5 h-1.5 rounded-full ${d.state.dot}`} />{d.state.label}</span>
                    </div>
                    <div className="mt-1 flex items-baseline gap-1.5">
                        <span className="text-[22px] font-extrabold tabular-nums leading-none">{d.stock}</span>
                        <span className="text-[11px] font-semibold opacity-80">{d.unit}</span>
                        {incomingTotal > 0 && (
                            <span className="ml-auto text-[11px] font-bold text-indigo-700" data-testid="incoming-on-order">
                                + {incomingTotal} on order
                            </span>
                        )}
                    </div>
                    <div className="mt-2 text-[11px]"><RackLocation rack={d.rack} /></div>
                </div>

                {/* Incoming — open LPOs */}
                <div data-testid="incoming-lpos">
                    <div className="flex items-center justify-between mb-1">
                        <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                            <Truck size={11} /> Incoming (open LPOs)
                        </span>
                        {incoming?.status === 'ok' && incoming.lpos.length > 0 && (
                            <span className="text-[10px] font-semibold text-indigo-700">{incoming.lpos.length} LPO{incoming.lpos.length > 1 ? 's' : ''}</span>
                        )}
                    </div>
                    <div className="rounded-lg border border-slate-200 bg-white">
                        {(!incoming || incoming.status === 'loading') && (
                            <div className="flex items-center gap-2 px-3 py-2.5 text-[11px] text-slate-400">
                                <Loader2 size={12} className="animate-spin" /> Checking purchase orders…
                            </div>
                        )}
                        {incoming?.status === 'error' && (
                            <div className="px-3 py-2.5 text-[11px] text-slate-400">Incoming orders unavailable.</div>
                        )}
                        {incoming?.status === 'ok' && incoming.lpos.length === 0 && (
                            <div className="px-3 py-2.5 text-[11px] text-slate-400">No open purchase orders for this item.</div>
                        )}
                        {incoming?.status === 'ok' && incoming.lpos.length > 0 && (
                            <div className="divide-y divide-slate-100">
                                {incoming.lpos.map((lpo, i) => {
                                    const due = lpo.expectedDate ? new Date(`${lpo.expectedDate}T00:00:00`) : null;
                                    const overdue = due && due < today;
                                    return (
                                        <div key={`${lpo.lpoNumber}-${i}`} className="px-3 py-2">
                                            <div className="flex items-center justify-between gap-2">
                                                <span className="text-[11.5px] font-bold font-mono text-slate-700 truncate">{lpo.lpoNumber || '—'}</span>
                                                <span className="text-[12px] font-extrabold tabular-nums text-indigo-700 whitespace-nowrap">
                                                    +{lpo.quantity ?? 0} <span className="text-[10px] font-semibold text-slate-500">{lpo.uom || d.unit}</span>
                                                </span>
                                            </div>
                                            <div className="flex items-center justify-between gap-2 text-[10.5px] text-slate-500">
                                                <span className="truncate" title={lpo.supplierName}>{lpo.supplierName || 'Supplier not set'}</span>
                                                <span className={`whitespace-nowrap ${overdue ? 'text-red-600 font-semibold' : ''}`}>
                                                    {due
                                                        ? `${overdue ? 'Overdue · ' : 'ETA '}${due.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}`
                                                        : 'No ETA'}
                                                </span>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                </div>

                {/* Pricing */}
                <div>
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">Pricing</div>
                    <div className="rounded-lg border border-slate-200 px-3 py-1">
                        <DetailRow label={isPurchase ? 'Line cost' : 'Line price (policy)'}>
                            <CurrencyAmount value={d.linePrice} className="text-emerald-700" />
                        </DetailRow>
                        {!isPurchase && retail != null && <DetailRow label="Retail"><CurrencyAmount value={retail} /></DetailRow>}
                        {!isPurchase && minPrice != null && minPrice > 0 && <DetailRow label="Min sale"><CurrencyAmount value={minPrice} /></DetailRow>}
                        {!isPurchase && maxPrice != null && maxPrice > 0 && <DetailRow label="Max sale"><CurrencyAmount value={maxPrice} /></DetailRow>}
                        {!isPurchase && wholesale != null && wholesale > 0 && <DetailRow label="Wholesale"><CurrencyAmount value={wholesale} /></DetailRow>}
                        {d.cost != null && showCost && !isPurchase && <DetailRow label="Cost"><CostValue value={d.cost} display={costDisplayFor} /></DetailRow>}
                        {d.gp != null && showGp && !isPurchase && (
                            <DetailRow label="Gross margin">
                                <span className={d.gpRaw != null && d.gpRaw < 0 ? 'text-red-600' : 'text-slate-800'}>{d.gp}</span>
                            </DetailRow>
                        )}
                        {tax != null && <DetailRow label={<span className="flex items-center gap-1"><Percent size={10} />{isPurchase ? 'Sales tax' : 'VAT'}</span>}>{tax}%</DetailRow>}
                        {!isPurchase && maxDisc != null && maxDisc > 0 && <DetailRow label="Max discount">{maxDisc}%</DetailRow>}
                    </div>
                </div>

                {/* Units of measure */}
                {units.length > 0 && (
                    <div>
                        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">Units of measure</div>
                        <div className="rounded-lg border border-slate-200 divide-y divide-slate-100">
                            {units.map(u => {
                                const conv = toFiniteNumber(p.unitConversions?.[u]);
                                const amount = toFiniteNumber(unitAmounts?.[u]);
                                return (
                                    <div key={u} className="flex items-center justify-between px-3 py-1.5 text-[11.5px]">
                                        <span className="font-semibold text-slate-700">{u}{conv != null && conv !== 1 && <span className="ml-1 font-normal text-slate-400">× {conv}</span>}</span>
                                        {showUnitAmounts && amount != null && (
                                            isPurchase
                                                ? <CostValue value={amount} display={null} className="text-slate-700" />
                                                : <CurrencyAmount value={amount} className="text-slate-700" />
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                )}

                {/* Identifiers */}
                <div>
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">Identifiers</div>
                    <div className="rounded-lg border border-slate-200 px-3 py-1">
                        <DetailRow label="SKU"><span className="font-mono">{p.sku || '—'}</span></DetailRow>
                        {packingBarcodes.length > 0 ? packingBarcodes.slice(0, 4).map((pk, i) => (
                            <DetailRow key={`${pk.barcode}-${i}`} label={<span className="flex items-center gap-1"><Barcode size={11} />{pk.unit?.name || 'Barcode'}</span>}>
                                <span className="font-mono">{pk.barcode}</span>
                            </DetailRow>
                        )) : (
                            <DetailRow label={<span className="flex items-center gap-1"><Barcode size={11} />Barcode</span>}><span className="font-mono">{p.barcode || '—'}</span></DetailRow>
                        )}
                    </div>
                </div>

                {p.description && (
                    <p className="text-[11.5px] text-slate-500 leading-relaxed">{p.description}</p>
                )}

                <button
                    type="button"
                    onClick={() => handleMouseSelect(p)}
                    className="w-full flex items-center justify-center gap-2 bg-[#F5C742] hover:bg-[#EAB308] text-slate-900 rounded-lg py-2.5 text-[12.5px] font-bold shadow-sm transition-colors"
                >
                    <ShoppingCart size={14} /> {inlineEntryEnabled ? 'Add this item' : actionLabel}
                </button>
            </div>
        );
    };

    // ── Render ────────────────────────────────────────────────────────────────
    return (
        <div
            className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/50 backdrop-blur-[1px] p-3 sm:p-4 animate-in fade-in duration-200"
            onKeyDown={handleKeyDown}
        >
            <div className="bg-white rounded-xl shadow-2xl w-full max-w-[1240px] overflow-hidden flex flex-col h-[92vh] max-h-[92vh]">

                {/* ── Header ── */}
                <div className="px-5 pt-4 pb-3 border-b border-slate-200 bg-gradient-to-b from-[#FFFBF0] to-white space-y-3 flex-shrink-0">
                    <div className="flex justify-between items-start gap-4">
                        <div className="flex items-start gap-3 min-w-0">
                            <div className="w-9 h-9 rounded-lg bg-[#F5C742]/20 border border-[#FDE6A9] flex items-center justify-center shrink-0">
                                <Package size={18} className="text-[#B7860B]" />
                            </div>
                            <div className="min-w-0">
                                <h2 className="text-[16px] font-bold text-slate-800 leading-tight">{title}</h2>
                                <p className="text-[11.5px] text-slate-500 mt-0.5">
                                    {inlineEntryEnabled ? (
                                        <>
                                            Type a product, press <kbd className={kbd}>Enter</kbd>, use <kbd className={kbd}>Tab</kbd> to move through qty and {priceLabel.toLowerCase()}, then <kbd className={kbd}>Tab</kbd> again to add the item.
                                        </>
                                    ) : (
                                        <>
                                            Search below or use <kbd className={kbd}>↑</kbd> <kbd className={kbd}>↓</kbd> <kbd className={kbd}>Enter</kbd> <kbd className={kbd}>Esc</kbd> to navigate.
                                        </>
                                    )}
                                </p>
                            </div>
                        </div>
                        <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-md p-1.5 transition-colors" title="Close (Esc)">
                            <X size={18} />
                        </button>
                    </div>

                    {/* Search + actions */}
                    <div className="flex items-center gap-2.5">
                        <div className="relative flex-1">
                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-emerald-600/80" size={16} />
                            <input
                                ref={searchInputRef}
                                type="text"
                                placeholder="Search by item code, name, SKU, barcode..."
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                className="w-full h-10 pl-9 pr-16 text-sm border-2 border-emerald-500 rounded-lg focus:outline-none focus:ring-4 focus:ring-emerald-50 focus:border-emerald-500 transition-all text-slate-700 font-medium bg-white"
                            />
                            <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
                                {loading && <Loader2 size={15} className="animate-spin text-emerald-500" />}
                                {searchQuery && (
                                    <button
                                        type="button"
                                        onClick={() => { setSearchQuery(''); searchInputRef.current?.focus(); }}
                                        className="p-0.5 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                                        title="Clear search"
                                        tabIndex={-1}
                                    >
                                        <X size={14} />
                                    </button>
                                )}
                            </div>
                        </div>
                        <button
                            type="button"
                            onClick={() => setShowQuickAdd(true)}
                            className="shrink-0 h-10 flex items-center justify-center gap-1.5 px-4 border border-[#F5C742] bg-[#FFF8E7] hover:bg-[#FDE6A9] text-slate-900 rounded-lg text-[13px] font-bold shadow-sm transition-colors"
                        >
                            <Sparkles size={16} className="text-[#C99A12]" /> Quick Create
                        </button>
                    </div>

                    {/* Filter / view bar */}
                    <div className="flex items-center gap-2 flex-wrap">
                        {filtersEnabled && (
                            <>
                                <span className="flex items-center gap-1 text-[11px] font-semibold text-slate-500 mr-0.5"><Filter size={12} /> Filters</span>
                                <select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} className={selectCls} title="Department" tabIndex={-1}>
                                    <option value="">All departments</option>
                                    {departments.map(dep => <option key={dep.id} value={dep.id}>{dep.name}</option>)}
                                </select>
                                <select value={brandId} onChange={(e) => setBrandId(e.target.value)} className={selectCls} title="Brand" tabIndex={-1}>
                                    <option value="">All brands</option>
                                    {brands.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                                </select>
                                {hasActiveFilters && (
                                    <button type="button" onClick={clearFilters} className="h-9 px-2.5 text-[11px] font-semibold text-slate-500 hover:text-red-600 rounded-lg hover:bg-red-50 transition-colors" tabIndex={-1}>
                                        Clear
                                    </button>
                                )}
                                <span className="flex items-center gap-1 text-[11px] font-semibold text-slate-500 ml-2"><ArrowUpDown size={12} /> Sort</span>
                                <select value={sortKey} onChange={(e) => changeSort(e.target.value)} className={selectCls} title="Sort" tabIndex={-1}>
                                    {SORT_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                                </select>
                            </>
                        )}
                        <div className="ml-auto flex items-center rounded-lg border border-slate-200 p-0.5 bg-slate-50">
                            <button
                                type="button"
                                onClick={() => changeViewMode('table')}
                                className={`flex items-center gap-1 px-2.5 py-1.5 rounded-md text-[11px] font-semibold transition-colors ${viewMode === 'table' ? 'bg-white shadow-sm text-slate-800' : 'text-slate-500 hover:text-slate-700'}`}
                                title="Compact list"
                                tabIndex={-1}
                            >
                                <LayoutList size={13} /> List
                            </button>
                            <button
                                type="button"
                                onClick={() => changeViewMode('cards')}
                                className={`flex items-center gap-1 px-2.5 py-1.5 rounded-md text-[11px] font-semibold transition-colors ${viewMode === 'cards' ? 'bg-white shadow-sm text-slate-800' : 'text-slate-500 hover:text-slate-700'}`}
                                title="Cards"
                                tabIndex={-1}
                            >
                                <LayoutGrid size={13} /> Cards
                            </button>
                        </div>
                    </div>

                    {inlineEntryEnabled && selectedProduct && (
                        <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3 space-y-2.5">
                            <div className="flex items-start justify-between gap-3">
                                <div className="flex items-center gap-2.5 min-w-0">
                                    <Thumb product={selectedProduct} />
                                    <div className="min-w-0">
                                        <div className="text-[12.5px] font-bold text-slate-800 truncate">
                                            {selectedProduct.name}
                                        </div>
                                        <div className="text-[11px] text-slate-500 truncate">
                                            {selectedProduct.code || 'No code'} {selectedProduct.unitName ? `· ${selectedProduct.unitName}` : ''}
                                            {(() => {
                                                const rack = getProductRackLocation(selectedProduct);
                                                return (rack.zone || rack.locator)
                                                    ? ` · Zone: ${rack.zone || '-'} | Locator: ${rack.locator || '-'}`
                                                    : '';
                                            })()}
                                            {!isPurchase && ` · Stock: ${entryTotals?.stock ?? 0}`}
                                        </div>
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => clearInlineEntry(searchQuery)}
                                    className="shrink-0 text-slate-400 hover:text-slate-600 p-1"
                                    title="Clear selected product"
                                >
                                    <X size={14} />
                                </button>
                            </div>

                            <div className="grid grid-cols-[1fr_1fr_1fr_1.2fr] gap-3 items-end">
                                <label className="space-y-1">
                                    <span className="block text-[11px] font-semibold text-slate-500">Qty</span>
                                    <input
                                        ref={qtyInputRef}
                                        type="number"
                                        min="0.001"
                                        step="1"
                                        value={entryQty}
                                        onChange={(e) => setEntryQty(e.target.value)}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter' || e.key === 'Tab') {
                                                e.preventDefault();
                                                priceInputRef.current?.focus();
                                                priceInputRef.current?.select?.();
                                            }
                                        }}
                                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-50"
                                    />
                                </label>

                                <label className="space-y-1">
                                    <span className="block text-[11px] font-semibold text-slate-500">{priceLabel}</span>
                                    <input
                                        ref={priceInputRef}
                                        type="number"
                                        min="0"
                                        step="0.01"
                                        value={entryPrice}
                                        onChange={(e) => setEntryPrice(e.target.value)}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter' || e.key === 'Tab') {
                                                e.preventDefault();
                                                discInputRef.current?.focus();
                                                discInputRef.current?.select?.();
                                            }
                                        }}
                                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-50"
                                    />
                                </label>

                                <label className="space-y-1">
                                    <span className="block text-[11px] font-semibold text-slate-500">Disc %</span>
                                    <input
                                        ref={discInputRef}
                                        type="number"
                                        min="0"
                                        max="100"
                                        step="0.01"
                                        value={entryDisc}
                                        onChange={(e) => setEntryDisc(e.target.value)}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter' || e.key === 'Tab') {
                                                e.preventDefault();
                                                handleInlineAdd();
                                            }
                                        }}
                                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-50"
                                    />
                                </label>

                                <div className="rounded-lg bg-white border border-amber-200 px-3 py-1.5 text-right">
                                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Line total{entryTotals?.discount > 0 ? ' (after disc.)' : ''}</div>
                                    <CurrencyAmount value={entryTotals?.net ?? 0} className="text-[15px] font-extrabold text-slate-800 tabular-nums" />
                                </div>
                            </div>

                            {entryTotals && (entryTotals.belowCost || entryTotals.belowMin || entryTotals.overStock) && (
                                <div className="flex flex-wrap gap-2">
                                    {entryTotals.belowCost && (
                                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-700 bg-red-50 border border-red-100 rounded px-2 py-0.5">
                                            <AlertTriangle size={11} /> Net price is below cost
                                        </span>
                                    )}
                                    {entryTotals.belowMin && (
                                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 bg-amber-100/70 border border-amber-200 rounded px-2 py-0.5">
                                            <AlertTriangle size={11} /> Below minimum sale price
                                        </span>
                                    )}
                                    {entryTotals.overStock && (
                                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-orange-700 bg-orange-50 border border-orange-100 rounded px-2 py-0.5">
                                            <AlertTriangle size={11} /> Qty exceeds stock on hand ({entryTotals.stock}){entryTotals.onOrder > 0 ? ` · ${entryTotals.onOrder} incoming on LPO` : ''}
                                        </span>
                                    )}
                                </div>
                            )}
                        </div>
                    )}
                </div>

                {/* ── Quick Add Modal Overlay ── */}
                <QuickAddProductModal
                    isOpen={showQuickAdd}
                    initialName={searchQuery.trim()}
                    onClose={() => setShowQuickAdd(false)}
                    onCreated={(res) => {
                        setShowQuickAdd(false);
                        if (res?.product) handleSelect(normalizeRecentProduct(res.product, res));
                    }}
                    onUseExisting={async (dup) => {
                        setShowQuickAdd(false);
                        try {
                            const detail = await getProductById(dup.id);
                            handleSelect(normalizeRecentProduct(dup, detail));
                        } catch {
                            toast.error('Could not load the existing product.');
                        }
                    }}
                />

                {/* ── Body: results + detail pane ── */}
                <div className="flex-1 min-h-0 flex">
                    <div className="flex-1 min-w-0 flex flex-col">
                        {/* Recently Selected */}
                        {showRecent && (
                            <div className="px-4 pt-3 pb-2 border-b border-slate-100 animate-in fade-in slide-in-from-top-2 duration-300 flex-shrink-0">
                                <div className="flex items-center gap-2 mb-2">
                                    <Clock size={12} className="text-slate-400" />
                                    <h3 className="text-[10.5px] font-bold uppercase tracking-wider text-slate-500">Recently Selected</h3>
                                </div>
                                <div className="flex gap-2 flex-wrap">
                                    {recentProducts.map(rp => (
                                        <button
                                            key={rp.id}
                                            type="button"
                                            onClick={() => handleMouseSelect(rp)}
                                            className="flex items-center gap-2 px-3 py-1.5 bg-white border border-slate-200 rounded-full hover:border-emerald-400 hover:bg-emerald-50/40 hover:shadow-sm transition-all group"
                                        >
                                            {rp.image ? (
                                                <img src={getImageUrl(rp.image)} alt="" className="w-4 h-4 rounded-sm object-cover" />
                                            ) : (
                                                <Package size={12} className="text-slate-400 group-hover:text-emerald-500" />
                                            )}
                                            <span className="text-[11px] font-bold text-slate-700 font-mono">{rp.code}</span>
                                            <span className="text-[11px] text-slate-500 max-w-[140px] truncate" title={rp.description || rp.name}>{rp.name}</span>
                                        </button>
                                    ))}
                                </div>
                            </div>
                        )}

                        {/* Result caption */}
                        <div className="px-4 py-2 flex items-center justify-between text-[11px] flex-shrink-0">
                            <span className="font-semibold text-slate-500">
                                {searchQuery
                                    ? <>Search results for <span className="text-slate-800">"{searchQuery}"</span></>
                                    : `All Products (${SORT_OPTIONS.find(o => o.value === sortKey)?.label || 'A - Z'})`}
                                {hasActiveFilters && <span className="ml-1.5 text-blue-600">· filtered</span>}
                            </span>
                            <span className="flex items-center gap-3 text-slate-400">
                                <span className="flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />&gt; {LOW_STOCK_LIMIT}</span>
                                <span className="flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-amber-500" />Low</span>
                                <span className="flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-red-500" />Out</span>
                            </span>
                        </div>

                        {/* Table header */}
                        {viewMode === 'table' && (
                            <div className={`${TABLE_COLS} px-3 py-2 mx-4 bg-slate-50 border border-slate-200 rounded-t-lg overflow-hidden [scrollbar-gutter:stable] text-[10px] font-bold uppercase tracking-wider text-slate-500 flex-shrink-0`}>
                                <span className="text-right">#</span>
                                <span>Item</span>
                                <span>Category / Brand</span>
                                <span>Location</span>
                                <span>Unit</span>
                                <span className="text-right">Stock</span>
                                <span className="text-right">{isPurchase ? 'Cost' : 'Price'}</span>
                                <span />
                            </div>
                        )}

                        <div
                            className={`flex-1 overflow-y-auto [scrollbar-gutter:stable] relative ${viewMode === 'table' ? 'mx-4 mb-3 border-x border-b border-slate-200 rounded-b-lg' : 'px-4 pb-3'}`}
                            onMouseLeave={() => setHoverIdx(null)}
                        >
                            {/* Dimming overlay while refreshing (not first load) */}
                            {loading && !initialLoad && (
                                <div className="absolute inset-0 bg-white/60 z-10 flex items-center justify-center pointer-events-none">
                                    <Loader2 size={26} className="animate-spin text-emerald-500" />
                                </div>
                            )}

                            {/* Skeleton — first load */}
                            {initialLoad && loading && (
                                <div className={viewMode === 'table' ? '' : 'space-y-2.5'}>
                                    {Array.from({ length: 8 }).map((_, i) => <SkeletonRow key={i} />)}
                                </div>
                            )}

                            {/* Empty state */}
                            {!loading && !initialLoad && products.length === 0 && (
                                <div className="text-center py-14 text-slate-400">
                                    <Box size={34} className="mx-auto mb-2 text-slate-300" />
                                    <div className="text-[13px]">
                                        {searchQuery
                                            ? <>No products match <strong className="text-slate-600">"{searchQuery}"</strong>{hasActiveFilters ? ' with the current filters' : ''}.</>
                                            : hasActiveFilters ? 'No products in the selected department / brand.' : 'No active products found.'}
                                    </div>
                                    <div className="mt-3 flex items-center justify-center gap-2">
                                        {hasActiveFilters && (
                                            <button type="button" onClick={clearFilters} className="px-3 py-1.5 rounded-md border border-slate-200 text-[12px] font-semibold text-slate-600 hover:bg-slate-50">
                                                Clear filters
                                            </button>
                                        )}
                                        <button type="button" onClick={() => setShowQuickAdd(true)} className="px-3 py-1.5 rounded-md border border-[#F5C742] bg-[#FFF8E7] text-[12px] font-bold text-slate-800 hover:bg-[#FDE6A9] flex items-center gap-1">
                                            <Sparkles size={12} className="text-[#C99A12]" /> Create {searchQuery ? `"${searchQuery.trim()}"` : 'a product'}
                                        </button>
                                    </div>
                                </div>
                            )}

                            {/* Rows — listRef's direct children must be the rows (keyboard scroll-into-view) */}
                            <div ref={listRef}>
                                {products.map((product, idx) => (
                                    viewMode === 'table' ? renderTableRow(product, idx) : renderCard(product, idx)
                                ))}
                            </div>
                        </div>
                    </div>

                    {/* Detail pane */}
                    <aside className="hidden lg:block w-[300px] xl:w-[320px] shrink-0 border-l border-slate-200 bg-slate-50/60 overflow-y-auto">
                        <div className="px-4 pt-3 pb-0 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                            <ShieldCheck size={12} /> Item details
                        </div>
                        {renderDetail()}
                    </aside>
                </div>

                {/* ── Footer — stable height, always rendered ── */}
                <div className="px-4 py-2.5 border-t border-slate-200 bg-slate-50/70 flex justify-between items-center gap-3 flex-shrink-0">
                    <div className="flex items-center gap-4 min-w-0">
                        <span className="text-xs text-slate-600 min-w-[150px]">
                            {loading
                                ? 'Searching…'
                                : totalFound > 0
                                    ? <>Showing <b>{firstRow}–{lastRow}</b> of <b>{totalFound.toLocaleString()}</b> product(s)</>
                                    : `${totalFound} product(s) found`}
                        </span>
                        <span className="hidden xl:flex items-center gap-2 text-[10.5px] text-slate-400">
                            <span><kbd className={kbd}>↑</kbd><kbd className={kbd}>↓</kbd> move</span>
                            <span><kbd className={kbd}>Enter</kbd> {inlineEntryEnabled ? 'qty/price' : 'select'}</span>
                            <span><kbd className={kbd}>Tab</kbd> quick add</span>
                            <span><kbd className={kbd}>PgUp</kbd><kbd className={kbd}>PgDn</kbd> page</span>
                            <span><kbd className={kbd}>Esc</kbd> close</span>
                        </span>
                    </div>

                    {/* Pagination — always rendered, just disabled when N/A */}
                    <div className="flex items-center gap-1">
                        <button
                            type="button"
                            disabled={page === 0 || loading}
                            onClick={() => handlePageChange(0)}
                            className="p-1.5 rounded border border-slate-200 bg-white disabled:opacity-30 hover:bg-slate-50 disabled:cursor-not-allowed transition-colors"
                            title="First page"
                        >
                            <ChevronsLeft size={14} />
                        </button>
                        <button
                            type="button"
                            disabled={page === 0 || loading}
                            onClick={() => handlePageChange(page - 1)}
                            className="p-1.5 rounded border border-slate-200 bg-white disabled:opacity-30 hover:bg-slate-50 disabled:cursor-not-allowed transition-colors"
                            title="Previous page (PgUp)"
                        >
                            <ChevronLeft size={14} />
                        </button>
                        <span className="text-xs text-slate-500 px-2 min-w-[90px] text-center flex items-center justify-center gap-1">
                            {totalPages > 0 ? (
                                <>
                                    <input
                                        key={page}
                                        type="number"
                                        min={1}
                                        max={totalPages}
                                        defaultValue={page + 1}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter') {
                                                e.preventDefault();
                                                const target = parseInt(e.currentTarget.value, 10);
                                                if (Number.isFinite(target)) handlePageChange(Math.min(Math.max(target, 1), totalPages) - 1);
                                            }
                                        }}
                                        className="w-12 h-7 rounded border border-slate-200 bg-white text-center text-xs font-semibold text-slate-700 focus:border-emerald-500 focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
                                        title="Type a page and press Enter"
                                        tabIndex={-1}
                                    />
                                    <span>/ {totalPages}</span>
                                </>
                            ) : '—'}
                        </span>
                        <button
                            type="button"
                            disabled={page >= totalPages - 1 || loading}
                            onClick={() => handlePageChange(page + 1)}
                            className="p-1.5 rounded border border-slate-200 bg-white disabled:opacity-30 hover:bg-slate-50 disabled:cursor-not-allowed transition-colors"
                            title="Next page (PgDn)"
                        >
                            <ChevronRight size={14} />
                        </button>
                        <button
                            type="button"
                            disabled={page >= totalPages - 1 || loading}
                            onClick={() => handlePageChange(totalPages - 1)}
                            className="p-1.5 rounded border border-slate-200 bg-white disabled:opacity-30 hover:bg-slate-50 disabled:cursor-not-allowed transition-colors"
                            title="Last page"
                        >
                            <ChevronsRight size={14} />
                        </button>
                    </div>

                    <button
                        type="button"
                        onClick={onClose}
                        className="px-4 py-2 border border-slate-200 bg-white rounded-md text-xs font-bold hover:bg-slate-50 transition-colors"
                    >
                        Close
                    </button>
                </div>
            </div>
        </div>
    );
};

export default ProductSelector;
