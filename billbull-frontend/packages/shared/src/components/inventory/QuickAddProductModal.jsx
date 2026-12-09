import React, { useState, useEffect, useRef } from 'react';
import {
    X, Loader2, AlertTriangle, AlertCircle, ImagePlus, Trash2, RefreshCw, CheckCircle2, ChevronDown,
    Package, Plus, Info,
} from 'lucide-react';
import ClassificationDropdown from '../ClassificationDropdown';
import CurrencyAmount, { CurrencySymbol } from '../CurrencyAmount';
import {
    createProduct,
    createProductFromPos,
    validateDuplicateProduct,
    validateDuplicateProductFromPos,
} from '../../api/productsApi';
import { getBrands, createBrand } from '../../api/brandsApi';
import { getDepartments, getSubDepartmentsByDepartment, createDepartment } from '../../api/departmentsApi';
import { createSubDepartment } from '../../api/subDepartmentsApi';
import { getUnits, createUnit } from '../../api/unitsApi';
import { getProductCategories, createProductCategory } from '../../api/productCategoriesApi';
import { getBranchTaxConfiguration } from '../../api/branchTaxApi';
import { resolveLineTaxRate, computeLineTaxTotals, VAT_MODES } from '../../utils/vatMath';

const categoryNames = (list) => (Array.isArray(list) ? list.map(c => c.name).filter(Boolean) : []);
const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/svg+xml'];

const generateCode = () => `PRD${Math.floor(Math.random() * 100000)}`;

// Same shape the Retail LocationSelector reports (warehouse > zone > locator > bin).
const EMPTY_LOCATION = {
    warehouseId: null, warehouseName: '',
    zoneId: null, zoneName: '',
    locatorId: null, locatorName: '',
    binId: null, binCode: '',
};

const emptyForm = (initialName = '') => ({
    name: initialName,
    code: generateCode(),
    barcode: '',
    description: '',
    brand: '',
    department: '',
    subDepartment: '',
    category: 'General',
    unit: '',
    cost: '',
    markup: '',
    gp: '',
    sellingPrice: '',
    salesTax: '',
    purchaseTax: '',
    alertQuantity: '',
    openingQty: '',
    location: EMPTY_LOCATION,
});

// "Save and add another" keeps what repeat entry usually shares between items.
const carryOverForm = (prev) => ({
    ...emptyForm(''),
    brand: prev.brand,
    department: prev.department,
    subDepartment: prev.subDepartment,
    category: prev.category,
    unit: prev.unit,
    location: prev.location, // the next item usually goes to the same shelf
    salesTax: prev.salesTax,
    purchaseTax: prev.purchaseTax,
});

// BillBull theme: amber accent (#F5C742), cream tints (#FFF8E7 / #FDE6A9), navy text (#1E293B).
const inputCls = 'w-full h-10 border border-gray-200 rounded-lg px-3 text-sm text-[#1E293B] bg-white placeholder:text-gray-400 outline-none transition-colors focus:border-[#F5C742] focus:ring-2 focus:ring-[#F5C742]/30';
const readOnlyCls = 'w-full h-10 border border-[#FDE6A9] rounded-lg px-3 text-sm font-semibold text-[#8A6A0A] bg-[#FFF8E7] outline-none cursor-not-allowed';
const labelCls = 'text-[11px] font-bold uppercase tracking-wide text-gray-500 mb-1.5 block';
const sectionCls = 'flex items-center gap-2 text-xs font-black uppercase tracking-wider text-[#1E293B] before:content-[""] before:block before:w-1 before:h-4 before:rounded-full before:bg-[#F5C742]';

const toNum = (v) => {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : 0;
};
const fmt2 = (n) => (Number.isFinite(n) ? n.toFixed(2) : '');

const pickDefaultBrand = (brands) =>
    brands.find(b => b.name?.toLowerCase() === 'general') || brands[0] || null;

const pickDefaultUnit = (units) =>
    units.find(u => ['pcs', 'pc', 'piece', 'pieces'].includes(u.name?.toLowerCase())) || units[0] || null;

// Same shape as the full Product form's generator: the brand's prefix (or code) + random digits.
const buildBarcode = (brand, code) => {
    const prefixValue = (brand?.prefix || brand?.code || code || '').toString();
    const prefixLength = brand?.prefixLength || 2;
    const suffixLength = brand?.suffixLength || 8;
    const prefix = prefixValue ? prefixValue.substring(0, prefixLength) : '';
    let suffix = '';
    for (let i = 0; i < suffixLength; i++) suffix += Math.floor(Math.random() * 10).toString();
    return prefix ? `${prefix}-${suffix}` : suffix;
};

/**
 * QuickAddProductModal — shared quick-create used by the Products page, the POS terminal
 * and the back-office ProductSelector, so all of them create products the same way.
 *
 * Brand / Department / Sub-Department / Category / Unit use the Product module's
 * ClassificationDropdown (search + inline create). An optional image is sent as the
 * "file" multipart part, same as the full Product form.
 *
 * Pricing mirrors the full form: Markup drives Price, Price drives Markup, GP is derived.
 * Retail price is tax-inclusive everywhere, so the summary extracts tax from it; blank
 * Sales/Purchase tax means "use the branch default" and is sent as null.
 *
 * Props:
 *   isOpen, onClose
 *   onCreated(aggregateResponse, { addAnother }) – called with the POST /api/products response
 *   onUseExisting(duplicate)     – optional; shows a "use existing" button per duplicate match
 *   source                       – 'pos' routes through the POS-permitted create/duplicate endpoints
 *   allowAddAnother              – shows "Save and add another" (modal stays open, form resets)
 *   title, subtitle, submitLabel, useExistingLabel, initialName
 */
const QuickAddProductModal = ({
    isOpen,
    onClose,
    onCreated,
    onUseExisting = null,
    source = 'backoffice',
    title = 'Quick add product',
    subtitle = 'Add the essentials now. Complete the rest later from the product page.',
    submitLabel = 'Save product',
    useExistingLabel = 'Use Existing',
    initialName = '',
    allowAddAnother = false,
    // Location picker component (the Retail LocationSelector). Passing it turns on the
    // Opening stock section; the host passes it only to users who may approve a Stock Take.
    LocationPicker = null,
    zIndexClass = 'z-[120]',
}) => {
    const [form, setForm] = useState(() => emptyForm(initialName));
    const [brands, setBrands] = useState([]);
    const [departments, setDepartments] = useState([]);
    const [subDepartments, setSubDepartments] = useState([]);
    const [units, setUnits] = useState([]);
    const [categories, setCategories] = useState([]);
    const [taxConfig, setTaxConfig] = useState(null);
    const [creatingType, setCreatingType] = useState(null);
    const [imageFile, setImageFile] = useState(null);
    const [imagePreview, setImagePreview] = useState('');
    const [duplicates, setDuplicates] = useState(null);
    const [error, setError] = useState(null);
    const [saving, setSaving] = useState(null); // null | 'save' | 'another'
    const [lastSaved, setLastSaved] = useState(null);
    const [showMore, setShowMore] = useState(false);
    const fileInputRef = useRef(null);
    const nameInputRef = useRef(null);
    const bodyRef = useRef(null);

    const isPos = source === 'pos';
    const set = (field, value) => setForm(prev => ({ ...prev, [field]: value }));

    const resetImage = () => {
        setImageFile(null);
        setImagePreview('');
    };

    // Reset and load masters every time the modal opens.
    useEffect(() => {
        if (!isOpen) return;
        setForm(emptyForm(initialName));
        setDuplicates(null);
        setError(null);
        setLastSaved(null);
        setShowMore(false);
        resetImage();
        setSubDepartments([]);

        let cancelled = false;
        Promise.all([
            getBrands().catch(() => []),
            getDepartments().catch(() => []),
            getUnits().catch(() => []),
            getProductCategories().catch(() => []),
            getBranchTaxConfiguration().catch(() => null),
        ]).then(([b, d, u, c, tax]) => {
            if (cancelled) return;
            // Inactive brands cannot be used for new products.
            const activeBrands = (Array.isArray(b) ? b : []).filter(x => x.active !== false);
            const activeDepts = (Array.isArray(d) ? d : []).filter(x => x.active !== false);
            const unitList = Array.isArray(u) ? u : [];
            setBrands(activeBrands);
            setDepartments(activeDepts);
            setUnits(unitList);
            setCategories(categoryNames(c));
            setTaxConfig(tax && typeof tax === 'object' ? tax : null);
            setForm(prev => ({
                ...prev,
                brand: prev.brand || pickDefaultBrand(activeBrands)?.id || '',
                unit: prev.unit || pickDefaultUnit(unitList)?.id || '',
            }));
        });
        return () => { cancelled = true; };
    }, [isOpen, initialName]);

    // Sub-departments follow the selected department.
    useEffect(() => {
        if (!isOpen || !form.department) {
            setSubDepartments([]);
            return;
        }
        let cancelled = false;
        getSubDepartmentsByDepartment(form.department)
            .then(list => { if (!cancelled) setSubDepartments(Array.isArray(list) ? list : []); })
            .catch(() => { if (!cancelled) setSubDepartments([]); });
        return () => { cancelled = true; };
    }, [isOpen, form.department]);

    // Errors, duplicate warnings and the saved banner sit at the top of the body; the user is
    // usually scrolled down at Save time (e.g. at Opening stock), so bring them into view.
    useEffect(() => {
        if ((error || duplicates || lastSaved) && bodyRef.current) {
            bodyRef.current.scrollTo({ top: 0, behavior: 'smooth' });
        }
    }, [error, duplicates, lastSaved]);

    // Release the preview object URL when it is replaced or the modal unmounts.
    useEffect(() => () => { if (imagePreview) URL.revokeObjectURL(imagePreview); }, [imagePreview]);

    if (!isOpen) return null;

    const handleDepartmentChange = (value) => {
        setForm(prev => ({ ...prev, department: value, subDepartment: '' }));
    };

    // Cost / Markup / Price follow the full Product form: markup sets the price, a typed
    // price sets the markup, and GP % is always derived.
    const handlePricingChange = (field, value) => {
        setForm(prev => {
            const next = { ...prev, [field]: value };
            const cost = toNum(next.cost);
            const deriveFromPrice = () => {
                const price = toNum(next.sellingPrice);
                if (cost > 0 && price > 0) {
                    next.markup = fmt2(((price - cost) / cost) * 100);
                    next.gp = fmt2(((price - cost) / price) * 100);
                } else {
                    next.markup = '';
                    next.gp = price > 0 ? '100.00' : '';
                }
            };
            const deriveFromMarkup = () => {
                // Without a cost a markup says nothing about the price: keep what was typed.
                if (cost <= 0) { next.gp = ''; return; }
                const markup = toNum(next.markup);
                const price = cost + cost * (markup / 100);
                next.sellingPrice = fmt2(price);
                next.gp = price > 0 ? fmt2(((price - cost) / price) * 100) : '';
            };

            if (field === 'markup') {
                if (value === '') next.gp = '';
                else deriveFromMarkup();
            } else if (field === 'sellingPrice') {
                deriveFromPrice();
            } else if (field === 'cost') {
                if (prev.markup !== '' && toNum(prev.markup) !== 0) deriveFromMarkup();
                else if (prev.sellingPrice !== '') deriveFromPrice();
            }
            return next;
        });
    };

    const handleInlineCreate = async (type, name) => {
        const trimmed = name.trim();
        if (!trimmed) return;
        setCreatingType(type);
        setError(null);
        try {
            if (type === 'brand') {
                const code = trimmed.toUpperCase().replace(/[^A-Z0-9]/g, '_').substring(0, 10);
                const created = await createBrand({ name: trimmed, code, active: true });
                setBrands(prev => [...prev, created]);
                set('brand', created.id);
            } else if (type === 'department') {
                const created = await createDepartment({ name: trimmed });
                setDepartments(prev => [...prev, created]);
                handleDepartmentChange(created.id);
            } else if (type === 'subDepartment') {
                if (!form.department) return;
                const created = await createSubDepartment({ name: trimmed, departmentId: Number(form.department) });
                setSubDepartments(prev => [...prev, created]);
                set('subDepartment', created.id);
            } else if (type === 'unit') {
                const created = await createUnit({ name: trimmed, symbol: trimmed.substring(0, 5).toUpperCase() });
                setUnits(prev => [...prev, created]);
                set('unit', created.id);
            } else if (type === 'category') {
                const created = await createProductCategory({ name: trimmed });
                setCategories(prev => (prev.includes(created.name) ? prev : [...prev, created.name]));
                set('category', created.name);
            }
        } catch (err) {
            setError(err.response?.data?.message || `Failed to create ${type}. Please try again.`);
        } finally {
            setCreatingType(null);
        }
    };

    const handleImagePick = (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
            setError('Only JPG, PNG, and SVG images are allowed.');
            return;
        }
        setError(null);
        setImageFile(file);
        setImagePreview(URL.createObjectURL(file));
    };

    const handleGenerateBarcode = () => {
        const brand = brands.find(b => String(b.id) === String(form.brand));
        set('barcode', buildBarcode(brand, form.code.trim()));
    };

    // ── Tax-aware summary ──────────────────────────────────────────────────────
    const taxEnabled = taxConfig?.taxEnabled !== false;
    const branchVat = taxConfig?.branchDefaultVatRate;
    const branchPurchaseTax = taxConfig?.branchDefaultPurchaseTaxRate;
    const salesRate = resolveLineTaxRate({ salesTax: form.salesTax }, branchVat, taxEnabled);
    const purchaseRate = form.purchaseTax !== '' ? toNum(form.purchaseTax) : toNum(branchPurchaseTax);
    const costValue = toNum(form.cost);
    const costInclTax = costValue * (1 + purchaseRate / 100);
    // Retail price is always tax-inclusive (same as the full Product form's metrics).
    const priceBreakdown = computeLineTaxTotals({
        netAfterDiscount: toNum(form.sellingPrice),
        taxPercent: salesRate,
        vatMode: VAT_MODES.INCLUSIVE,
    });
    const profitPerUnit = priceBreakdown.taxableAmount - costValue;

    const defaultPlaceholder = (rate) => (
        rate !== null && rate !== undefined && Number.isFinite(Number(rate)) ? `Default ${Number(rate)}` : 'Branch default'
    );

    const selectedUnitName = units.find(u => String(u.id) === String(form.unit))?.name || '';
    const openingQty = LocationPicker ? toNum(form.openingQty) : 0;
    const openingStockError = !LocationPicker || form.openingQty === '' ? null
        : openingQty < 0 ? 'Opening stock cannot be negative.'
            : openingQty > 0 && !form.location?.warehouseId ? 'Choose where the opening stock is kept.'
                : null;
    const canSave = !!(form.name.trim() && form.code.trim() && form.sellingPrice !== '' && form.brand && form.unit)
        && !openingStockError;
    const hasDuplicates = Array.isArray(duplicates) && duplicates.length > 0;

    const handleSave = async ({ addAnother = false } = {}) => {
        if (!canSave || saving) return;
        const overrideDuplicate = hasDuplicates;
        setSaving(addAnother ? 'another' : 'save');
        setError(null);
        setLastSaved(null);
        try {
            if (!overrideDuplicate) {
                const check = isPos ? validateDuplicateProductFromPos : validateDuplicateProduct;
                const found = await check({ name: form.name.trim(), code: form.code.trim(), barcode: form.barcode.trim() });
                if (Array.isArray(found) && found.length > 0) {
                    setDuplicates(found);
                    return;
                }
            }

            const unitId = Number(form.unit);
            const sellingPrice = toNum(form.sellingPrice);
            const purchasePrice = toNum(form.cost);
            const description = form.description.trim();
            const payload = {
                product: {
                    name: form.name.trim(),
                    code: form.code.trim(),
                    shortDesc: description,
                    category: form.category || 'General',
                    status: 'ACTIVE',
                    productType: 'STOCK',
                    isBatch: false,
                    isSerial: false,
                    isDiscountAllowed: true,
                    availableInPos: true,
                    brand: { id: Number(form.brand) },
                    department: form.department ? { id: Number(form.department) } : null,
                    subDepartment: form.subDepartment ? { id: Number(form.subDepartment) } : null,
                },
                pricing: {
                    retailPrice: sellingPrice,
                    cost: purchasePrice,
                    purchasePrice,
                    markup: toNum(form.markup),
                    gp: toNum(form.gp),
                },
                // Blank means "not configured" -> Sales/Purchase flows fall back to the branch's
                // Default VAT Rate / Default Purchase Tax Rate; an explicit 0 is sent through.
                tax: {
                    salesTax: form.salesTax === '' ? null : Number(form.salesTax),
                    purchaseTax: form.purchaseTax === '' ? null : Number(form.purchaseTax),
                },
                inventory: {
                    // Opening stock is NOT an inventory-policy field (the backend drops unknown
                    // keys here); it goes in openingStock below and is posted as a stock movement.
                    minStock: Math.max(0, Math.round(toNum(form.alertQuantity))),
                    defaultUnit: { id: unitId },
                    packings: [{
                        level: 'L1',
                        unit: unitId,
                        conversion: 1,
                        baseQty: 1,
                        isSale: true,
                        isPurchase: true,
                        isLPO: false,
                        cost: purchasePrice,
                        price: sellingPrice,
                        barcode: form.barcode.trim(),
                    }],
                },
                // Posted by the backend in the same transaction as the product
                // (ProductOpeningStockService): one OPENING_STOCK movement at the product's cost.
                openingStock: openingQty > 0 ? {
                    warehouseId: form.location.warehouseId,
                    binId: form.location.binId || null,
                    quantity: openingQty,
                } : null,
            };

            const fd = new FormData();
            fd.append('data', JSON.stringify(payload));
            if (imageFile) fd.append('file', imageFile);

            const res = await (isPos ? createProductFromPos(fd) : createProduct(fd));
            await onCreated?.(res, { addAnother });

            if (addAnother) {
                setLastSaved({
                    name: res?.product?.name || form.name.trim(),
                    code: res?.product?.code || form.code.trim(),
                    openingQty: openingQty > 0 ? openingQty : null,
                    where: form.location?.binCode || form.location?.warehouseName || '',
                });
                setDuplicates(null);
                resetImage();
                setForm(prev => carryOverForm(prev));
                setTimeout(() => nameInputRef.current?.focus(), 0);
            }
        } catch (err) {
            setError(err.response?.data?.message || err.message || 'Failed to create product');
        } finally {
            setSaving(null);
        }
    };

    const busy = !!saving || !!creatingType;

    return (
        // Keys typed here must not reach the host's handlers (ProductSelector closes on
        // Escape, POS has global shortcuts) — only this modal's own controls react to them.
        <div
            className={`fixed inset-0 ${zIndexClass} bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200`}
            onKeyDown={(e) => e.stopPropagation()}
        >
            <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="quick-add-product-title"
                className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[95vh] font-sans text-[#1E293B]"
            >
                {/* Header */}
                <div className="bg-[#F5C742] px-6 py-4 flex items-center justify-between gap-4 shrink-0">
                    <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-full bg-white/30 flex items-center justify-center text-[#1E293B]">
                            <Package className="h-5 w-5" />
                        </div>
                        <div>
                            <h2 id="quick-add-product-title" className="text-lg font-black tracking-wide text-[#1E293B]">{title}</h2>
                            {subtitle && <p className="text-xs text-[#1E293B]/70 mt-0.5">{subtitle}</p>}
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={!!saving}
                        aria-label="Close"
                        className="h-9 w-9 shrink-0 rounded-full flex items-center justify-center text-[#1E293B]/70 hover:text-[#1E293B] hover:bg-white/30 transition-colors disabled:opacity-50"
                    >
                        <X className="h-5 w-5" />
                    </button>
                </div>

                {/* Body */}
                <div ref={bodyRef} className="px-6 py-5 space-y-5 overflow-y-auto flex-1">
                    {lastSaved && (
                        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs font-medium text-emerald-800">
                            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                            <span>
                                Saved <span className="font-semibold">{lastSaved.name}</span>
                                {lastSaved.code ? <> ({lastSaved.code})</> : null}
                                {lastSaved.openingQty ? <> with {lastSaved.openingQty} in stock{lastSaved.where ? <> at {lastSaved.where}</> : null}</> : null}.
                                {' '}Ready for the next item.
                            </span>
                        </div>
                    )}

                    {hasDuplicates && (
                        <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-amber-900 space-y-2">
                            <div className="flex items-center gap-2 text-amber-800">
                                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                                <h3 className="text-sm font-semibold">Possible duplicate products</h3>
                            </div>
                            <p className="text-xs text-amber-800/90">
                                Existing products match the name, code, or barcode you entered:
                            </p>
                            <div className="space-y-2 max-h-36 overflow-y-auto pr-1">
                                {duplicates.map(dup => (
                                    <div key={dup.id} className="bg-white border border-amber-200/80 rounded-md p-2.5 flex items-center justify-between gap-3">
                                        <div className="min-w-0">
                                            <p className="text-sm font-medium text-slate-800 truncate">{dup.name}</p>
                                            <p className="text-xs text-slate-500 mt-0.5">
                                                Code: {dup.code || 'N/A'} {dup.barcode ? `| Barcode: ${dup.barcode}` : ''} | Price:{' '}
                                                <CurrencyAmount value={dup.sellingPrice ?? 0} />
                                            </p>
                                        </div>
                                        {onUseExisting && (
                                            <button type="button" onClick={() => onUseExisting(dup)}
                                                className="shrink-0 px-3 py-1.5 bg-amber-100 hover:bg-amber-200 text-amber-900 font-semibold text-xs rounded-md transition-colors">
                                                {useExistingLabel}
                                            </button>
                                        )}
                                    </div>
                                ))}
                            </div>
                            <p className="text-[11px] text-amber-700 pt-1 border-t border-amber-200/60">
                                If this is a distinct product, save again to create it anyway.
                            </p>
                        </div>
                    )}

                    {error && (
                        <div className="bg-red-50 border border-red-200 text-red-700 px-3 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2">
                            <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
                            <span>{error}</span>
                        </div>
                    )}

                    {/* Image + identity */}
                    <h3 className={sectionCls}>Item details</h3>
                    <div className="flex gap-4">
                        <div className="shrink-0">
                            <label className={labelCls}>Item image</label>
                            <div
                                role="button"
                                tabIndex={0}
                                onClick={() => fileInputRef.current?.click()}
                                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInputRef.current?.click(); } }}
                                className="relative w-28 h-[6.5rem] border-2 border-dashed border-[#FDE6A9] bg-[#FFF8E7]/60 rounded-xl flex flex-col items-center justify-center text-[#C99A12] hover:bg-[#FFF8E7] hover:border-[#F5C742] transition-colors cursor-pointer overflow-hidden"
                                title="Upload product image (JPG, PNG, SVG)"
                            >
                                {imagePreview ? (
                                    <img src={imagePreview} alt="Product preview" className="w-full h-full object-contain" />
                                ) : (
                                    <>
                                        <ImagePlus className="h-6 w-6" />
                                        <span className="text-xs font-semibold mt-1.5">Upload</span>
                                        <span className="text-[9px] text-gray-400">JPG, PNG, SVG</span>
                                    </>
                                )}
                                {imagePreview && (
                                    <button type="button" onClick={(e) => { e.stopPropagation(); resetImage(); }}
                                        className="absolute top-1 right-1 p-1 rounded-full bg-white/90 text-red-500 hover:bg-red-50 shadow"
                                        title="Remove image">
                                        <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                )}
                            </div>
                            <input ref={fileInputRef} type="file" accept=".jpg,.jpeg,.png,.svg" className="hidden" onChange={handleImagePick} />
                        </div>
                        <div className="flex-1 min-w-0 space-y-3">
                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label className={labelCls}>Item code</label>
                                    <input type="text" value={form.code} onChange={e => set('code', e.target.value)}
                                        placeholder="e.g. PRD-001" className={inputCls} />
                                </div>
                                <div>
                                    <label className={labelCls}>Barcode</label>
                                    <div className="flex gap-2">
                                        <input type="text" value={form.barcode} onChange={e => set('barcode', e.target.value)}
                                            placeholder="Scan or generate" className={`${inputCls} font-mono min-w-0`} />
                                        <button type="button" onClick={handleGenerateBarcode}
                                            title="Generate barcode" aria-label="Generate barcode"
                                            className="h-10 w-10 shrink-0 rounded-lg border border-[#FDE6A9] bg-[#FFF8E7] flex items-center justify-center text-[#8A6A0A] hover:bg-[#FDE6A9] transition-colors">
                                            <RefreshCw className="h-4 w-4" />
                                        </button>
                                    </div>
                                </div>
                            </div>
                            <div>
                                <label className={labelCls}>Item name <span className="text-red-500">*</span></label>
                                <input ref={nameInputRef} autoFocus type="text" value={form.name} onChange={e => set('name', e.target.value)}
                                    placeholder="Enter item name" className={inputCls} />
                            </div>
                        </div>
                    </div>

                    <div>
                        <label className={labelCls}>Description</label>
                        <textarea rows={2} value={form.description} onChange={e => set('description', e.target.value)}
                            placeholder="Short description for receipts and online listing"
                            className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm text-[#1E293B] bg-white placeholder:text-gray-400 outline-none resize-none transition-colors focus:border-[#F5C742] focus:ring-2 focus:ring-[#F5C742]/30" />
                    </div>

                    {/* Classification */}
                    <h3 className={`${sectionCls} border-t border-gray-100 pt-4`}>Classification</h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-3">
                        <div>
                            <label className={labelCls}>Department</label>
                            <ClassificationDropdown
                                options={departments.map(d => ({ value: d.id, label: d.name }))}
                                value={form.department}
                                onChange={handleDepartmentChange}
                                onCreateNew={(name) => handleInlineCreate('department', name)}
                                placeholder="Select department"
                                creating={creatingType === 'department'}
                            />
                        </div>
                        <div>
                            <label className={labelCls}>Sub department</label>
                            <ClassificationDropdown
                                options={subDepartments
                                    .filter(sd => sd.active !== false || Number(sd.id) === Number(form.subDepartment))
                                    .map(sd => ({ value: sd.id, label: sd.name }))}
                                value={form.subDepartment}
                                onChange={(v) => set('subDepartment', v)}
                                onCreateNew={form.department ? (name) => handleInlineCreate('subDepartment', name) : undefined}
                                placeholder={form.department ? 'Select sub department' : 'Select a department first'}
                                disabled={!form.department}
                                creating={creatingType === 'subDepartment'}
                                noCreateMsg={form.department ? 'No sub departments found' : 'Select a department first'}
                            />
                        </div>
                        <div>
                            <label className={labelCls}>Brand <span className="text-red-500">*</span></label>
                            <ClassificationDropdown
                                options={brands.map(b => ({ value: b.id, label: b.name }))}
                                value={form.brand}
                                onChange={(v) => set('brand', v)}
                                onCreateNew={(name) => handleInlineCreate('brand', name)}
                                placeholder="Select brand"
                                creating={creatingType === 'brand'}
                            />
                        </div>
                        <div>
                            <label className={labelCls}>Unit <span className="text-red-500">*</span></label>
                            <ClassificationDropdown
                                options={units.map(u => ({ value: u.id, label: u.symbol && u.symbol.toLowerCase() !== u.name?.toLowerCase() ? `${u.name} (${u.symbol})` : u.name }))}
                                value={form.unit}
                                onChange={(v) => set('unit', v)}
                                onCreateNew={(name) => handleInlineCreate('unit', name)}
                                placeholder="Select unit"
                                creating={creatingType === 'unit'}
                            />
                        </div>
                    </div>

                    {/* Pricing */}
                    <div className="border-t border-gray-100 pt-4 space-y-3">
                        <h3 className={sectionCls}>Pricing &amp; tax</h3>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                            <div>
                                <label className={labelCls}>Cost (<CurrencySymbol />)</label>
                                <input type="number" min="0" step="0.01" value={form.cost}
                                    onChange={e => handlePricingChange('cost', e.target.value)} placeholder="0.00" className={inputCls} />
                            </div>
                            <div>
                                <label className={labelCls}>Markup %</label>
                                <input type="number" step="0.01" value={form.markup}
                                    onChange={e => handlePricingChange('markup', e.target.value)} placeholder="0.00" className={inputCls} />
                            </div>
                            <div>
                                <label className={labelCls}>GP %</label>
                                <input type="text" readOnly tabIndex={-1} value={form.gp} placeholder="0.00"
                                    title="Gross profit on the selling price (derived)" className={readOnlyCls} />
                            </div>
                            <div>
                                <label className={labelCls}>Price (<CurrencySymbol />) <span className="text-red-500">*</span></label>
                                <input type="number" min="0" step="0.01" value={form.sellingPrice}
                                    onChange={e => handlePricingChange('sellingPrice', e.target.value)} placeholder="0.00" className={inputCls} />
                            </div>
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                            <div>
                                <label className={labelCls}>Sales tax %</label>
                                <input type="number" min="0" max="100" step="0.01" value={form.salesTax}
                                    onChange={e => set('salesTax', e.target.value)}
                                    placeholder={defaultPlaceholder(branchVat)} className={inputCls}
                                    title="Leave blank to use the branch's Default VAT Rate. Enter 0 for zero-rated." />
                            </div>
                            <div>
                                <label className={labelCls}>Purchase tax %</label>
                                <input type="number" min="0" max="100" step="0.01" value={form.purchaseTax}
                                    onChange={e => set('purchaseTax', e.target.value)}
                                    placeholder={defaultPlaceholder(branchPurchaseTax)} className={inputCls}
                                    title="Leave blank to use the branch's Default Purchase Tax Rate." />
                            </div>
                        </div>
                        {!taxEnabled && (
                            <p className="text-[11px] text-slate-500">Tax is disabled for this branch, so no sales tax is charged.</p>
                        )}

                        <div className="grid grid-cols-3 gap-3">
                            <div className="rounded-xl bg-[#FFF8E7] border border-[#FDE6A9] px-3 py-2.5">
                                <p className="text-[10px] font-bold uppercase tracking-wide text-[#8A6A0A]/80">Cost incl. tax</p>
                                <p className="text-base font-black text-[#1E293B] mt-0.5"><CurrencyAmount value={costInclTax} /></p>
                            </div>
                            <div className="rounded-xl bg-[#FFF8E7] border border-[#FDE6A9] px-3 py-2.5">
                                <p className="text-[10px] font-bold uppercase tracking-wide text-[#8A6A0A]/80">Selling price incl. tax</p>
                                <p className="text-base font-black text-[#1E293B] mt-0.5"><CurrencyAmount value={priceBreakdown.total} /></p>
                            </div>
                            <div className={`rounded-xl px-3 py-2.5 border ${profitPerUnit < 0 ? 'bg-red-50 border-red-200' : 'bg-emerald-50 border-emerald-200'}`}>
                                <p className={`text-[10px] font-bold uppercase tracking-wide ${profitPerUnit < 0 ? 'text-red-700/80' : 'text-emerald-700/80'}`}>Profit per unit</p>
                                <p className={`text-base font-black mt-0.5 ${profitPerUnit < 0 ? 'text-red-600' : 'text-emerald-700'}`}>
                                    <CurrencyAmount value={profitPerUnit} />
                                </p>
                            </div>
                        </div>
                    </div>

                    {/* Opening stock — only when the host supplies a location picker. */}
                    {LocationPicker && (
                        <div className="border-t border-gray-100 pt-4 space-y-3">
                            <h3 className={sectionCls}>Opening stock</h3>
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                <div className="sm:col-span-2">
                                    <label className={labelCls}>Location (warehouse › bin)</label>
                                    <LocationPicker
                                        value={form.location}
                                        onChange={(loc) => set('location', loc || EMPTY_LOCATION)}
                                        placeholder="Select warehouse or bin…"
                                        menuPlacement="auto"
                                        menuZIndexClass="z-[130]"
                                    />
                                </div>
                                <div>
                                    <label className={labelCls}>
                                        Quantity{selectedUnitName ? ` (${selectedUnitName})` : ''}
                                    </label>
                                    <input type="number" min="0" step="any" value={form.openingQty}
                                        onChange={e => set('openingQty', e.target.value)} placeholder="0" className={inputCls} />
                                </div>
                            </div>
                            {openingStockError ? (
                                <p className="text-xs font-semibold text-red-600">{openingStockError}</p>
                            ) : openingQty > 0 ? (
                                <div className="flex items-start gap-2 rounded-xl border border-[#FDE6A9] bg-[#FFF8E7] px-3 py-2.5 text-xs text-[#8A6A0A]">
                                    <Info className="h-4 w-4 shrink-0 mt-px" />
                                    <span>
                                        Adds <span className="font-bold">{openingQty}</span> to{' '}
                                        <span className="font-bold">{form.location.binCode || form.location.warehouseName}</span>
                                        {costValue > 0
                                            ? <>, valued at <span className="font-bold"><CurrencyAmount value={costValue * openingQty} /></span> (cost × qty)</>
                                            : <> with no value, because no cost is entered</>}.
                                        {' '}Recorded once as opening stock; later changes go through Stock Taking or a GRN.
                                    </span>
                                </div>
                            ) : (
                                <p className="text-[11px] text-gray-500">Leave the quantity empty to create the product with no stock.</p>
                            )}
                        </div>
                    )}

                    {/* Less-used options stay out of the way. */}
                    <div className="border-t border-gray-100 pt-3">
                        <button type="button" onClick={() => setShowMore(v => !v)}
                            className="flex items-center gap-1.5 text-xs font-bold text-[#8A6A0A] hover:text-[#1E293B]">
                            <ChevronDown className={`h-4 w-4 transition-transform ${showMore ? 'rotate-180' : ''}`} />
                            More options (category, low stock alert)
                        </button>
                        {showMore && (
                            <div className="mt-3 space-y-3">
                                <div>
                                    <label className={labelCls}>Category</label>
                                    <ClassificationDropdown
                                        /* 'General' stays pickable even before the list loads; the backend
                                           registers it on save if this tenant has no such row. */
                                        options={[...new Set(['General', ...categories])].map(c => ({ value: c, label: c }))}
                                        value={form.category}
                                        onChange={(v) => set('category', v)}
                                        onCreateNew={(name) => handleInlineCreate('category', name)}
                                        placeholder="Select category"
                                        creating={creatingType === 'category'}
                                    />
                                </div>
                                <div className="sm:w-1/2 sm:pr-1.5">
                                    <label className={labelCls}>Low stock alert (qty)</label>
                                    <input type="number" min="0" step="1" value={form.alertQuantity}
                                        onChange={e => set('alertQuantity', e.target.value)} placeholder="0" className={inputCls} />
                                </div>
                                {/* Hosts without a location picker (POS, ProductSelector) cannot post
                                    opening stock, so point to where it is done instead. */}
                                {!LocationPicker && <div className="flex items-start gap-2 rounded-xl border border-[#FDE6A9] bg-[#FFF8E7] px-3 py-2.5 text-xs text-[#8A6A0A]">
                                    <Info className="h-4 w-4 shrink-0 mt-px" />
                                    <span>
                                        New products start with zero stock. To bring in opening stock, use
                                        <span className="font-bold"> Inventory › Stock Taking › Opening Inventory</span>, or receive it through a GRN.
                                    </span>
                                </div>}
                            </div>
                        )}
                    </div>
                </div>

                {/* Footer */}
                <div className="px-6 py-4 border-t border-gray-100 bg-gray-50 flex items-center gap-2 shrink-0">
                    <button type="button" onClick={onClose} disabled={!!saving}
                        className="h-11 px-5 rounded-xl border border-gray-200 bg-white text-sm font-semibold text-gray-600 hover:bg-gray-100 transition-colors disabled:opacity-50">
                        Cancel
                    </button>
                    <div className="ml-auto flex items-center gap-2">
                        {allowAddAnother && (
                            <button type="button" onClick={() => handleSave({ addAnother: true })}
                                disabled={busy || !canSave}
                                className="h-11 px-4 rounded-xl border border-[#F5C742] bg-white text-sm font-bold text-[#1E293B] hover:bg-[#FFF8E7] transition-colors flex items-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed">
                                {saving === 'another' && <Loader2 className="h-4 w-4 animate-spin" />}
                                {hasDuplicates ? 'Create anyway and add another' : 'Save and add another'}
                            </button>
                        )}
                        <button type="button" onClick={() => handleSave()}
                            disabled={busy || !canSave}
                            className={`h-11 px-5 rounded-xl text-sm font-bold shadow-md transition-all flex items-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed ${hasDuplicates
                                ? 'bg-amber-600 hover:bg-amber-700 shadow-amber-600/20 text-white'
                                : 'bg-[#F5C742] hover:bg-[#E5B732] shadow-[#F5C742]/30 text-[#1E293B]'}`}>
                            {saving === 'save'
                                ? <Loader2 className="h-4 w-4 animate-spin" />
                                : !hasDuplicates && <Plus className="h-4 w-4" />}
                            {hasDuplicates ? 'Create anyway' : submitLabel}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default QuickAddProductModal;
