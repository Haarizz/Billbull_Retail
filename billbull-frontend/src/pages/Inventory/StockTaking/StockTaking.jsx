import React, { useState, useRef, useEffect } from 'react';
import {
    ChevronRight, Plus, Download, Search, Settings,
    ChevronDown, RefreshCw, Eye, MoreHorizontal,
    FileText, Calendar, Box, ClipboardList,
    CheckCircle2, Clock, AlertCircle, Undo2, Save,
    ArrowLeft, Barcode, Keyboard, Filter, Upload,
    CheckSquare, MousePointer2, Info, User, PackageSearch, X,
    Check, XCircle, Image as ImageIcon, FileDown, Package, AlertTriangle, Trash2,
    PlusCircle, MinusCircle, Activity
} from 'lucide-react';
import ExportDropdown from '../../../components/common/ExportDropdown';
import { exportToExcel, exportToPDF } from '@billbull/shared/utils/exportUtils';
import CurrencyAmount from '@billbull/shared/components/CurrencyAmount';
import PaginationFooter from '../../../components/common/PaginationFooter';
import { formatDisplayDate } from '@billbull/shared/utils/dateUtils';
import { getListSerialNumber, withListSerialNumbers } from '../../../utils/serialNumbering';

// ==========================================
// CONFIGURATION
// ==========================================

const STOCK_TAKING_COLUMNS = [
    { header: 'S.No.', key: 'sNo', width: 8 },
    { header: 'Session ID', key: 'id', width: 20 },
    { header: 'Warehouse', key: 'warehouse', width: 20 },
    { header: 'Created By', key: 'createdBy', width: 20 },
    { header: 'Started On', key: 'startedOn', width: 15 },
    { header: 'Status', key: 'status', width: 15 },
    { header: 'Progress', key: 'progress', width: 12 },
    { header: 'Total', key: 'total', width: 12 },
    { header: 'Variance Qty', key: 'totalVarianceQty', width: 15 },
    { header: 'Variance Value', key: 'totalVarianceValue', width: 15 }
];
import { getImageUrl } from '@billbull/shared/utils/urlUtils';
import ExcelJS from 'exceljs';
import { useNavigate } from 'react-router-dom';
import { getWarehouses, getWarehouseStock, getWarehouseProductStock, getWarehouseBins, getWarehouseStockSummary } from '../../../api/warehouseApi';
import { searchExactProducts, searchProductByBarcode } from '@billbull/shared/api/productsApi';
import { getDepartments } from '@billbull/shared/api/departmentsApi';
import { getBrands } from '@billbull/shared/api/brandsApi';
import ProductSelector from '../../../components/ProductSelector';
import { useBranch } from '@billbull/shared/context/BranchContext';
import {
    createStockTakeSession,
    getStockTakeSessions,
    getStockTakeSession,
    updateItemCount as updateApiCount,
    updateItemBin as updateApiBin,
    submitForApproval,
    addItemToSession,
    bulkUpdateItems,
    deleteStockTakeItem,
    approveStockTakeSession,
    rejectStockTakeSession,
    deleteStockTakeSession,
    getProductsForStockTake,
    addItemBatch,
    updateItemLot,
    deleteItemLot,
    previewNextBatchNumber,
    scanStockTakeUnit,
    getStockTakeCoverage,
    resolveStockTakeUnitScan,
} from '../../../api/stockTakeApi';

const parseImpactAmount = (impact) => {
    if (typeof impact === 'number') return impact;
    const raw = String(impact || '').trim();
    if (!raw || raw === '-') return 0;
    const amount = Number(raw.replace(/[^0-9.]/g, '')) || 0;
    return raw.includes('-') ? -amount : amount;
};

const ImpactAmount = ({ value }) => {
    const amount = parseImpactAmount(value);
    if (!amount) return '-';
    return <>{amount > 0 ? '+' : ''}<CurrencyAmount value={Math.abs(amount)} /></>;
};

// Batch / expiry editor — rendered inside the count modal for tracked items
// (batch-controlled, expiry-controlled, or both — each toggle is independent).
// countedQty is derived from the sum of batch quantities (server-side); the user enters per-batch rows here.
//
// One UI row corresponds to one logical lot. Storage-wise, a lot of qty=N is N
// per-unit rows in stock_take_item_batches, each with its own batch_number ending
// in -1, -2, ..., -N. The backend exposes them grouped via item.lotGroups; this
// editor renders those groups and uses the lot-level update/delete endpoints to
// apply the user's edits to all underlying unit rows in one call.
//
// Three operations are supported:
//   a. Count existing batch       — edit qty on a seeded lot (adds/removes unit rows)
//   b. Add new physical batch     — use the bottom add form (creates a new lot of N units)
//   c. Correct batch / expiry     — edit batch # or expiry on a seeded lot (renames/retags every unit row in the lot)
const BatchEditor = ({ item, disabled, onChange }) => {
    const [lots, setLots] = useState(item?.lotGroups || []);
    const [draft, setDraft] = useState({ batchNumber: '', expiryDate: '', quantity: 1 });
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => { setLots(item?.lotGroups || []); }, [item?.id, item?.lotGroups]);

    const batchEnabled = !!item?.batchEnabled;
    const expiryEnabled = !!item?.expiryEnabled;
    // Each tracking dimension is independent: a value is required only when its
    // corresponding product toggle is on. Batch # falls back to a server-generated
    // value if left blank, so it isn't strictly required client-side.
    const expiryRequired = expiryEnabled;

    // The server returns the latest StockTakeItem after every lot mutation. Its
    // lotGroups array becomes our new state; the parent gets the same object so
    // it can refresh totals and item status.
    const applyServerItem = (serverItem) => {
        if (serverItem && Array.isArray(serverItem.lotGroups)) {
            setLots(serverItem.lotGroups);
            onChange?.(serverItem);
        }
    };

    const handlePrefillBatchNumber = async () => {
        if (!item?.id) return;
        try {
            const res = await previewNextBatchNumber(item.id);
            setDraft(d => ({ ...d, batchNumber: res?.batchNumber || '' }));
        } catch (e) {
            // non-fatal
        }
    };

    const handleAdd = async () => {
        setError('');
        const qty = parseInt(draft.quantity, 10);
        if (!Number.isFinite(qty) || qty <= 0) { setError('Quantity must be > 0'); return; }
        if (expiryRequired && !draft.expiryDate) { setError('Expiry date is required'); return; }
        setBusy(true);
        try {
            // Backend creates qty per-unit rows for this lot.
            await addItemBatch(item.id, {
                batchNumber: draft.batchNumber?.trim() || null,
                expiryDate: draft.expiryDate || null,
                quantity: qty,
            });
            // Re-fetch the item via the parent (the saved response is the unit-row list,
            // not the full item). Easiest path: ask the parent to refresh the modal item.
            onChange?.(null);
            setDraft({ batchNumber: '', expiryDate: '', quantity: 1 });
        } catch (e) {
            setError(e?.response?.data?.message || 'Failed to add batch');
        } finally {
            setBusy(false);
        }
    };

    const handleDeleteLot = async (lot) => {
        setBusy(true);
        try {
            await deleteItemLot(item.id, {
                lotPrefix: lot.batchNumber,
                matchExpiry: lot.expiryDate || null,
                seeded: lot.seeded,
            });
            onChange?.(null);
        } catch (e) {
            setError(e?.response?.data?.message || 'Failed to delete batch');
        } finally {
            setBusy(false);
        }
    };

    const handleUpdateLot = async (lot, patch) => {
        setBusy(true);
        try {
            const saved = await updateItemLot(item.id, {
                lotPrefix: lot.batchNumber,
                matchExpiry: lot.expiryDate || null,
                seeded: lot.seeded,
                newBatchNumber: patch.batchNumber ?? null,
                newExpiryDate: patch.expiryDate ?? null,
                newQuantity: patch.quantity ?? null,
            });
            // Server returns the unit rows for the (renamed) lot, but lot mutations may
            // affect siblings (e.g., recompute). Ask parent to refresh for accuracy.
            if (saved) {
                onChange?.(null);
            }
        } catch (e) {
            setError(e?.response?.data?.message || 'Failed to update batch');
        } finally {
            setBusy(false);
        }
    };

    const seededLots = lots.filter(l => l.seeded);
    const newLots = lots.filter(l => !l.seeded);
    const total = lots.reduce((s, l) => s + (parseInt(l.quantity, 10) || 0), 0);

    const renderLotRow = (lot, { allowDelete }) => (
        <tr key={lot.lotKey} className="border-t border-slate-100">
            {batchEnabled && (
                <td className="px-2 py-1.5">
                    <input
                        type="text"
                        disabled={disabled || busy}
                        defaultValue={lot.batchNumber || ''}
                        onBlur={(e) => {
                            const v = e.target.value.trim();
                            if (v && v !== lot.batchNumber) {
                                handleUpdateLot(lot, { batchNumber: v });
                            }
                        }}
                        className="w-full min-w-36 border border-slate-200 rounded px-1 py-0.5 font-mono text-[11px]"
                        title={lot.legacy ? 'Legacy single-row batch' : `Lot covers units 1–${lot.quantity}`}
                    />
                </td>
            )}
            {expiryEnabled && (
                <td className="px-2 py-1.5">
                    <input
                        type="date"
                        disabled={disabled || busy}
                        value={lot.expiryDate || ''}
                        onChange={(e) => handleUpdateLot(lot, { expiryDate: e.target.value || null })}
                        className="border border-slate-200 rounded px-1 py-0.5 text-[11px]"
                    />
                </td>
            )}
            <td className="px-2 py-1.5 text-right">
                <input
                    type="number"
                    min={0}
                    disabled={disabled || busy}
                    defaultValue={lot.quantity}
                    onBlur={(e) => {
                        const v = parseInt(e.target.value, 10);
                        if (Number.isFinite(v) && v > 0 && v !== lot.quantity) {
                            handleUpdateLot(lot, { quantity: v });
                        }
                    }}
                    className="w-16 border border-slate-200 rounded px-1 py-0.5 text-[11px] text-right"
                />
            </td>
            <td className="px-2 py-1.5 text-right">
                {allowDelete ? (
                    <button
                        type="button"
                        disabled={disabled || busy}
                        onClick={() => handleDeleteLot(lot)}
                        className="text-red-500 hover:text-red-700 disabled:opacity-50"
                        title="Remove this physical batch"
                    >
                        <Trash2 className="h-3.5 w-3.5" />
                    </button>
                ) : (
                    <span className="text-[10px] text-slate-300" title="Existing batches cannot be removed — to retire one, correct or zero its quantity">—</span>
                )}
            </td>
        </tr>
    );

    return (
        <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-4">
            <div>
                <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wide">
                    {batchEnabled && expiryEnabled ? 'Batches' : batchEnabled ? 'Batch Numbers' : 'Expiry Dates'}
                </p>
                <p className="text-[10px] text-slate-400">Counted quantity = sum of row quantities ({total})</p>
            </div>

            {/* Section A — Existing rows (Count existing / Correct identity) */}
            <div>
                <div className="flex items-center justify-between mb-1.5">
                    <div>
                        <p className="text-[10px] font-bold text-slate-700 uppercase tracking-wide">
                            Existing {batchEnabled && expiryEnabled ? 'Batches' : batchEnabled ? 'Batches' : 'Lots'}
                        </p>
                        <p className="text-[10px] text-slate-400">
                            Edit Qty to <strong>count existing</strong>.
                            {(batchEnabled || expiryEnabled) && (
                                <> Edit {batchEnabled && 'Batch #'}{batchEnabled && expiryEnabled && ' or '}{expiryEnabled && 'Expiry'} to <strong>correct</strong> the identity.</>
                            )}
                        </p>
                    </div>
                </div>
                {seededLots.length > 0 ? (
                    <div className="border border-amber-100 bg-amber-50/30 rounded-lg overflow-hidden">
                        <table className="bb-nowrap-table w-full text-xs">
                            <thead className="bg-amber-50 text-[10px] uppercase tracking-wide text-amber-700">
                                <tr>
                                    {batchEnabled && <th className="px-2 py-1.5 text-left">Batch #</th>}
                                    {expiryEnabled && <th className="px-2 py-1.5 text-left">Expiry</th>}
                                    <th className="px-2 py-1.5 text-right">Qty</th>
                                    <th className="px-2 py-1.5"></th>
                                </tr>
                            </thead>
                            <tbody>
                                {seededLots.map(b => renderLotRow(b, { allowDelete: false }))}
                            </tbody>
                        </table>
                    </div>
                ) : (
                    <p className="text-[10px] text-slate-400 italic px-1">
                        No existing batches in this bin. Assign a bin first, or add a new physical batch below.
                    </p>
                )}
            </div>

            {/* Section B — New physical batches (Add new) */}
            <div>
                <div className="mb-1.5">
                    <p className="text-[10px] font-bold text-slate-700 uppercase tracking-wide">New Physical Batches</p>
                    <p className="text-[10px] text-slate-400">Use this section to <strong>add new</strong> stock you found that isn't in any existing batch.</p>
                </div>
                {newLots.length > 0 && (
                    <div className="border border-emerald-100 bg-emerald-50/20 rounded-lg overflow-hidden mb-3">
                        <table className="bb-nowrap-table w-full text-xs">
                            <thead className="bg-emerald-50 text-[10px] uppercase tracking-wide text-emerald-700">
                                <tr>
                                    {batchEnabled && <th className="px-2 py-1.5 text-left">Batch #</th>}
                                    {expiryEnabled && <th className="px-2 py-1.5 text-left">Expiry</th>}
                                    <th className="px-2 py-1.5 text-right">Qty</th>
                                    <th className="px-2 py-1.5"></th>
                                </tr>
                            </thead>
                            <tbody>
                                {newLots.map(b => renderLotRow(b, { allowDelete: true }))}
                            </tbody>
                        </table>
                    </div>
                )}

                {!disabled && (
                    <div className="border border-dashed border-slate-200 rounded-lg p-2.5">
                        <div className="flex flex-wrap gap-2 items-end">
                            {batchEnabled && (
                                <div className="flex-1 min-w-[160px]">
                                    <label className="block text-[10px] font-bold text-slate-500 mb-1">Batch Number</label>
                                    <div className="flex gap-1">
                                        <input
                                            type="text"
                                            placeholder="(auto)"
                                            value={draft.batchNumber}
                                            onChange={(e) => setDraft(d => ({ ...d, batchNumber: e.target.value }))}
                                            className="flex-1 min-w-0 h-8 border border-slate-200 rounded px-2 text-[11px] focus:outline-none focus:ring-1 focus:ring-amber-400"
                                        />
                                        <button
                                            type="button"
                                            onClick={handlePrefillBatchNumber}
                                            title="Generate batch number"
                                            className="h-8 px-2 text-[10px] font-bold border border-slate-200 rounded hover:bg-slate-50 shrink-0"
                                        >
                                            Gen
                                        </button>
                                    </div>
                                </div>
                            )}
                            {expiryEnabled && (
                                <div className="flex-1 min-w-[140px]">
                                    <label className="block text-[10px] font-bold text-slate-500 mb-1">
                                        Expiry {expiryRequired && <span className="text-red-500">*</span>}
                                    </label>
                                    <input
                                        type="date"
                                        value={draft.expiryDate}
                                        onChange={(e) => setDraft(d => ({ ...d, expiryDate: e.target.value }))}
                                        className="w-full h-8 border border-slate-200 rounded px-2 text-[11px] focus:outline-none focus:ring-1 focus:ring-amber-400"
                                    />
                                </div>
                            )}
                            <div className="w-20 shrink-0">
                                <label className="block text-[10px] font-bold text-slate-500 mb-1">Qty</label>
                                <input
                                    type="number"
                                    min={1}
                                    value={draft.quantity}
                                    onChange={(e) => setDraft(d => ({ ...d, quantity: e.target.value }))}
                                    className="w-full h-8 border border-slate-200 rounded px-2 text-[11px] text-right focus:outline-none focus:ring-1 focus:ring-amber-400"
                                />
                            </div>
                            <div className="w-10 shrink-0">
                                <button
                                    type="button"
                                    disabled={busy}
                                    onClick={handleAdd}
                                    title="Add new physical batch"
                                    className="w-full h-8 flex items-center justify-center text-base font-bold text-slate-900 bg-[#F5C742] hover:bg-amber-400 rounded disabled:opacity-50 leading-none"
                                >
                                    +
                                </button>
                            </div>
                        </div>
                    </div>
                )}
            </div>

            {error && <p className="text-[10px] text-red-500">{error}</p>}
        </div>
    );
};

// Compact bin selector used in the items table and count modal
const BinSelector = ({ itemId, binId, bins, onBinChange, disabled, size = 'sm' }) => {
    const [open, setOpen] = useState(false);
    const [filter, setFilter] = useState('');
    const ref = useRef(null);

    // Reflect the prop directly (no local optimistic copy). The parent owns the
    // optimistic update inside its own setSelectedSession, which keeps the dropdown's
    // displayed value consistent when the user cancels a multi-bin confirm dialog
    // (in that case the parent never applied the change, so the old prop wins).

    useEffect(() => {
        if (!open) { setFilter(''); return; }
        const handleOutside = (e) => {
            if (ref.current && !ref.current.contains(e.target)) setOpen(false);
        };
        // Use capture=true so this fires before row-level handlers
        document.addEventListener('mousedown', handleOutside, true);
        return () => document.removeEventListener('mousedown', handleOutside, true);
    }, [open]);

    const filtered = filter.trim()
        ? bins.filter(b => b.code.toLowerCase().includes(filter.toLowerCase()) || b.name?.toLowerCase().includes(filter.toLowerCase()))
        : bins;

    const selected = bins.find(b => String(b.id) === String(binId));

    const handleSelect = (e, bin) => {
        e.stopPropagation();
        e.preventDefault();
        const newBinId = bin ? bin.id : null;
        setOpen(false);
        onBinChange(itemId, newBinId); // parent applies the optimistic update + persists
    };

    if (size === 'sm') {
        return (
            <div ref={ref} className="relative inline-flex justify-center" onClick={(e) => e.stopPropagation()}>
                <button
                    type="button"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => { e.stopPropagation(); if (!disabled) setOpen(o => !o); }}
                    disabled={disabled}
                    className={`inline-flex ${selected ? 'flex-row rounded-full items-center px-2 py-1' : 'flex-col items-center justify-center p-1.5 rounded-lg'} text-[10px] font-bold border transition-all
                        ${selected
                            ? 'bg-green-50 border-green-300 text-green-700 hover:bg-green-100'
                            : 'bg-red-50/50 border-red-200 text-red-600 hover:bg-red-100'}
                        ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
                >
                    {selected ? (
                        <>
                            <span>🟢</span>
                            <span>{selected.code}</span>
                            {!disabled && <ChevronDown className="h-2.5 w-2.5 opacity-60 ml-1" />}
                        </>
                    ) : (
                        <>
                            <span className="flex items-center gap-1 text-[9px] uppercase tracking-wider text-red-500">
                                <AlertTriangle className="h-3 w-3" /> Bin Required
                            </span>
                            <span className="bg-white border border-red-200 text-red-600 px-2 py-0.5 rounded shadow-sm hover:bg-red-50 transition-colors mt-1">
                                [ Assign Bin ]
                            </span>
                        </>
                    )}
                </button>

                {open && (
                    <div
                        className="absolute top-full mt-1 left-1/2 -translate-x-1/2 z-50 w-52 bg-white border border-slate-200 rounded-xl shadow-xl shadow-slate-200/80"
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => e.stopPropagation()}
                    >
                        {bins.length > 6 && (
                            <div className="px-2 pt-2">
                                <input
                                    autoFocus
                                    value={filter}
                                    onChange={e => setFilter(e.target.value)}
                                    placeholder="Search bins…"
                                    className="w-full px-2 py-1 text-[10px] border border-slate-200 rounded-lg outline-none focus:ring-1 focus:ring-amber-400"
                                />
                            </div>
                        )}
                        <div className="max-h-44 overflow-y-auto py-1">
                            <button
                                type="button"
                                onMouseDown={(e) => e.stopPropagation()}
                                onClick={(e) => handleSelect(e, null)}
                                className="w-full text-left px-3 py-2 text-[10px] font-medium text-slate-400 hover:bg-slate-50 flex items-center gap-2"
                            >
                                <span className="w-1.5 h-1.5 rounded-full bg-slate-200 shrink-0" />
                                None
                            </button>
                            {filtered.map(b => (
                                <button
                                    key={b.id}
                                    type="button"
                                    onMouseDown={(e) => e.stopPropagation()}
                                    onClick={(e) => handleSelect(e, b)}
                                    className={`w-full text-left px-3 py-2 text-[10px] font-bold flex items-center gap-2 transition-colors
                                        ${String(b.id) === String(binId)
                                            ? 'bg-amber-50 text-amber-700'
                                            : 'text-slate-700 hover:bg-slate-50'}`}
                                >
                                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${String(b.id) === String(binId) ? 'bg-amber-400' : 'bg-slate-200'}`} />
                                    <span className="font-mono">{b.code}</span>
                                    {b.name && <span className="text-slate-400 font-normal truncate ml-1">— {b.name}</span>}
                                    {String(b.id) === String(binId) && <Check className="h-2.5 w-2.5 ml-auto text-amber-500 shrink-0" />}
                                </button>
                            ))}
                            {filtered.length === 0 && (
                                <p className="px-3 py-2 text-[10px] text-slate-400 text-center">No bins found</p>
                            )}
                        </div>
                    </div>
                )}
            </div>
        );
    }

    // Full-width modal variant (size === 'lg')
    return (
        <div ref={ref} className="relative">
            <button
                type="button"
                onClick={() => { if (!disabled) setOpen(o => !o); }}
                disabled={disabled}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl border text-xs font-bold transition-all
                    ${selected
                        ? 'bg-amber-50 border-amber-300 text-amber-700'
                        : 'bg-white border-slate-200 text-slate-400'}
                    ${disabled ? 'opacity-50 cursor-not-allowed' : 'hover:border-amber-400 cursor-pointer'}`}
            >
                <span className="flex items-center gap-2">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${selected ? 'bg-amber-400' : 'bg-slate-200'}`} />
                    {selected ? `${selected.code}${selected.name ? ` — ${selected.name}` : ''}` : 'No Bin Assigned'}
                </span>
                <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''} ${selected ? 'text-amber-500' : 'text-slate-300'}`} />
            </button>

            {open && (
                <div
                    className="absolute top-full mt-1 left-0 right-0 z-50 bg-white border border-slate-200 rounded-xl shadow-xl shadow-slate-200/80"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                >
                    {bins.length > 5 && (
                        <div className="px-3 pt-2.5">
                            <input
                                autoFocus
                                value={filter}
                                onChange={e => setFilter(e.target.value)}
                                placeholder="Search bins…"
                                className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg outline-none focus:ring-1 focus:ring-amber-400"
                            />
                        </div>
                    )}
                    <div className="max-h-48 overflow-y-auto py-1.5">
                        <button
                            type="button"
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={(e) => handleSelect(e, null)}
                            className="w-full text-left px-3 py-2 text-xs font-medium text-slate-400 hover:bg-slate-50 flex items-center gap-2.5"
                        >
                            <span className="w-2 h-2 rounded-full bg-slate-200 shrink-0" />
                            No Bin Assigned
                        </button>
                        {filtered.map(b => (
                            <button
                                key={b.id}
                                type="button"
                                onMouseDown={(e) => e.stopPropagation()}
                                onClick={(e) => handleSelect(e, b)}
                                className={`w-full text-left px-3 py-2 text-xs font-bold flex items-center gap-2.5 transition-colors
                                    ${String(b.id) === String(binId)
                                        ? 'bg-amber-50 text-amber-700'
                                        : 'text-slate-700 hover:bg-slate-50'}`}
                            >
                                <span className={`w-2 h-2 rounded-full shrink-0 ${String(b.id) === String(binId) ? 'bg-amber-400' : 'bg-slate-200'}`} />
                                <span className="font-mono font-bold">{b.code}</span>
                                {b.name && <span className="text-slate-400 font-normal truncate">— {b.name}</span>}
                                {String(b.id) === String(binId) && (
                                    <Check className="h-3 w-3 ml-auto text-amber-500 shrink-0" />
                                )}
                            </button>
                        ))}
                        {filtered.length === 0 && (
                            <p className="px-3 py-3 text-xs text-slate-400 text-center">No bins found</p>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
};

const getStatusStyle = (status) => {
    switch (status) {
        case 'In Progress': return 'bg-amber-100 text-amber-700 border-amber-200';
        case 'Completed': return 'bg-emerald-100 text-emerald-700 border-emerald-200';
        case 'Pending Approval': return 'bg-blue-100 text-blue-700 border-blue-200';
        case 'Variance': return 'text-amber-600 bg-amber-50 border-amber-200';
        case 'Matched': return 'text-emerald-600 bg-emerald-50 border-emerald-200';
        case 'Pending': return 'text-slate-400 bg-slate-50 border-slate-200';
        default: return 'bg-slate-100 text-slate-700 border-slate-200';
    }
};

const BACKEND_LOCAL_DATETIME_REGEX = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?)?$/;
const ISO_TIMEZONE_SUFFIX_REGEX = /(Z|[+-]\d{2}:\d{2})$/i;

const parseStockTakeTimestamp = (value) => {
    if (!value) return null;
    if (value instanceof Date) {
        return Number.isNaN(value.getTime()) ? null : value;
    }
    if (typeof value === 'number') {
        const parsed = new Date(value);
        return Number.isNaN(parsed.getTime()) ? null : parsed;
    }
    if (typeof value !== 'string') return null;

    const normalized = value.trim();
    if (!normalized) return null;

    if (ISO_TIMEZONE_SUFFIX_REGEX.test(normalized)) {
        const parsed = new Date(normalized);
        return Number.isNaN(parsed.getTime()) ? null : parsed;
    }

    const match = normalized.match(BACKEND_LOCAL_DATETIME_REGEX);
    if (match) {
        const [, year, month, day, hour = '0', minute = '0', second = '0', fraction = '0'] = match;
        const milliseconds = Number((fraction + '000').slice(0, 3));
        return new Date(
            Number(year),
            Number(month) - 1,
            Number(day),
            Number(hour),
            Number(minute),
            Number(second),
            milliseconds
        );
    }

    const parsed = new Date(normalized);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const getSessionTimestamp = (session, field) => session?.[`${field}Iso`] || session?.[field] || null;

const formatStockTakeDate = (value) => {
    const parsed = parseStockTakeTimestamp(value);
    return parsed ? formatDisplayDate(parsed) : '-';
};

const formatStockTakeTime = (value, { includeSeconds = false } = {}) => {
    const parsed = parseStockTakeTimestamp(value);
    if (!parsed) return '';

    return parsed.toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        ...(includeSeconds ? { second: '2-digit' } : {}),
    });
};

const mapSessionTimestamps = (session) => {
    const startedAt = getSessionTimestamp(session, 'createdAt');
    const completedAt = getSessionTimestamp(session, 'reconciledAt');

    return {
        startedOn: formatStockTakeDate(startedAt),
        startedTime: formatStockTakeTime(startedAt),
        completedOn: completedAt ? formatStockTakeDate(completedAt) : null,
        completedTime: completedAt ? formatStockTakeTime(completedAt) : null,
    };
};

const resolveProductImage = (product) => {
    if (!product) return null;
    return (
        product.image ||
        product.primaryImage ||
        product.thumbnailUrl ||
        product.imageUrl ||
        product.photo ||
        product.product?.image ||
        product.product?.primaryImage ||
        product.product?.thumbnailUrl ||
        product.product?.imageUrl ||
        null
    );
};

const resolveProductBrand = (product) => {
    if (!product) return 'General';
    if (typeof product.brand === 'object') return product.brand?.name || product.brandName || 'General';
    return product.brand || product.brandName || product.product?.brand?.name || 'General';
};

const resolveProductCategory = (product) => (
    product?.category ||
    product?.departmentName ||
    product?.product?.category ||
    product?.product?.department?.name ||
    'Uncategorized'
);

const normalizeSelectorProduct = (product, detail = null) => {
    const detailProduct = detail?.product || null;
    const baseProduct = detailProduct || product?.product || product || {};
    const detailBarcode =
        detail?.inventory?.packings?.find?.(packing => packing.barcode)?.barcode ||
        product?.inventory?.packings?.find?.(packing => packing.barcode)?.barcode ||
        '';
    const brand = resolveProductBrand(product) || resolveProductBrand(detail) || baseProduct.brand?.name || 'General';
    const category = (
        product?.category ||
        product?.departmentName ||
        detailProduct?.category ||
        detailProduct?.department?.name ||
        resolveProductCategory(product) ||
        resolveProductCategory(detail) ||
        'Uncategorized'
    );
    const batchEnabled = !!(
        product?.batchEnabled ??
        product?.isBatch ??
        product?.product?.isBatch ??
        detailProduct?.isBatch ??
        baseProduct.isBatch ??
        false
    );
    const expiryEnabled = !!(
        product?.expiryEnabled ??
        product?.product?.expiryEnabled ??
        detailProduct?.expiryEnabled ??
        baseProduct.expiryEnabled ??
        false
    );

    return {
        ...product,
        id: product?.id ?? baseProduct.id ?? null,
        name: product?.name || baseProduct.name || '',
        code: product?.code || baseProduct.code || '',
        sku: product?.sku || baseProduct.sku || baseProduct.code || '',
        barcode: product?.barcode || product?.barcodes?.[0]?.barcode || detailBarcode || '',
        image: resolveProductImage(detail) || resolveProductImage(product),
        brand,
        brandName: product?.brandName || brand,
        category,
        departmentName: product?.departmentName || detailProduct?.department?.name || null,
        description: product?.description || product?.shortDesc || baseProduct.shortDesc || baseProduct.description || baseProduct.name || '',
        cost: product?.cost ?? detail?.pricing?.cost ?? null,
        retailPrice: product?.retailPrice ?? detail?.pricing?.retailPrice ?? product?.sellingPrice ?? null,
        sellingPrice: product?.sellingPrice ?? detail?.pricing?.retailPrice ?? product?.retailPrice ?? null,
        stock: product?.stock ?? 0,
        batchEnabled,
        expiryEnabled,
    };
};

const mapStockTakeItem = (item) => ({
    ...item,
    barcode: item?.barcode || item?.product?.barcode || '',
    batches: item?.batches || [],
    impact: item?.varianceValue ? `${item.varianceValue > 0 ? '+' : ''}AED ${Math.abs(item.varianceValue).toFixed(2)}` : null,
    status: item?.status ? item.status.charAt(0) + item.status.slice(1).toLowerCase() : 'Pending',
});

const isInventoryCountingSession = (session) => (
    session?.type === 'INVENTORY_COUNTING' ||
    session?.type === 'Inventory Counting'
);

const mapScanStatusMessage = (status) => {
    switch (status) {
        case 'COUNTED': return { type: 'success', title: 'Unit Counted', message: 'The unit barcode was counted.' };
        case 'WRONG_BIN': return { type: 'warning', title: 'Wrong Location', message: 'The unit was counted in a different bin than expected.' };
        case 'DUPLICATE':
        case 'ALREADY_COUNTED': return { type: 'warning', title: 'Duplicate Scan', message: 'This unit was already counted.' };
        case 'UNKNOWN': return { type: 'warning', title: 'Unexpected Barcode', message: 'This barcode is not in the expected stock snapshot.' };
        default: return { type: 'info', title: 'Scan Recorded', message: 'The scan was recorded.' };
    }
};

const ListView = ({
    activeTab,
    setActiveTab,
    allSessions,
    sessionsLoading = false,
    searchTerm,
    setSearchTerm,
    setIsCreateModalOpen,
    handleActionClick,
    handleViewOnlyClick,
    handleDeleteSession,
    ChevronRight, Plus, Download, Search, ClipboardList, Eye, Filter, Trash2,
    getStatusStyle
}) => {
    const tabs = ['All Sessions', 'In Progress', 'Completed', 'Pending Approval'];
    // BB-013: Apply both tab filter and search term filter
    const filteredSessions = allSessions
        .filter(s => activeTab === 'All Sessions' || s.status === activeTab)
        .filter(s => !searchTerm ||
            s.id?.toLowerCase().includes(searchTerm.toLowerCase()) ||
            s.warehouse?.toLowerCase().includes(searchTerm.toLowerCase()) ||
            s.createdBy?.toLowerCase().includes(searchTerm.toLowerCase()));

    // Client-side pagination for the sessions table.
    const LIST_PAGE_SIZE = 30;
    const [listPage, setListPage] = useState(0);
    useEffect(() => { setListPage(0); }, [activeTab, searchTerm]);
    const pagedSessions = filteredSessions.slice(listPage * LIST_PAGE_SIZE, (listPage + 1) * LIST_PAGE_SIZE);

    return (
        <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
            {/* Header */}
            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                <div className="space-y-1">
                    <div className="flex items-center gap-2 text-sm text-slate-500">
                        <span>Inventory & Registries</span>
                        <ChevronRight className="h-4 w-4" />
                        <span className="text-slate-900 font-medium">Stock Taking</span>
                    </div>
                    <div className="flex items-center gap-2">
                        <div className="bg-amber-100 p-1.5 rounded-lg">
                            <ClipboardList className="h-5 w-5 text-[#F5C742]" />
                        </div>
                        <h1 className="text-lg font-bold text-slate-800 tracking-tight">Stock Taking</h1>
                    </div>
                    <p className="text-sm text-slate-500">Manage physical stock counts, track variances, and maintain inventory accuracy</p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    <button
                        onClick={() => setIsCreateModalOpen(true)}
                        className="inline-flex items-center justify-center gap-2 rounded-md text-xs font-semibold h-8 px-3 py-1 bg-[#F5C742] hover:bg-[#E5B732] text-slate-900 shadow-sm transition-colors"
                    >
                        <Plus className="h-3.5 w-3.5" /> New Stock Take
                    </button>
                    <ExportDropdown
                        onExportExcel={() => exportToExcel(
                            withListSerialNumbers(filteredSessions, {
                                documentNumberSelector: (session) => session.id,
                            }),
                            STOCK_TAKING_COLUMNS,
                            'StockTaking'
                        )}
                        onExportPdf={() => exportToPDF(
                            withListSerialNumbers(filteredSessions, {
                                documentNumberSelector: (session) => session.id,
                            }),
                            STOCK_TAKING_COLUMNS,
                            'Stock Taking Sessions',
                            'StockTaking'
                        )}
                    />
                </div>
            </div>

            {/* Table Card */}
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="border-b border-slate-200">
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between px-4 py-2 gap-4">
                        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                            {tabs.map(tab => (
                                <button
                                    key={tab}
                                    onClick={() => setActiveTab(tab)}
                                    className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-all
                                        ${activeTab === tab
                                            ? 'text-[#B45309] bg-amber-50 shadow-[inset_0_-2px_0_0_#F5C742]'
                                            : 'text-slate-500 hover:text-slate-700 hover:bg-slate-50'}`}
                                >
                                    {tab}
                                </button>
                            ))}
                        </div>
                        <div className="relative w-full lg:w-64">
                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                            <input
                                type="text"
                                placeholder="Search sessions..."
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                                className="w-full pl-9 pr-4 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs outline-none focus:ring-2 focus:ring-[#F5C742]/50 focus:border-[#F5C742] transition-all"
                            />
                        </div>
                    </div>
                </div>

                <div className="overflow-x-auto">
                    <table className="bb-nowrap-table w-full text-sm">
                        <thead className="bg-[#F8FAFC] border-b border-slate-200">
                            <tr>
                                <th className="text-center px-4 py-2 font-semibold text-slate-500 w-16 select-none uppercase">S.No.</th>
                                <th className="text-left px-4 py-2 font-semibold text-slate-600">Session</th>
                                <th className="text-left px-4 py-2 font-semibold text-slate-600">Warehouse</th>
                                <th className="text-left px-4 py-2 font-semibold text-slate-600">Created By</th>
                                <th className="text-left px-4 py-2 font-semibold text-slate-600">Started On</th>
                                <th className="text-left px-4 py-2 font-semibold text-slate-600">Progress</th>
                                <th className="text-left px-4 py-2 font-semibold text-slate-600">Status</th>
                                <th className="text-right px-4 py-2 font-semibold text-slate-600">Variance</th>
                                <th className="text-right px-4 py-2 font-semibold text-slate-600">Actions</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                            {sessionsLoading && allSessions.length === 0 && Array.from({ length: 5 }, (_, i) => (
                                <tr key={`skeleton-${i}`} aria-hidden="true" className="animate-pulse">
                                    <td className="px-4 py-3"><div className="h-3 w-5 mx-auto rounded bg-slate-200" /></td>
                                    <td className="px-4 py-3">
                                        <div className="h-3.5 w-24 rounded bg-slate-200" />
                                        <div className="mt-2 h-2.5 w-32 rounded bg-slate-100" />
                                    </td>
                                    <td className="px-4 py-3"><div className="h-3 w-20 rounded bg-slate-200" /></td>
                                    <td className="px-4 py-3">
                                        <div className="flex items-center gap-2">
                                            <div className="h-6 w-6 rounded-full bg-amber-100" />
                                            <div className="h-3 w-28 rounded bg-slate-200" />
                                        </div>
                                    </td>
                                    <td className="px-4 py-3"><div className="h-3 w-20 rounded bg-slate-200" /></td>
                                    <td className="px-4 py-3"><div className="h-2 w-36 rounded-full bg-slate-200" /></td>
                                    <td className="px-4 py-3"><div className="h-4 w-24 rounded-full bg-slate-200" /></td>
                                    <td className="px-4 py-3"><div className="h-3 w-14 ml-auto rounded bg-slate-200" /></td>
                                    <td className="px-4 py-3"><div className="h-5 w-16 ml-auto rounded-md bg-slate-200" /></td>
                                </tr>
                            ))}
                            {!sessionsLoading && filteredSessions.length === 0 && (
                                <tr>
                                    <td colSpan={9} className="px-4 py-12 text-center animate-in fade-in duration-500">
                                        <ClipboardList className="h-8 w-8 mx-auto text-slate-300" />
                                        <p className="mt-2 text-sm font-medium text-slate-500">
                                            {allSessions.length === 0 ? 'No stock takes yet' : 'No stock takes match this filter'}
                                        </p>
                                    </td>
                                </tr>
                            )}
                            {pagedSessions.map((session, index) => (
                                <tr
                                    key={session.id}
                                    className="hover:bg-slate-50/80 transition-colors group animate-in fade-in slide-in-from-bottom-1 duration-300"
                                    style={{ animationDelay: `${Math.min(index, 10) * 40}ms`, animationFillMode: 'backwards' }}
                                >
                                    <td className="px-4 py-2 text-center text-slate-400 font-mono font-medium">
                                        {getListSerialNumber(index, {
                                            documentNumber: session.id,
                                            page: listPage,
                                            size: LIST_PAGE_SIZE,
                                            totalElements: filteredSessions.length,
                                        })}
                                    </td>
                                    <td className="px-4 py-2 whitespace-nowrap">
                                        <div className="space-y-1">
                                            <p className="font-bold text-slate-800 text-[13px]">{session.id}</p>
                                            <div className="flex flex-col gap-1">
                                                <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">{session.type}</span>
                                                <span className="w-fit px-1.5 py-0.5 bg-blue-50 text-blue-600 border border-blue-100 rounded text-[8px] font-black uppercase tracking-tighter">
                                                    Reconciliation
                                                </span>
                                            </div>
                                        </div>
                                    </td>
                                    <td className="px-4 py-2 whitespace-nowrap">
                                        <span className="font-medium text-slate-700 text-xs">{session.warehouse}</span>
                                    </td>
                                    <td className="px-4 py-2 whitespace-nowrap">
                                        <div className="flex items-center gap-2">
                                            <div className="w-6 h-6 rounded-full bg-amber-100 flex items-center justify-center text-amber-700 text-[10px] font-bold border border-amber-200">
                                                {session.avatar || session.createdBy?.charAt(0)}
                                            </div>
                                            <span className="text-slate-600 text-xs">{session.createdBy}</span>
                                        </div>
                                    </td>
                                    <td className="px-4 py-2 whitespace-nowrap">
                                        <div className="flex flex-col gap-1">
                                            <div className="flex items-center gap-1.5">
                                                <Calendar className="h-3 w-3 text-slate-400 shrink-0" />
                                                <div>
                                                    <p className="text-xs text-slate-700 font-medium">{session.startedOn || '-'}</p>
                                                    {session.startedTime && (
                                                        <p className="text-[10px] text-slate-400">{session.startedTime}</p>
                                                    )}
                                                </div>
                                            </div>
                                            {session.completedOn && (
                                                <div className="flex items-center gap-1.5">
                                                    <CheckCircle2 className="h-3 w-3 text-emerald-400 shrink-0" />
                                                    <div>
                                                        <p className="text-[10px] text-emerald-600 font-medium">{session.completedOn}</p>
                                                        {session.completedTime && (
                                                            <p className="text-[10px] text-slate-400">{session.completedTime}</p>
                                                        )}
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                    </td>
                                    <td className="px-4 py-2">
                                        {session.type === 'OPENING_INVENTORY' ? (
                                            <div className="space-y-1 min-w-[90px]">
                                                <div className="flex items-center justify-between gap-2">
                                                    <span className="text-[10px] font-bold text-slate-600">
                                                        {session.progress} Units Counted
                                                    </span>
                                                    <span className="text-[10px] font-bold text-emerald-600">
                                                        100%
                                                    </span>
                                                </div>
                                                <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                                                    <div className="h-full bg-emerald-400 rounded-full" style={{ width: '100%' }}></div>
                                                </div>
                                            </div>
                                        ) : session.total > 0 ? (
                                            <div className="space-y-1 min-w-[90px]">
                                                <div className="flex items-center justify-between gap-2">
                                                    <span className="text-[10px] font-bold text-slate-600">
                                                        {session.progress} / {session.total}
                                                    </span>
                                                    <span className="text-[10px] font-bold text-amber-600">
                                                        {session.total > 0 ? Math.round((session.progress / session.total) * 100) : (session.progress > 0 ? 100 : 0)}%
                                                    </span>
                                                </div>
                                                <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                                                    <div className="h-full bg-yellow-400 rounded-full transition-all" style={{ width: `${session.total > 0 ? Math.min((session.progress / session.total) * 100, 100) : (session.progress > 0 ? 100 : 0)}%` }}></div>
                                                </div>
                                            </div>
                                        ) : (
                                            <span className="text-[10px] text-slate-400">—</span>
                                        )}
                                    </td>
                                    <td className="px-4 py-2">
                                        <span className={`px-2 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wide border ${getStatusStyle(session.status)}`}>
                                            {session.status}
                                        </span>
                                    </td>
                                    <td className="px-4 py-2 text-right whitespace-nowrap font-bold text-[12px]">
                                        {session.progress > 0 ? (
                                            <div className="flex flex-col items-end">
                                                <span className={session.totalVarianceValue >= 0 ? 'text-emerald-600' : 'text-red-600'}>
                                                    {session.totalVarianceValue > 0 ? '+' : ''}<CurrencyAmount value={Math.abs(session.totalVarianceValue)} />
                                                </span>
                                                <span className="text-[10px] text-slate-400 font-bold uppercase tracking-tighter">
                                                    {session.totalVarianceQty > 0 ? '+' : (session.totalVarianceQty < 0 ? '-' : '')}{Math.abs(session.totalVarianceQty)} units
                                                </span>
                                                {session.status === 'In Progress' && (
                                                    <span className="text-[9px] text-amber-500 font-bold uppercase tracking-wide">live</span>
                                                )}
                                            </div>
                                        ) : (
                                            <span className="text-slate-400 font-medium">-</span>
                                        )}
                                    </td>
                                    <td className="px-4 py-2 text-right">
                                        <div className="flex items-center justify-end gap-1.5">
                                            <button
                                                onClick={() => handleActionClick(session)}
                                                className={`px-3 py-1 rounded-md text-[10px] font-bold uppercase tracking-wider transition-all
                                                ${session.action === 'Continue' ? 'bg-[#F5C742] hover:bg-amber-400 text-slate-900 shadow-sm' :
                                                        session.action === 'Review' ? 'bg-blue-500 hover:bg-blue-600 text-white shadow-sm' :
                                                            'bg-slate-100 hover:bg-slate-200 text-slate-600'}`}
                                            >
                                                {session.action}
                                            </button>
                                            <button
                                                onClick={() => handleViewOnlyClick(session)}
                                                className="p-1 text-slate-400 hover:text-slate-600 rounded hover:bg-slate-100"
                                            >
                                                <Eye className="h-3.5 w-3.5" />
                                            </button>
                                            <button
                                                onClick={() => handleDeleteSession(session)}
                                                disabled={session.status === 'Completed'}
                                                className={`p-1 rounded transition-colors ${session.status === 'Completed'
                                                    ? 'text-slate-300 cursor-not-allowed'
                                                    : 'text-slate-400 hover:text-red-500 hover:bg-red-50'
                                                    }`}
                                                title={session.status === 'Completed' ? "Cannot delete completed sessions" : "Delete session"}
                                            >
                                                <Trash2 className="h-3.5 w-3.5" />
                                            </button>
                                        </div>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                    <PaginationFooter
                        page={listPage}
                        size={LIST_PAGE_SIZE}
                        totalElements={filteredSessions.length}
                        totalPages={Math.ceil(filteredSessions.length / LIST_PAGE_SIZE)}
                        onPageChange={setListPage}
                    />
                </div>
            </div>
        </div>
    );
};

// Rows per page in the session item table and the approval review's variance list.
const ITEM_PAGE_SIZE = 50;

const SessionView = ({
    selectedSession,
    refreshSelectedSession,
    handleSaveDraft,
    setIsReviewModalOpen,
    setViewMode,
    barcodeInput,
    setBarcodeInput,
    handleBarcodeKeyDown,
    setIsProductSelectorOpen,
    setIsCsvModalOpen,
    handleCountChange,
    handleDeleteItem,
    handleSelectProduct,
    handleUndoLast,
    canUndo,
    lastSaved,
    barcodeInputRef,
    scanFlash,
    handleSubmitApproval,
    lastScannedItem,
    lastScannedAt,
    warehouseBins,
    handleBinChange,
    stockTakeCoverage,
    selectedScanBinId,
    setSelectedScanBinId,
    setCoverageProduct,
    handleResolveUnknownScan,
    // Count modal state lifted to parent
    isCountModalOpen, setIsCountModalOpen,
    selectedItemForCount, setSelectedItemForCount,
    countToAdd, setCountToAdd,
    countMode, setCountMode,
    ChevronRight, Undo2, Save, ClipboardList, Barcode, Keyboard, Search, Filter, FileDown,
    ImageIcon, Trash2, PackageSearch, Package, RefreshCw, CheckSquare, MousePointer2,
    setIsBulkBinModalOpen,
    binCapacityViolations = [],
    isItemDeleting = false,
    showNotif,
}) => {
    const [itemSearchQuery, setItemSearchQuery] = useState('');
    // BB-016: Filter items by search query
    const sessionItems = selectedSession?.items;
    const items = React.useMemo(() => {
        const all = sessionItems || [];
        const q = itemSearchQuery.toLowerCase();
        if (!q) return all;
        return all.filter(item =>
            item.productName?.toLowerCase().includes(q) ||
            item.sku?.toLowerCase().includes(q) ||
            item.barcode?.toLowerCase().includes(q)
        );
    }, [sessionItems, itemSearchQuery]);

    // Client-side pagination for the item table. A session can hold thousands of lines (an
    // opening stock of 2,300 products froze the page when every row, with its bin selector and
    // count input, was rendered at once). Export and the summary still work on the full list.
    const [itemPage, setItemPage] = useState(0);
    useEffect(() => { setItemPage(0); }, [itemSearchQuery, selectedSession?.id]);
    const itemTotalPages = Math.max(1, Math.ceil(items.length / ITEM_PAGE_SIZE));
    const currentItemPage = Math.min(itemPage, itemTotalPages - 1);
    const pagedItems = items.slice(currentItemPage * ITEM_PAGE_SIZE, (currentItemPage + 1) * ITEM_PAGE_SIZE);

    // A scan updates an item that may sit on another page: show the page that holds it.
    useEffect(() => {
        if (!lastScannedItem) return;
        const index = items.findIndex(it => lastScannedItem.id != null
            ? String(it.id) === String(lastScannedItem.id)
            : String(it.productId) === String(lastScannedItem.productId));
        if (index >= 0) setItemPage(Math.floor(index / ITEM_PAGE_SIZE));
        // eslint-disable-next-line react-hooks/exhaustive-deps -- follow scans, not every list change
    }, [lastScannedItem, lastScannedAt]);

    const capacityViolationIds = React.useMemo(
        () => new Set(binCapacityViolations.map(v => v.itemId)),
        [binCapacityViolations]
    );

    const [entryMode, setEntryMode] = useState('scan'); // 'scan' or 'manual'
    const isInventoryCounting = isInventoryCountingSession(selectedSession);
    const coverageProducts = stockTakeCoverage?.products || [];

    const openCountModal = (item) => {
        if (selectedSession?.status !== 'In Progress') return;
        if (!item.binId && !item._fromSearch) {
            showNotif('warning', 'Bin Required', 'Please assign a bin to this item before counting.');
            return;
        }
        if (isInventoryCounting && (item.batchEnabled || item.expiryEnabled)) {
            const coverage = coverageProducts.find(p => String(p.productId) === String(item.productId));
            setCoverageProduct?.(coverage ? { ...coverage, item } : { item, productName: item.productName, productId: item.productId });
            return;
        }
        // Allow row-click in either scan or manual mode — useful for batched items
        // where the user needs to manage batches without flipping the entry-mode toggle.
        setSelectedItemForCount(item);
        // Manual click = set the total directly; prefill with existing count for easy adjustment
        setCountMode('set');
        setCountToAdd(item.countedQty != null ? item.countedQty : 0);
        setIsCountModalOpen(true);
    };

    const submitCountAdd = async () => {
        if (!selectedItemForCount) { setIsCountModalOpen(false); return; }

        if (selectedItemForCount._fromSearch) {
            // Product from search modal — add it to the session first, then update count
            await handleSelectProduct(selectedItemForCount, countToAdd);
        } else {
            let newQty;
            if (countMode === 'add') {
                const currentQty = selectedItemForCount.countedQty != null ? selectedItemForCount.countedQty : 0;
                newQty = parseInt(currentQty, 10) + parseInt(countToAdd, 10);
            } else {
                // 'set' mode — replace with the entered value directly
                newQty = parseInt(countToAdd, 10);
            }
            if (!isNaN(newQty)) {
                handleCountChange(selectedItemForCount.id, newQty);
            }
        }
        setIsCountModalOpen(false);
    };

    const handleExportProgress = async () => {
        if (!items || items.length === 0) return;

        const workbook = new ExcelJS.Workbook();
        const worksheet = workbook.addWorksheet('Stock Taking Progress');

        // Set up columns
        worksheet.columns = [
            { header: 'Photo', key: 'photo', width: 15 },
            { header: 'Product Name', key: 'name', width: 35 },
            { header: 'SKU', key: 'sku', width: 15 },
            { header: 'System Qty', key: 'systemQty', width: 12 },
            { header: 'Counted Qty', key: 'countedQty', width: 12 },
            { header: 'Variance', key: 'variance', width: 12 },
            { header: 'Value Impact', key: 'impact', width: 15 },
            { header: 'Status', key: 'status', width: 15 }
        ];

        // Style header row
        worksheet.getRow(1).font = { bold: true };
        worksheet.getRow(1).alignment = { vertical: 'middle', horizontal: 'center' };

        for (let i = 0; i < items.length; i++) {
            const item = items[i];
            const rowIndex = i + 2; // +1 for header, +1 because excel is 1-indexed

            // Add row data (excluding photo for now)
            worksheet.addRow({
                name: item.productName || item.name || '-',
                sku: item.sku || '-',
                systemQty: item.systemQty || 0,
                countedQty: item.countedQty === null ? '-' : item.countedQty,
                variance: item.variance === null ? '-' : item.variance,
                impact: item.impact || '-',
                status: item.status || '-'
            });

            worksheet.getRow(rowIndex).height = 60; // Make row tall enough for image
            worksheet.getRow(rowIndex).alignment = { vertical: 'middle', horizontal: 'center' };

            // Embed Image if available
            if (item.image) {
                try {
                    const imageUrl = getImageUrl(item.image);
                    const response = await fetch(imageUrl);
                    const buffer = await response.arrayBuffer();

                    const extension = imageUrl.split('.').pop().toLowerCase();
                    const imageType = extension === 'png' ? 'png' : 'jpeg';

                    const imageId = workbook.addImage({
                        buffer: buffer,
                        extension: imageType,
                    });

                    // Add image to cell A{rowIndex}
                    worksheet.addImage(imageId, {
                        tl: { col: 0, row: rowIndex - 1 },
                        ext: { width: 50, height: 50 },
                        editAs: 'oneCell'
                    });
                } catch (error) {
                    console.error(`Failed to load image for item ${item.sku}:`, error);
                }
            }
        }

        // Generate and download file
        const buffer = await workbook.xlsx.writeBuffer();
        const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.setAttribute('href', url);
        link.setAttribute('download', `StockTake_${selectedSession?.id || 'export'}.xlsx`);
        link.style.visibility = 'hidden';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    };

    return (
        <div className="space-y-4 animate-in fade-in slide-in-from-right-4 duration-500">
            {/* Navbar / Breadcrumbs */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between pt-2 gap-2">
                <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-400 font-medium">
                    <span className="hidden sm:inline">Inventory & Registries</span>
                    <ChevronRight className="h-3 w-3 hidden sm:inline" />
                    <span className="hidden sm:inline">Stock Taking</span>
                    <ChevronRight className="h-3 w-3 hidden sm:inline" />
                    <span className="text-slate-900 font-semibold">{selectedSession?.id}</span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                    {selectedSession?.status === 'In Progress' && (
                        <>
                            <button
                                onClick={handleUndoLast}
                                disabled={!canUndo}
                                className={`flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold border rounded transition-all shadow-sm ${canUndo
                                    ? 'text-slate-700 bg-white border-slate-200 hover:bg-slate-50 cursor-pointer'
                                    : 'text-slate-300 bg-slate-50 border-slate-100 cursor-not-allowed'
                                    }`}
                                title={canUndo ? 'Undo last action' : 'Nothing to undo'}
                            >
                                <Undo2 className="h-3.5 w-3.5" /> Undo Last
                            </button>
                            <button
                                onClick={handleSaveDraft}
                                className="flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold text-slate-700 bg-white border border-slate-200 rounded hover:bg-slate-50 transition-all shadow-sm"
                            >
                                <Save className="h-3.5 w-3.5 text-slate-500" /> Save Draft
                            </button>
                        </>
                    )}
                    <button
                        onClick={() => {
                            if (selectedSession?.status === 'Pending Approval') {
                                setIsReviewModalOpen(true);
                            } else {
                                setViewMode('list');
                            }
                        }}
                        className="flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold text-slate-700 bg-white border border-slate-200 rounded hover:bg-slate-50 transition-all shadow-sm"
                    >
                        Back to Sessions
                    </button>
                </div>
            </div>

            {/* Session Header Info */}
            <div className="flex items-start gap-2.5 px-1 min-w-0">
                <div className="bg-amber-100 p-1.5 rounded-lg border border-amber-200 shrink-0">
                    <ClipboardList className="h-5 w-5 text-amber-600" />
                </div>
                <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                        <h1 className="text-base sm:text-lg font-bold text-slate-800 tracking-tight">{selectedSession?.id} - {selectedSession?.warehouse}</h1>
                        <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-blue-100 text-blue-700 border border-blue-200 uppercase tracking-widest">
                            {selectedSession?.status}
                        </span>
                    </div>
                    <p className="text-[10px] text-slate-500 uppercase tracking-widest font-bold leading-tight mt-0.5">
                        Started {selectedSession?.startedOn}, {selectedSession?.startedTime} • {selectedSession?.type}
                    </p>
                </div>
            </div>

            {/* Main Content Grid */}
            <div className="grid grid-cols-1 lg:grid-cols-4 gap-6 items-start">

                {/* Left Column - Table and Controls */}
                <div className="lg:col-span-3 space-y-4">

                    {/* Control Bar */}
                    <div className="bg-white p-2 rounded-xl border border-slate-200 shadow-sm flex flex-wrap items-center gap-2">
                        <div className="flex bg-slate-100 p-0.5 rounded-lg shrink-0">
                            <button
                                onClick={() => setEntryMode('scan')}
                                className={`flex items-center gap-2 px-3 py-1.5 text-[11px] font-bold rounded-md transition-all
                                        ${entryMode === 'scan' ? 'bg-[#F5C742] text-slate-900 shadow-sm' : 'text-slate-500 hover:bg-slate-200'}`}
                            >
                                <Barcode className="h-3.5 w-3.5" /> Barcode Scan
                            </button>
                            <button
                                onClick={() => setEntryMode('manual')}
                                className={`flex items-center gap-2 px-2.5 py-1.5 text-[11px] font-bold rounded-md transition-all
                                        ${entryMode === 'manual' ? 'bg-[#F5C742] text-slate-900 shadow-sm' : 'text-slate-500 hover:bg-slate-200'}`}
                            >
                                <Keyboard className="h-3.5 w-3.5" /> Manual Entry
                            </button>
                        </div>

                        {entryMode === 'scan' && (
                            <>
                                {isInventoryCounting && (
                                    <select
                                        value={selectedScanBinId || ''}
                                        onChange={(e) => setSelectedScanBinId?.(e.target.value ? Number(e.target.value) : '')}
                                        className="h-9 min-w-[160px] px-3 bg-white border border-slate-200 rounded-lg text-[11px] font-bold text-slate-700 outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-400"
                                    >
                                        <option value="">Select scan bin</option>
                                        {warehouseBins.map(bin => (
                                            <option key={bin.id} value={bin.id}>{bin.code || bin.name}</option>
                                        ))}
                                    </select>
                                )}
                                <div className="relative flex-grow min-w-[120px]">
                                    <input
                                        ref={barcodeInputRef}
                                        type="text"
                                        placeholder="Scan barcode or type manually.."
                                        value={barcodeInput}
                                        onChange={(e) => setBarcodeInput(e.target.value)}
                                        onKeyDown={handleBarcodeKeyDown}
                                        autoFocus
                                        className="w-full pl-10 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-400 transition-all font-medium"
                                    />
                                    <Barcode className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-300" />
                                </div>

                                <div className="flex items-center gap-1.5">
                                    <button
                                        onClick={() => setIsProductSelectorOpen(true)}
                                        className="flex items-center gap-1.5 px-3 py-2 text-[11px] font-bold text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors"
                                    >
                                        <Search className="h-3.5 w-3.5 text-slate-400" /> Search by Item Name
                                    </button>
                                </div>
                            </>
                        )}

                        <div className="flex flex-wrap items-center gap-1.5 ml-auto">
                            {/* BB-016: Item search within session */}
                            <div className="relative">
                                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3 w-3 text-slate-400" />
                                <input
                                    type="text"
                                    placeholder="Search items..."
                                    value={itemSearchQuery}
                                    onChange={e => setItemSearchQuery(e.target.value)}
                                    className="pl-7 pr-3 py-1.5 bg-white border border-slate-200 rounded-lg text-[11px] outline-none focus:ring-1 focus:ring-amber-400 w-36 transition-all"
                                />
                            </div>
                            {items.filter(i => !i.binId).length > 0 && (
                                <button
                                    onClick={() => setIsBulkBinModalOpen(true)}
                                    disabled={selectedSession?.status !== 'In Progress'}
                                    className="flex items-center gap-2 px-3 py-1.5 text-[11px] font-bold bg-amber-500 hover:bg-amber-600 text-white rounded-lg transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                    <PackageSearch className="h-4 w-4" /> Bulk Assign Bins
                                </button>
                            )}
                            <button
                                onClick={() => setIsCsvModalOpen(true)}
                                disabled={selectedSession?.status !== 'In Progress'}
                                className="flex items-center gap-2 px-3 py-1.5 text-[11px] font-bold text-slate-500 hover:bg-slate-100 rounded-lg transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                                <FileDown className="h-4 w-4" /> Import CSV
                            </button>
                        </div>
                    </div>

                    {/* Product Table */}
                    <div className="bg-white rounded-xl border border-slate-200 shadow-sm min-h-[400px] flex flex-col overflow-x-auto">
                        <table className="bb-nowrap-table w-full text-sm">
                            <thead className="bg-[#F8FAFC] border-b border-slate-200 text-[9px] uppercase tracking-wider text-slate-400 font-bold">
                                <tr>
                                    <th className="text-left px-4 py-2.5 w-10">#</th>
                                    <th className="text-left px-4 py-2.5">Product</th>
                                    <th className="text-center px-4 py-2.5">SKU/Barcode</th>
                                    <th className="text-center px-4 py-2.5 font-bold">Bin</th>
                                    <th className="text-center px-4 py-2.5 font-bold">System Qty</th>
                                    <th className="text-center px-4 py-2.5 font-bold">Counted Qty</th>
                                    <th className="text-center px-4 py-2.5 font-bold">Variance</th>
                                    <th className="text-center px-4 py-2.5 font-bold">Value Impact</th>
                                    <th className="text-center px-4 py-2.5">Status</th>
                                    <th className="text-right px-4 py-2.5">Actions</th>
                                </tr>
                            </thead>
                            {items.length > 0 ? (
                                <tbody className="divide-y divide-slate-100">
                                    {pagedItems.map((item, idx) => (
                                        <tr key={item.id} className={`hover:bg-slate-50/50 transition-colors cursor-pointer ${!item.binId ? 'bg-red-50/30' : ''}`} onClick={() => openCountModal(item)}>
                                            <td className="px-4 py-2.5 text-[10px] text-slate-400 font-medium">{currentItemPage * ITEM_PAGE_SIZE + idx + 1}</td>
                                            <td className="px-4 py-2.5">
                                                <div className="flex items-center gap-3">
                                                    <div className="w-9 h-9 rounded-lg bg-slate-50 border border-slate-100 flex items-center justify-center overflow-hidden shrink-0">
                                                        {resolveProductImage(item) ? (
                                                            <img src={getImageUrl(resolveProductImage(item))} alt={item.productName} className="w-full h-full object-cover" />
                                                        ) : (
                                                            <ImageIcon className="h-4 w-4 text-slate-300" />
                                                        )}
                                                    </div>
                                                    <div className="flex flex-col">
                                                        <span className="text-[11px] font-bold text-slate-800 leading-tight">{item.productName}</span>
                                                        <span className="text-[9px] text-slate-400 font-bold uppercase tracking-wide mt-0.5">{item.description || `${item.brand} • ${item.category}`}</span>
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="px-4 py-2.5 text-center text-[10px] font-mono font-bold text-slate-600">{item.sku}</td>
                                            <td className="px-4 py-2.5 text-center" onClick={(e) => e.stopPropagation()}>
                                                {warehouseBins.length > 0 ? (
                                                    <BinSelector
                                                        itemId={item.id}
                                                        binId={item.binId}
                                                        binCode={item.binCode}
                                                        bins={warehouseBins}
                                                        onBinChange={handleBinChange}
                                                        disabled={selectedSession?.status !== 'In Progress' || isInventoryCounting}
                                                        size="sm"
                                                    />
                                                ) : (
                                                    <span className="text-[10px] text-slate-400 font-bold">{item.binCode || '—'}</span>
                                                )}
                                            </td>
                                            <td className="px-4 py-2.5 text-center font-bold text-slate-700">{item.systemQty}</td>
                                            <td className="px-4 py-2.5 text-center" onClick={(e) => e.stopPropagation()}>
                                                <div className="flex items-center justify-center gap-1">
                                                    <input
                                                        type="number"
                                                        value={item.countedQty === null ? '' : item.countedQty}
                                                        onChange={(e) => handleCountChange(item.id, e.target.value)}
                                                        disabled={selectedSession?.status !== 'In Progress' || entryMode !== 'manual' || item.batchEnabled || item.expiryEnabled || !item.binId}
                                                        title={!item.binId ? 'Assign a bin before counting' : (item.batchEnabled || item.expiryEnabled) ? 'Open the item to manage batches' : undefined}
                                                        placeholder="0"
                                                        className={`w-16 px-1.5 py-0.5 rounded text-[10px] font-bold text-slate-900 text-center focus:ring-1 outline-none transition-all disabled:opacity-50 disabled:bg-slate-100 ${
                                                            capacityViolationIds.has(item.id)
                                                                ? 'bg-red-50 border border-red-400 focus:ring-red-400'
                                                                : 'bg-slate-50 border border-slate-200 focus:ring-amber-500'
                                                        }`}
                                                    />
                                                    {capacityViolationIds.has(item.id) && (
                                                        <AlertTriangle className="h-3.5 w-3.5 text-red-500 shrink-0" title="Bin capacity exceeded" />
                                                    )}
                                                </div>
                                            </td>
                                            <td className="px-4 py-2.5 text-center font-bold">
                                                {item.variance !== undefined && item.variance !== null ? (
                                                    item.variance > 0 ? (
                                                        <div className="flex items-center justify-center gap-1.5 text-orange-500">
                                                            <PlusCircle className="h-3.5 w-3.5" />
                                                            <span>+{item.variance}</span>
                                                        </div>
                                                    ) : item.variance < 0 ? (
                                                        <div className="flex items-center justify-center gap-1.5 text-red-500">
                                                            <MinusCircle className="h-3.5 w-3.5" />
                                                            <span>{Math.abs(item.variance)}</span>
                                                        </div>
                                                    ) : item.countedQty !== null ? (
                                                        <div className="flex items-center justify-center gap-1.5 text-green-500">
                                                            <CheckCircle2 className="h-3.5 w-3.5" />
                                                            <span>0</span>
                                                        </div>
                                                    ) : (
                                                        <span className="text-slate-400">-</span>
                                                    )
                                                ) : <span className="text-slate-400">-</span>}
                                            </td>
                                            <td className={`px-4 py-2.5 text-center font-bold ${item.varianceValue > 0 ? 'text-blue-600' : item.varianceValue < 0 ? 'text-red-500' : 'text-slate-400'}`}>
                                                <ImpactAmount value={item.impact || item.varianceValue} />
                                            </td>
                                            <td className="px-4 py-2.5 text-center">
                                                <span className={`px-2 py-0.5 rounded text-[8px] font-bold uppercase border shadow-sm ${getStatusStyle(item.status)}`}>
                                                    {item.status}
                                                </span>
                                            </td>
                                            <td className="px-4 py-2.5 text-right" onClick={(e) => e.stopPropagation()}>
                                                <button
                                                    onClick={() => handleDeleteItem(item.id)}
                                                    disabled={selectedSession?.status !== 'In Progress' || isInventoryCounting}
                                                    className="p-1 text-slate-400 hover:text-red-500 rounded transition-colors disabled:opacity-50"
                                                    title="Delete Item"
                                                >
                                                    <Trash2 className="h-4 w-4" />
                                                </button>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            ) : null}
                        </table>

                        {items.length === 0 && (
                            <div className="flex-grow flex flex-col items-center justify-center py-20 px-4">
                                <div className="w-16 h-16 bg-slate-50 rounded-2xl border border-slate-100 flex items-center justify-center mb-4">
                                    <PackageSearch className="h-8 w-8 text-slate-300" strokeWidth={1.5} />
                                </div>
                                <p className="text-[11px] font-bold text-slate-400 uppercase tracking-widest">No items found</p>
                            </div>
                        )}
                        <PaginationFooter
                            page={currentItemPage}
                            size={ITEM_PAGE_SIZE}
                            totalElements={items.length}
                            totalPages={itemTotalPages}
                            onPageChange={setItemPage}
                        />
                    </div>
                </div>

                {/* Right Column - Summary Sidebar */}
                <div className="space-y-4">

                    {/* Summary Card */}
                    <div className="bg-[#F5C742] rounded-xl p-5 shadow-lg shadow-amber-200/40 space-y-5">
                        <div className="flex items-center gap-2 text-slate-900 border-b border-black/10 pb-3">
                            <Activity className="h-4 w-4" />
                            <h3 className="font-bold text-sm">Live Summary</h3>
                        </div>

                        <div className="space-y-2.5">
                            {isInventoryCounting && stockTakeCoverage && (
                                <>
                                    <div className="flex justify-between items-center text-slate-900 pt-1">
                                        <span className="text-[11px] font-bold opacity-80">Expected Units</span>
                                        <span className="text-base font-black tracking-tight">{stockTakeCoverage.expectedUnits || 0}</span>
                                    </div>
                                    <div className="flex justify-between items-center text-slate-900 pt-1">
                                        <span className="text-[11px] font-bold opacity-80">Scanned Units</span>
                                        <span className="text-base font-black tracking-tight">{stockTakeCoverage.scannedUnits || 0}</span>
                                    </div>
                                    <div className="flex justify-between items-center text-slate-900 pt-1">
                                        <span className="text-[11px] font-bold opacity-80">Missing Units</span>
                                        <span className="text-base font-black tracking-tight">{stockTakeCoverage.missingUnits || 0}</span>
                                    </div>
                                    <div className="flex justify-between items-center text-slate-900 pt-1">
                                        <span className="text-[11px] font-bold opacity-80">Wrong Location</span>
                                        <span className="text-base font-black tracking-tight">{stockTakeCoverage.wrongBinUnits || 0}</span>
                                    </div>
                                    <div className="flex justify-between items-center text-slate-900 pt-1">
                                        <span className="text-[11px] font-bold opacity-80">Duplicates</span>
                                        <span className="text-base font-black tracking-tight">{stockTakeCoverage.duplicateScans || 0}</span>
                                    </div>
                                    <div className="flex justify-between items-center text-slate-900 pb-2 border-b border-black/10">
                                        <span className="text-[11px] font-bold opacity-80">Unexpected</span>
                                        <span className="text-base font-black tracking-tight">{stockTakeCoverage.unexpectedScans || 0}</span>
                                    </div>
                                </>
                            )}
                            
                            {items.filter(i => !i.binId).length > 0 && (
                                <div className="flex justify-between items-center text-red-600 bg-red-50 p-2 rounded-lg mt-2 mb-2 border border-red-100">
                                    <span className="flex items-center gap-1.5 text-[11px] font-bold">
                                        <AlertTriangle className="h-3.5 w-3.5" /> Missing Bins
                                    </span>
                                    <span className="text-base font-black tracking-tight">{items.filter(i => !i.binId).length}</span>
                                </div>
                            )}

                            <div className="flex justify-between items-center text-slate-900 pt-1">
                                <span className="text-[11px] font-bold opacity-80">Total Items</span>
                                <span className="text-base font-black tracking-tight">{items.length}</span>
                            </div>
                            <div className="flex justify-between items-center text-slate-900 pt-1">
                                <span className="text-[11px] font-bold opacity-80">Counted</span>
                                <span className="text-base font-black tracking-tight">{items.filter(i => i.countedQty !== null).length}</span>
                            </div>
                            <div className="flex justify-between items-center text-slate-900 pb-2 border-b border-black/10">
                                <span className="text-[11px] font-bold opacity-80">Matched</span>
                                <span className="text-base font-black tracking-tight">{items.filter(i => i.countedQty !== null && i.variance === 0).length}</span>
                            </div>

                            <div className="flex justify-between items-center text-slate-900 pt-1">
                                <span className="flex items-center gap-1.5 text-[11px] font-bold opacity-80">
                                    <PlusCircle className="h-3.5 w-3.5" /> Excess
                                </span>
                                <span className="text-base font-black tracking-tight">
                                    {items.filter(i => i.countedQty !== null && i.variance > 0).length}
                                </span>
                            </div>
                            <div className="flex justify-between items-center text-slate-900 pb-2 border-b border-black/10">
                                <span className="flex items-center gap-1.5 text-[11px] font-bold opacity-80">
                                    <MinusCircle className="h-3.5 w-3.5" /> Shortage
                                </span>
                                <span className="text-base font-black tracking-tight">
                                    {items.filter(i => i.countedQty !== null && i.variance < 0).length}
                                </span>
                            </div>

                            <div className="flex justify-between items-center text-slate-900 pt-1">
                                <span className="text-[11px] font-bold opacity-80">Variance (Qty)</span>
                                <span className="text-base font-black tracking-tight">
                                    {items.reduce((sum, i) => sum + Math.abs(i.variance || 0), 0)}
                                </span>
                            </div>
                            <div className="flex justify-between items-center text-slate-900 pb-2 border-b border-black/10">
                                <span className="text-[11px] font-bold opacity-80">Variance (Value)</span>
                                <span className="text-base font-black tracking-tight">
                                    <CurrencyAmount value={items.reduce((sum, item) => sum + Math.abs(item.varianceValue || 0), 0)} />
                                </span>
                            </div>
                        </div>

                        {lastScannedItem && (
                            <div className="pt-2">
                                <p className="text-[10px] font-bold text-slate-900/60 mb-1">Last Scanned:</p>
                                <p className="text-xs font-bold leading-tight text-slate-900">{lastScannedItem.name || lastScannedItem.productName}</p>
                                <p className="text-[10px] text-slate-900/60 font-medium">{formatStockTakeTime(lastScannedAt, { includeSeconds: true })}</p>
                            </div>
                        )}
                    </div>

                    {isInventoryCounting && stockTakeCoverage?.unknownScans?.length > 0 && (
                        <div className="bg-white border border-amber-200 rounded-xl p-4 shadow-sm space-y-3">
                            <div className="flex items-center gap-2 text-amber-700">
                                <AlertTriangle className="h-4 w-4" />
                                <h3 className="font-bold text-sm">Unexpected</h3>
                            </div>
                            <div className="space-y-2 max-h-48 overflow-y-auto">
                                {stockTakeCoverage.unknownScans.map(scan => (
                                    <div key={scan.id || scan.barcode} className="rounded-lg border border-slate-200 bg-slate-50 p-2">
                                        <p className="text-[10px] font-black font-mono text-slate-800 break-all">{scan.barcode}</p>
                                        <p className="text-[10px] text-slate-500 font-semibold mt-0.5">{scan.scannedBinCode || 'No bin'} {scan.productName ? `| ${scan.productName}` : ''}</p>
                                        <div className="flex gap-1.5 mt-2">
                                            {scan.productId && (
                                                <button
                                                    onClick={() => handleResolveUnknownScan?.(scan.id, 'ACCEPT_AS_FOUND', scan.productId)}
                                                    className="px-2 py-1 text-[9px] font-bold rounded bg-emerald-600 text-white hover:bg-emerald-700"
                                                >
                                                    Accept
                                                </button>
                                            )}
                                            <button
                                                onClick={() => handleResolveUnknownScan?.(scan.id, 'IGNORE')}
                                                className="px-2 py-1 text-[9px] font-bold rounded bg-white border border-slate-200 text-slate-600 hover:bg-slate-100"
                                            >
                                                Ignore
                                            </button>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    {isInventoryCounting && stockTakeCoverage?.missedProducts?.length > 0 && (
                        <div className="bg-white border border-red-200 rounded-xl p-4 shadow-sm space-y-3">
                            <div className="flex items-center gap-2 text-red-600">
                                <PackageSearch className="h-4 w-4" />
                                <h3 className="font-bold text-sm">Missed Products</h3>
                            </div>
                            <div className="space-y-2 max-h-48 overflow-y-auto">
                                {stockTakeCoverage.missedProducts.map(product => (
                                    <button
                                        key={product.productId}
                                        onClick={() => setCoverageProduct?.(product)}
                                        className="w-full text-left rounded-lg border border-slate-200 bg-slate-50 p-2 hover:bg-slate-100 transition-colors"
                                    >
                                        <p className="text-[11px] font-bold text-slate-800 leading-tight">{product.productName}</p>
                                        <p className="text-[10px] font-semibold text-red-500">{product.missingQty || 0} missing units</p>
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* Sidebar Primary Actions */}
                    {selectedSession?.status === 'In Progress' && (
                        <div className="space-y-2">
                            <button
                                onClick={handleSubmitApproval}
                                className="w-full h-10 bg-[#10B981] hover:bg-emerald-600 text-white font-bold rounded-lg shadow-sm shadow-emerald-200/50 transition-all flex items-center justify-center gap-2 text-[11px] uppercase tracking-wider"
                            >
                                <CheckSquare className="h-4 w-4" /> Submit for Approval
                            </button>
                            <button
                                onClick={handleSaveDraft}
                                disabled={isItemDeleting}
                                className="w-full h-10 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 font-bold rounded-lg shadow-sm transition-all flex items-center justify-center gap-2 text-[11px] uppercase tracking-wider disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                                <Save className="h-4 w-4 text-slate-400" /> {isItemDeleting ? 'Removing...' : 'Save & Continue Later'}
                            </button>
                        </div>
                    )}

                    {/* Quick Actions Footer Box */}
                    <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm space-y-3">
                        <p className="flex items-center gap-2 px-1 text-[9px] font-bold text-slate-400 uppercase tracking-[0.2em]">
                            <MousePointer2 className="h-3 w-3" /> Quick Actions
                        </p>
                        <div className="space-y-2">
                            <button
                                onClick={handleExportProgress}
                                className="w-full flex items-center gap-2 px-3 py-2 text-[11px] font-bold text-slate-600 bg-slate-50 border border-slate-100 rounded-lg hover:bg-slate-100 transition-colors"
                            >
                                <Download className="h-3.5 w-3.5" /> Export Progress
                            </button>
                            <button className="w-full flex items-center gap-2 px-3 py-2 text-[11px] font-bold text-slate-600 bg-slate-50 border border-slate-100 rounded-lg hover:bg-slate-100 transition-colors">
                                <User className="h-3.5 w-3.5" /> Team Activity
                            </button>
                        </div>
                    </div>
                </div>
            </div>

            {/* Add Count Modal */}
            {isCountModalOpen && selectedItemForCount && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm animate-in fade-in duration-200" onClick={(e) => e.stopPropagation()}>
                    <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg overflow-hidden animate-in zoom-in-95 duration-200">
                        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
                            <div>
                                <h2 className="text-base font-bold text-slate-800">Item Details - Add Count</h2>
                                <p className="text-[10px] sm:text-xs text-slate-500">Review item details and enter the counted quantity</p>
                            </div>
                            <button
                                onClick={() => setIsCountModalOpen(false)}
                                className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-full transition-colors"
                            >
                                <X className="h-4 w-4" />
                            </button>
                        </div>

                        <div className="p-5 space-y-5 max-h-[70vh] overflow-y-auto">
                            {/* Product Info */}
                            <div className="flex gap-4">
                                <div className="w-24 h-24 rounded-xl bg-slate-50 border border-slate-100 flex items-center justify-center overflow-hidden shrink-0">
                                    {resolveProductImage(selectedItemForCount) ? (
                                        <img src={getImageUrl(resolveProductImage(selectedItemForCount))} alt={selectedItemForCount.productName} className="w-full h-full object-cover" />
                                    ) : (
                                        <ImageIcon className="h-8 w-8 text-slate-300" />
                                    )}
                                </div>
                                <div className="flex flex-col justify-center flex-1">
                                    <h3 className="text-sm font-bold text-slate-900 mb-1">{selectedItemForCount.productName}</h3>
                                    <p className="text-[11px] font-medium text-slate-500 mb-3">{selectedItemForCount.description || `${selectedItemForCount.brand || 'Generic'} | ${selectedItemForCount.category || 'Uncategorized'}`}</p>

                                    <div className="grid grid-cols-2 gap-4">
                                        <div>
                                            <p className="text-[10px] uppercase font-bold tracking-wider text-slate-400 mb-0.5">SKU</p>
                                            <p className="text-xs font-bold font-mono text-slate-800">{selectedItemForCount.sku}</p>
                                        </div>
                                        <div>
                                            <p className="text-[10px] uppercase font-bold tracking-wider text-slate-400 mb-0.5">Barcode</p>
                                            <p className="text-xs font-bold font-mono text-slate-800">{selectedItemForCount.barcode || 'N/A'}</p>
                                        </div>
                                    </div>
                                </div>
                            </div>

                            {/* Packing Details placeholder */}
                            <div className="bg-blue-50/50 border border-blue-100 rounded-xl p-3">
                                <p className="text-[10px] font-bold text-blue-600 mb-0.5">Packing Details</p>
                                <p className="text-xs font-medium text-blue-900">Standard Pack (1 Unit)</p>
                            </div>

                            {/* Bin Assignment */}
                            {warehouseBins.length > 0 && !selectedItemForCount._fromSearch && (
                                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
                                    <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wide mb-2">Bin Location</p>
                                    <BinSelector
                                        itemId={selectedItemForCount.id}
                                        binId={selectedItemForCount.binId}
                                        binCode={selectedItemForCount.binCode}
                                        bins={warehouseBins}
                                        onBinChange={(itemId, binId) => {
                                            const bin = warehouseBins.find(b => String(b.id) === String(binId));
                                            setSelectedItemForCount(prev => ({
                                                ...prev,
                                                binId: binId || null,
                                                binCode: bin?.code || null
                                            }));
                                            handleBinChange(itemId, binId);
                                        }}
                                        disabled={selectedSession?.status !== 'In Progress'}
                                        size="lg"
                                    />
                                </div>
                            )}

                            <div className="grid grid-cols-2 gap-4">
                                {/* Current Stock */}
                                <div className="border border-amber-200 rounded-xl p-4 flex flex-col justify-center">
                                    <p className="text-[11px] font-bold text-slate-600 mb-3">Current Stock ({selectedSession?.warehouse || 'Warehouse'})</p>
                                    <div className="flex items-baseline gap-1.5 mb-2">
                                        <span className="text-2xl font-black tracking-tight text-amber-500">{selectedItemForCount.systemQty || 0}</span>
                                        <span className="text-[11px] font-bold text-amber-500/70">units</span>
                                    </div>
                                    {selectedItemForCount.countedQty != null ? (
                                        <p className="text-[10px] font-bold text-amber-600">Prior count on record: {selectedItemForCount.countedQty} units</p>
                                    ) : (
                                        <p className="text-[10px] font-bold text-slate-400">Not yet counted</p>
                                    )}
                                </div>

                                {/* Pricing */}
                                <div className="border border-slate-200 rounded-xl p-4 flex flex-col justify-center gap-2">
                                    <p className="text-[11px] font-bold text-slate-600 mb-1">Pricing</p>
                                    <div className="flex justify-between items-center text-xs">
                                        <span className="text-slate-500 font-medium">Cost Price:</span>
                                        <CurrencyAmount value={selectedItemForCount.costPrice || 0} className="font-bold text-slate-800" />
                                    </div>
                                    <div className="flex justify-between items-center text-xs">
                                        <span className="text-slate-500 font-medium">Selling Price:</span>
                                        <CurrencyAmount value={selectedItemForCount.price || 0} className="font-bold text-emerald-600" />
                                    </div>
                                </div>
                            </div>

                            {/* Batch / Expiry editor — shown whenever either flag is on (independent product toggles) */}
                            {(selectedItemForCount.batchEnabled || selectedItemForCount.expiryEnabled) && (
                                <BatchEditor
                                    item={selectedItemForCount}
                                    disabled={selectedSession?.status !== 'In Progress'}
                                    onChange={() => {
                                        // Lot-level mutations may add/remove unit rows or rename
                                        // siblings, so we refetch the session rather than patching
                                        // a single field locally. The editor reads its own state
                                        // from item.lotGroups, which the refresh repopulates.
                                        if (typeof refreshSelectedSession === 'function') {
                                            refreshSelectedSession();
                                        }
                                    }}
                                />
                            )}

                            {/* Enter Counted Quantity — hidden for tracked items (batch or expiry) */}
                            {!(selectedItemForCount.batchEnabled || selectedItemForCount.expiryEnabled) && (
                            <div className="bg-[#FFF8E7] border border-[#FDE6A9] rounded-xl p-4">

                                {/* Mode toggle — only for items already in the session with a prior count */}
                                {!selectedItemForCount._fromSearch && selectedItemForCount.countedQty != null && (
                                    <>
                                        <div className="flex items-center justify-between mb-3 pb-3 border-b border-[#FDE6A9]">
                                            <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wide">Prior Count</span>
                                            <span className="text-sm font-black text-amber-600">{selectedItemForCount.countedQty} units</span>
                                        </div>
                                        <div className="flex gap-1 mb-3 bg-[#FDE6A9]/40 rounded-lg p-1">
                                            <button
                                                onClick={() => { setCountMode('add'); setCountToAdd(1); }}
                                                className={`flex-1 py-1.5 text-[10px] font-bold rounded-md transition-all ${countMode === 'add' ? 'bg-white shadow text-slate-800' : 'text-slate-500 hover:text-slate-700'}`}
                                            >
                                                + Add to Count
                                            </button>
                                            <button
                                                onClick={() => { setCountMode('set'); setCountToAdd(selectedItemForCount.countedQty); }}
                                                className={`flex-1 py-1.5 text-[10px] font-bold rounded-md transition-all ${countMode === 'set' ? 'bg-white shadow text-slate-800' : 'text-slate-500 hover:text-slate-700'}`}
                                            >
                                                = Set Total
                                            </button>
                                        </div>
                                    </>
                                )}

                                <p className="text-xs font-bold text-slate-800 mb-3">
                                    {countMode === 'add' && selectedItemForCount.countedQty != null ? 'Add Quantity' : 'Enter Counted Quantity'}
                                </p>
                                <div className="flex items-center gap-3 mb-2">
                                    <button
                                        onClick={() => setCountToAdd(Math.max(0, (countToAdd === '' ? 0 : countToAdd) - 1))}
                                        className="w-10 h-10 rounded-lg bg-white border border-[#FDE6A9] flex items-center justify-center text-slate-600 hover:bg-slate-50 transition-colors shadow-sm"
                                    >
                                        <MinusCircle className="h-5 w-5 opacity-60" />
                                    </button>
                                    <input
                                        type="number"
                                        value={countToAdd}
                                        onChange={(e) => {
                                            const val = parseInt(e.target.value);
                                            setCountToAdd(isNaN(val) ? '' : Math.max(0, val));
                                        }}
                                        className="flex-1 h-10 text-center font-bold text-slate-900 border border-[#FDE6A9] rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400 shadow-inner"
                                    />
                                    <button
                                        onClick={() => setCountToAdd((countToAdd === '' ? 0 : countToAdd) + 1)}
                                        className="w-10 h-10 rounded-lg bg-white border border-[#FDE6A9] flex items-center justify-center text-slate-600 hover:bg-slate-50 transition-colors shadow-sm"
                                    >
                                        <PlusCircle className="h-5 w-5 opacity-60" />
                                    </button>
                                </div>

                                {/* New total preview in add mode */}
                                {countMode === 'add' && selectedItemForCount.countedQty != null ? (
                                    <div className="flex items-center justify-between pt-2 border-t border-[#FDE6A9] mt-1">
                                        <span className="text-[10px] font-bold text-slate-500">New Total</span>
                                        <span className="text-sm font-black text-emerald-600">
                                            {selectedItemForCount.countedQty + (parseInt(countToAdd) || 0)} units
                                        </span>
                                    </div>
                                ) : (
                                    <p className="text-[10px] text-center text-slate-500 font-medium">
                                        {selectedItemForCount._fromSearch ? 'This will set the initial count for this item' : 'This will replace the counted quantity for this item'}
                                    </p>
                                )}
                            </div>
                            )}

                            {/* Bin capacity warning — checks TOTAL of all items in this bin, not just this item */}
                            {(() => {
                                if (!selectedItemForCount.binId) return null;
                                const bin = warehouseBins.find(b => String(b.id) === String(selectedItemForCount.binId));
                                if (!bin?.capacity) return null;

                                // Sum countedQty of all OTHER items already in this bin
                                const otherItemsInBin = (selectedSession?.items || [])
                                    .filter(i => i.id !== selectedItemForCount.id && i.binId != null && String(i.binId) === String(selectedItemForCount.binId) && i.countedQty != null)
                                    .reduce((sum, i) => sum + i.countedQty, 0);

                                const thisItemQty = countMode === 'add' && selectedItemForCount.countedQty != null
                                    ? selectedItemForCount.countedQty + (parseInt(countToAdd) || 0)
                                    : (parseInt(countToAdd) || 0);

                                const binTotal = otherItemsInBin + thisItemQty;
                                if (binTotal <= bin.capacity) return null;

                                return (
                                    <div className="flex items-start gap-3 p-3 bg-red-50 border border-red-200 rounded-xl">
                                        <AlertTriangle className="h-4 w-4 text-red-500 shrink-0 mt-0.5" />
                                        <div>
                                            <p className="text-xs font-bold text-red-700">Bin Capacity Exceeded</p>
                                            <p className="text-[11px] text-red-600 mt-0.5">
                                                Bin <strong>{bin.code}</strong> max is <strong>{bin.capacity}</strong> units.
                                                Total in bin after this entry: <strong>{binTotal}</strong>
                                                {otherItemsInBin > 0 && <span className="text-red-500"> ({otherItemsInBin} from other products + {thisItemQty} this item)</span>}.
                                                Approval will be blocked.
                                            </p>
                                        </div>
                                    </div>
                                );
                            })()}
                        </div>

                        <div className="px-5 py-4 border-t border-slate-100 flex items-center justify-end gap-3 bg-slate-50">
                            <button
                                onClick={() => setIsCountModalOpen(false)}
                                className="px-5 py-2 text-xs font-bold text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors shadow-sm"
                            >
                                {(selectedItemForCount.batchEnabled || selectedItemForCount.expiryEnabled) ? 'Close' : 'Cancel'}
                            </button>
                            {!(selectedItemForCount.batchEnabled || selectedItemForCount.expiryEnabled) && (
                                <button
                                    onClick={submitCountAdd}
                                    className="px-5 py-2 flex items-center gap-2 text-xs font-bold text-slate-900 bg-[#F5C742] hover:bg-amber-400 rounded-lg shadow-sm transition-colors"
                                >
                                    <Check className="h-4 w-4" />
                                    {countMode === 'add' && !selectedItemForCount?._fromSearch
                                        ? 'Add to Count'
                                        : 'Confirm Count'}
                                </button>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

const StockTaking = () => {
    const navigate = useNavigate();
    const { activeBranchId, isAllBranches } = useBranch();
    const [viewMode, setViewMode] = useState('list'); // 'list' or 'session'
    const [selectedSession, setSelectedSession] = useState(null);
    const [activeTab, setActiveTab] = useState('All Sessions');
    const [searchTerm, setSearchTerm] = useState('');
    const [isReviewModalOpen, setIsReviewModalOpen] = useState(false);
    const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
    // Bins of the warehouse picked in the create modal. A stock take is bin-scoped end to end
    // (counts and submit-for-approval both reject items without a bin), so a warehouse with no
    // bins can only produce a dead session — the picker warns and blocks instead.
    const [createWarehouseBins, setCreateWarehouseBins] = useState(null); // null = not loaded yet
    const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
    const [sessionToDelete, setSessionToDelete] = useState(null);
    const [notifModal, setNotifModal] = useState(null);
    // notifModal shape: { type: 'info'|'success'|'warning'|'error'|'confirm', title, message, confirmLabel?, confirmClass?, onConfirm? }
    const [isItemDeleting, setIsItemDeleting] = useState(false);
    const [selectedType, setSelectedType] = useState('Inventory Counting');
    const [isTypeDropdownOpen, setIsTypeDropdownOpen] = useState(false);
    const [selectedCountType, setSelectedCountType] = useState('Full Stock Take (All Items)');
    const [isCountTypeDropdownOpen, setIsCountTypeDropdownOpen] = useState(false);
    // BB-015: Multi-select for category/brand filter in create modal
    const [departmentsList, setDepartmentsList] = useState([]);
    const [brandsList, setBrandsList] = useState([]);
    const [selectedCategoryIds, setSelectedCategoryIds] = useState([]);
    const [selectedBrandIds, setSelectedBrandIds] = useState([]);
    const [warehousesList, setWarehousesList] = useState([]);
    const [selectedWarehouse, setSelectedWarehouse] = useState('Main Warehouse');
    const [isLoading, setIsLoading] = useState(false);
    const [isProductSelectorOpen, setIsProductSelectorOpen] = useState(false);
    const [isCsvModalOpen, setIsCsvModalOpen] = useState(false);
    const [isBulkBinModalOpen, setIsBulkBinModalOpen] = useState(false);
    const [pendingBulkBinId, setPendingBulkBinId] = useState('');
    const [barcodeInput, setBarcodeInput] = useState('');
    const [lastScannedItem, setLastScannedItem] = useState(null);
    const [lastScannedAt, setLastScannedAt] = useState(null);
    const [csvFile, setCsvFile] = useState(null);
    const [scanFlash, setScanFlash] = useState(false);
    const [lastSaved, setLastSaved] = useState(null);
    const barcodeInputRef = React.useRef(null);
    // Prevents duplicate adds from rapid barcode scanner Enter presses firing before state updates
    const addingSkusRef = React.useRef(new Set());

    const [allSessions, setAllSessions] = useState([]);
    // Own flag (not the shared isLoading) so the list skeleton only follows the sessions fetch.
    const [sessionsLoading, setSessionsLoading] = useState(true);
    const [isApproving, setIsApproving] = useState(false);
    const [warehouseBins, setWarehouseBins] = useState([]);
    const [stockTakeCoverage, setStockTakeCoverage] = useState(null);
    const [selectedScanBinId, setSelectedScanBinId] = useState('');
    const [coverageProduct, setCoverageProduct] = useState(null);
    // Count modal state (shared between SessionView and ProductSelector flow)
    const [isCountModalOpen, setIsCountModalOpen] = useState(false);
    const [selectedItemForCount, setSelectedItemForCount] = useState(null);
    const [countToAdd, setCountToAdd] = useState(1);
    // 'add' = increment existing count; 'set' = replace with new total
    const [countMode, setCountMode] = useState('add');
    // Undo history: each entry is { type: 'ADD_ITEM'|'UPDATE_COUNT', itemId, prevQty? }
    const [undoHistory, setUndoHistory] = useState([]);

    // Approval review: the variance list is paged like the session table (same freeze risk).
    const [reviewPage, setReviewPage] = useState(0);
    useEffect(() => { if (isReviewModalOpen) setReviewPage(0); }, [isReviewModalOpen]);
    const reviewVarianceItems = React.useMemo(
        () => (selectedSession?.items || []).filter(i => i.variance !== 0 && i.countedQty !== null),
        [selectedSession?.items]
    );
    const reviewTotalPages = Math.max(1, Math.ceil(reviewVarianceItems.length / ITEM_PAGE_SIZE));
    const currentReviewPage = Math.min(reviewPage, reviewTotalPages - 1);

    // Derive bin capacity violations — checks the TOTAL of all items sharing the same bin,
    // not each item individually. e.g. Product1=100 + Product2=100 in BIN01 (cap 100) → violation.
    const binCapacityViolations = React.useMemo(() => {
        if (!selectedSession?.items || warehouseBins.length === 0) return [];

        // Step 1: sum countedQty per bin across all items in the session
        const binTotals = {};
        selectedSession.items
            .filter(item => item.countedQty != null && item.binId != null)
            .forEach(item => {
                const key = String(item.binId);
                binTotals[key] = (binTotals[key] || 0) + item.countedQty;
            });

        // Step 2: for each bin total that exceeds capacity, flag every item in that bin
        return selectedSession.items
            .filter(item => item.countedQty != null && item.binId != null)
            .reduce((violations, item) => {
                const bin = warehouseBins.find(b => String(b.id) === String(item.binId));
                if (!bin?.capacity) return violations;
                const binTotal = binTotals[String(item.binId)] || 0;
                if (binTotal > bin.capacity) {
                    violations.push({
                        itemId: item.id,
                        productName: item.productName,
                        binCode: bin.code,
                        capacity: bin.capacity,
                        countedQty: item.countedQty,
                        binTotal,
                    });
                }
                return violations;
            }, []);
    }, [selectedSession?.items, warehouseBins]);

    const showNotif = React.useCallback((type, title, message) => setNotifModal({ type, title, message }), []);

    const refreshCoverage = React.useCallback(async (session = selectedSession) => {
        if (!session?.sessionId || !isInventoryCountingSession(session)) {
            setStockTakeCoverage(null);
            return null;
        }
        try {
            const coverage = await getStockTakeCoverage(session.sessionId);
            setStockTakeCoverage(coverage);
            return coverage;
        } catch (error) {
            console.error('Failed to load stock take coverage', error);
            return null;
        }
    }, [selectedSession]);

    React.useEffect(() => {
        fetchSessions();
    }, []);

    React.useEffect(() => {
        if (isInventoryCountingSession(selectedSession) && !selectedScanBinId && warehouseBins.length > 0) {
            setSelectedScanBinId(warehouseBins[0].id);
        }
    }, [selectedSession, selectedScanBinId, warehouseBins]);

    const fetchSessions = async () => {
        setIsLoading(true);
        setSessionsLoading(true);
        try {
            const data = await getStockTakeSessions();

            // Progress denominator = warehouse SKU count for INVENTORY_COUNTING sessions
            // (OPENING_INVENTORY has no pre-existing warehouse stock, so it falls back to
            // the session's own item count). Fetch summaries in parallel.
            const warehouseIds = [...new Set(
                data
                    .filter(s => s.type !== 'OPENING_INVENTORY' && s.warehouseId)
                    .map(s => s.warehouseId)
            )];
            const skuCountByWarehouse = {};
            await Promise.all(warehouseIds.map(async (id) => {
                try {
                    const summary = await getWarehouseStockSummary(id);
                    skuCountByWarehouse[id] = summary?.totalSkus ?? 0;
                } catch {
                    skuCountByWarehouse[id] = 0;
                }
            }));

            setAllSessions(data.map(s => {
                // Only sum variance for counted items — uncounted items carry a placeholder
                // variance of -systemQty which would corrupt the total if included.
                const countedItems = s.items?.filter(i => i.countedQty != null) || [];
                const totalValue = countedItems.reduce((sum, item) => sum + (item.varianceValue || 0), 0);
                const totalQty = countedItems.reduce((sum, item) => sum + (item.variance || 0), 0);
                const sessionTimestamps = mapSessionTimestamps(s);

                const progress = (s.items || []).reduce((sum, item) => sum + (item.countedQty || 0), 0);
                const total = (s.items || []).reduce((sum, item) => sum + (item.systemQty || 0), 0);

                return {
                    ...s,
                    id: s.sessionId,
                    dbId: s.id,
                    // BB-014: Map warehouseName → warehouse for the listing display
                    warehouse: s.warehouseName || s.warehouse || '',
                    ...sessionTimestamps,
                    progress,
                    total,
                    status: s.status === 'IN_PROGRESS' ? 'In Progress' :
                        s.status === 'PENDING_APPROVAL' ? 'Pending Approval' :
                            s.status === 'COMPLETED' ? 'Completed' : s.status,
                    action: s.status === 'IN_PROGRESS' ? 'Continue' :
                        s.status === 'PENDING_APPROVAL' ? 'Review' : 'View',
                    totalVarianceValue: totalValue,
                    totalVarianceQty: totalQty
                };
            }));
        } catch (error) {
            console.error("Error fetching sessions:", error);
        } finally {
            setIsLoading(false);
            setSessionsLoading(false);
        }
    };


    React.useEffect(() => {
        const fetchWarehouses = async () => {
            try {
                const branchIdToPass = isAllBranches || activeBranchId === 'ALL' ? null : activeBranchId;
                const data = await getWarehouses(branchIdToPass);
                setWarehousesList(Array.isArray(data) ? data : []);
                if (data && data.length > 0) {
                    setSelectedWarehouse(data[0].name);
                } else {
                    setSelectedWarehouse('');
                }
            } catch (error) {
                console.error("Error fetching warehouses:", error);
            }
        };
        fetchWarehouses();
        // BB-015: Pre-load departments and brands for the create modal multi-selects
        getDepartments().then(d => setDepartmentsList(Array.isArray(d) ? d : [])).catch(() => {});
        getBrands().then(b => setBrandsList(Array.isArray(b) ? b : [])).catch(() => {});
    }, [activeBranchId, isAllBranches]);

    // Load the chosen warehouse's bins while the create modal is open so the dialog can warn
    // before a dead session is created rather than after.
    React.useEffect(() => {
        if (!isCreateModalOpen) return;
        const wh = warehousesList.find(w => w.name === selectedWarehouse);
        if (!wh) {
            setCreateWarehouseBins([]);
            return;
        }
        let cancelled = false;
        setCreateWarehouseBins(null);
        getWarehouseBins(wh.id)
            .then(bins => { if (!cancelled) setCreateWarehouseBins(Array.isArray(bins) ? bins : []); })
            .catch(() => { if (!cancelled) setCreateWarehouseBins([]); });
        return () => { cancelled = true; };
    }, [isCreateModalOpen, selectedWarehouse, warehousesList]);

    const createWarehouseHasNoBins = createWarehouseBins !== null && createWarehouseBins.length === 0;

    const handleStartSession = async () => {
        setIsLoading(true);
        try {
            const wh = warehousesList.find(w => w.name === selectedWarehouse);
            if (!wh) {
                setIsLoading(false);
                showNotif('warning', 'Select Warehouse', 'Please select a valid warehouse');
                return;
            }

            if (createWarehouseHasNoBins) {
                setIsLoading(false);
                showNotif('warning', 'No Bins in This Warehouse',
                    `"${wh.name}" has no bins yet. Counted items must be assigned to a bin, so create at least one bin under Warehouses & Storages before starting a stock take.`);
                return;
            }

            const sessionData = {
                warehouseName: wh.name,
                warehouseId: wh.id,
                type: selectedType,
                countType: selectedCountType,
                // BB-015: Include selected category/brand filter IDs
                selectedCategoryIds: selectedCountType === 'Selected Categories' ? selectedCategoryIds : [],
                selectedBrandIds: selectedCountType === 'Selected Brands' ? selectedBrandIds : [],
                createdBy: 'Admin User'
            };

            const newSessionRes = await createStockTakeSession(sessionData);

            // Map backend response to frontend view model
            const sessionTimestamps = mapSessionTimestamps(newSessionRes);
            const mappedSession = {
                ...newSessionRes,
                id: newSessionRes.sessionId,
                dbId: newSessionRes.id,
                warehouse: newSessionRes.warehouseName || newSessionRes.warehouse || '',
                ...sessionTimestamps,
                progress: (newSessionRes.items || []).reduce((sum, item) => sum + (item.countedQty || 0), 0),
                total: (newSessionRes.items || []).reduce((sum, item) => sum + (item.systemQty || 0), 0),
                status: 'In Progress',
                action: 'Continue',
                // Session starts empty — products are added on-demand via search/scan
                items: (newSessionRes.items || []).map(mapStockTakeItem),
                categoryId: newSessionRes.categoryId || null,
                brandId: newSessionRes.brandId || null,
            };

            setAllSessions(prev => [mappedSession, ...prev]);
            setSelectedSession(mappedSession);
            setLastScannedItem(null);
            setLastScannedAt(null);
            refreshCoverage(mappedSession);
            // Fetch bins for the selected warehouse so the session view has them ready
            getWarehouseBins(wh.id).then(bins => {
                const list = Array.isArray(bins) ? bins : [];
                setWarehouseBins(list);
                if (!selectedScanBinId && list.length > 0) setSelectedScanBinId(list[0].id);
            }).catch(() => {});
            setViewMode('session');
            setIsCreateModalOpen(false);
        } catch (error) {
            console.error("Error starting session:", error);
            const msg = error.response?.data?.message || "Failed to load warehouse stock. Please try again.";
            showNotif('error', 'Cannot Create Session', msg);
        } finally {
            setIsLoading(false);
        }
    };

    // No longer needed as backend provides full enrichment


    // options:
    //   binId   — when set, adds (or matches) a row for this product in the given bin.
    //             The same product can have multiple rows in a session as long as each
    //             targets a different binId (or one is unbinned). Without binId the row
    //             is created without a bin and the user assigns one in the count modal.
    //   forceNew — when true, bypass the duplicate-product short-circuit so the caller
    //              can explicitly create a second row (e.g. user picked "Add for another bin").
    const handleSelectProduct = async (product, initialCount = null, options = {}) => {
        if (!selectedSession) return;
        const { binId = null, forceNew = false } = options;

        const normalizedProduct = normalizeSelectorProduct(product);
        const productId = normalizedProduct.id;
        const sku = normalizedProduct.sku || normalizedProduct.code || (productId ? String(productId) : '');

        if (!productId) {
            console.error('Stock take add blocked: missing product ID', { product, normalizedProduct });
            showNotif('error', 'Product Error', 'Unable to add this product because its product ID is missing.');
            return null;
        }

        // Guard: drop concurrent calls for the same product+bin (rapid barcode scanner
        // Enter events). Different bins are independent rows so they get independent keys.
        const guardKey = `${sku}|${binId ?? ''}`;
        if (addingSkusRef.current.has(guardKey)) return;
        addingSkusRef.current.add(guardKey);

        setIsLoading(true);

        // Duplicate match is per (product, binId): same product in a different bin
        // is NOT a duplicate. Unbinned (binId == null) is its own slot.
        const matchesProduct = (i) =>
            String(i.productId) === String(productId) ||
            (sku && i.sku === sku) ||
            (normalizedProduct.barcode && i.barcode === normalizedProduct.barcode);
        const matchesBin = (i) =>
            (i.binId == null && binId == null) ||
            (i.binId != null && binId != null && String(i.binId) === String(binId));

        const existingItem = !forceNew
            ? selectedSession.items?.find(i => matchesProduct(i) && matchesBin(i))
            : null;
        const otherBinRowExists = forceNew
            ? false
            : selectedSession.items?.some(i => matchesProduct(i) && !matchesBin(i));

        if (existingItem) {
            if (initialCount !== null && !(existingItem.batchEnabled || existingItem.expiryEnabled)) {
                await handleCountChange(existingItem.id, (existingItem.countedQty || 0) + initialCount);
                setLastScannedItem({ ...existingItem, countedQty: (existingItem.countedQty || 0) + initialCount });
                setLastScannedAt(new Date());
            } else if (initialCount === null) {
                showNotif('info', 'Already Added',
                    'This product is already in the session for this bin. Pick a different bin to add it again.');
            } else {
                setLastScannedItem(existingItem);
                setLastScannedAt(new Date());
            }
            setIsLoading(false);
            addingSkusRef.current.delete(guardKey);
            return existingItem;
        }

        try {
            const newItem = await addItemToSession(
                selectedSession.sessionId,
                productId,
                initialCount !== null ? initialCount : 0,
                binId
            );

            if (otherBinRowExists) {
                showNotif('info', 'Added for Different Bin',
                    'This product was already in the session — added a separate row for the new bin.');
            }

            const mappedItem = mapStockTakeItem(newItem);

            const updatedSession = {
                ...selectedSession,
                items: [mappedItem, ...(selectedSession.items || [])]
            };

            setSelectedSession(updatedSession);
            if (initialCount !== null) {
                setLastScannedItem(mappedItem);
                setLastScannedAt(new Date());
            }
            // Push to undo history so user can remove this item
            setUndoHistory(prev => [...prev, { type: 'ADD_ITEM', itemId: newItem.id }]);
            setIsLoading(false);
            setIsProductSelectorOpen(false);
            return mappedItem;
        } catch (error) {
            console.error("Failed to add product to session:", {
                error,
                product: normalizedProduct,
                sessionId: selectedSession.sessionId,
            });
            showNotif('error', 'Error', error?.response?.data?.message || 'Failed to add product to session.');
            setIsLoading(false);
            return null;
        } finally {
            addingSkusRef.current.delete(guardKey);
        }
    };

    // Custom fetch function for ProductSelector — respects stock take type, count type, and filters.
    // OPENING_INVENTORY → global product list (no warehouse restriction)
    // INVENTORY_COUNTING → only products present in the session's warehouse
    // Selected Categories / Brands → additionally filtered by categoryId / brandId
    const stockTakeProductsFn = React.useCallback(async (search, page, size, signal) => {
        if (!selectedSession) {
            return Promise.resolve({ content: [], totalPages: 1, totalElements: 0, page: 0, size });
        }

        const isOpening = selectedSession.type === 'OPENING_INVENTORY';
        const isCategoryCount = selectedSession.countType === 'Selected Categories';
        const isBrandCount = selectedSession.countType === 'Selected Brands';

        if ((isCategoryCount && !selectedSession.categoryId) || (isBrandCount && !selectedSession.brandId)) {
            return { content: [], totalPages: 0, totalElements: 0, page, size };
        }

        const data = await getProductsForStockTake({
            stockTakeType: isOpening ? 'OPENING' : 'COUNTING',
            warehouseId: selectedSession.warehouseId,
            countType: selectedSession.countType || 'Full Stock Take (All Items)',
            categoryId: selectedSession.categoryId || null,
            brandId: selectedSession.brandId || null,
            search,
            page,
            size,
            signal,
        });

        const content = (data.content || []).map(product => normalizeSelectorProduct(product));

        return {
            ...data,
            content,
        };
    }, [selectedSession]);

    // Called when user picks a product from the ProductSelector search modal.
    // Instead of adding immediately, open the count modal so they can enter qty first.
    const handleProductSelectorSelect = async (product) => {
        setIsProductSelectorOpen(false);
        const normalizedProduct = normalizeSelectorProduct(product);
        if (isInventoryCountingSession(selectedSession)) {
            const existingItem = selectedSession?.items?.find(i => String(i.productId) === String(normalizedProduct.id));
            const coverage = stockTakeCoverage?.products?.find(p => String(p.productId) === String(normalizedProduct.id));
            setCoverageProduct(coverage ? { ...coverage, item: existingItem } : { item: existingItem, productName: normalizedProduct.name, productId: normalizedProduct.id });
            return;
        }
        const isTracked = !!(normalizedProduct.batchEnabled || normalizedProduct.expiryEnabled);

        if (isTracked) {
            const existingItem = selectedSession?.items?.find(i =>
                String(i.productId) === String(normalizedProduct.id) ||
                i.sku === (normalizedProduct.sku || normalizedProduct.code) ||
                (normalizedProduct.barcode && i.barcode === normalizedProduct.barcode)
            );
            const itemForModal = existingItem || await handleSelectProduct(normalizedProduct, 0);
            if (itemForModal) {
                setSelectedItemForCount(mapStockTakeItem(itemForModal));
                setCountMode('set');
                setCountToAdd(itemForModal.countedQty != null ? itemForModal.countedQty : 0);
                setIsCountModalOpen(true);
            }
            return;
        }

        const tempItem = {
            id: product.id,          // product ID — used by handleSelectProduct for addItemToSession
            _sessionItemId: null,    // no session item ID yet
            productId: normalizedProduct.id,
            productName: normalizedProduct.name,
            sku: normalizedProduct.sku || normalizedProduct.code,
            barcode: normalizedProduct.barcode || '',
            image: normalizedProduct.image,
            brand: normalizedProduct.brand,
            category: normalizedProduct.category,
            description: normalizedProduct.description,
            systemQty: normalizedProduct.stock ?? 0,
            countedQty: null,
            costPrice: parseFloat(normalizedProduct.cost) || 0,
            price: parseFloat(normalizedProduct.retailPrice ?? normalizedProduct.sellingPrice) || 0,
            batchEnabled: normalizedProduct.batchEnabled,
            expiryEnabled: normalizedProduct.expiryEnabled,
            batches: [],
            _fromSearch: true, // flag: needs to be added via addItemToSession first
        };
        setSelectedItemForCount(tempItem);
        setCountMode('set');
        setCountToAdd(1);
        setIsCountModalOpen(true);
    };

    const handleCountChange = (itemId, value) => {
        if (!selectedSession) return;
        
        const oldItem = selectedSession.items.find(i => i.id === itemId);
        if (isInventoryCountingSession(selectedSession) && (oldItem?.batchEnabled || oldItem?.expiryEnabled)) {
            showNotif('info', 'Unit Scan Required', 'Inventory counting uses unit barcodes for tracked items, so counted quantity is updated by scans.');
            return;
        }

        const counted = value === '' ? null : parseInt(value);
        if (counted !== null && isNaN(counted)) return;

        // Capture old qty for undo BEFORE optimistic update
        const prevQty = oldItem ? oldItem.countedQty : null;

        // Optimistic update using functional updater — safe against concurrent state changes
        setSelectedSession(prev => {
            if (!prev) return prev;
            return {
                ...prev,
                items: prev.items.map(item => {
                    if (item.id !== itemId) return item;
                    const variance = counted !== null ? counted - item.systemQty : 0 - item.systemQty;
                    const varianceValue = (item.price || 0) * variance;
                    return {
                        ...item,
                        countedQty: counted,
                        variance,
                        impact: varianceValue ? `${varianceValue > 0 ? '+' : ''}AED ${Math.abs(varianceValue).toFixed(2)}` : null,
                        status: variance === 0 ? 'Matched' : 'Variance'
                    };
                })
            };
        });

        if (prevQty !== counted) {
            setUndoHistory(prev => [...prev, { type: 'UPDATE_COUNT', itemId, prevQty }]);
        }

        // Background API call
        updateApiCount(itemId, counted).then(() => {
            setLastSaved(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
            if (isInventoryCountingSession(selectedSession)) {
                refreshCoverage();
            }
        }).catch(error => {
            console.error("Error updating count in background:", error);
        });
    };

    const handleUndoLast = async () => {
        if (undoHistory.length === 0 || !selectedSession) return;
        const last = undoHistory[undoHistory.length - 1];
        setUndoHistory(prev => prev.slice(0, -1));

        if (last.type === 'ADD_ITEM') {
            try {
                await deleteStockTakeItem(last.itemId);
                // Use functional updater so rapid undos always filter against latest state
                setSelectedSession(prev => prev ? { ...prev, items: prev.items.filter(i => i.id !== last.itemId) } : prev);
                setLastScannedItem(null);
                setLastScannedAt(null);
            } catch (err) {
                console.error('Undo ADD_ITEM failed:', err);
                setUndoHistory(prev => [...prev, last]);
            }
        } else if (last.type === 'UPDATE_COUNT') {
            handleCountChange(last.itemId, last.prevQty !== null ? String(last.prevQty) : '');
            setUndoHistory(prev => prev.slice(0, -1));
        }
    };

    const handleBulkAssignBin = async (binId) => {
        const binIdNum = binId ? Number(binId) : null;
        if (!binIdNum || !selectedSession) return;

        const bin = warehouseBins.find(b => String(b.id) === String(binIdNum));
        const itemsToUpdate = (selectedSession.items || []).filter(item => !item.binId);

        if (itemsToUpdate.length === 0) {
            showNotif('info', 'No Items', 'No items require bin assignment.');
            setIsBulkBinModalOpen(false);
            setPendingBulkBinId('');
            return;
        }

        setIsLoading(true);
        setIsBulkBinModalOpen(false);
        setPendingBulkBinId('');

        setSelectedSession(prev => ({
            ...prev,
            items: prev.items.map(item => !item.binId ? { ...item, binId: binIdNum, binCode: bin?.code || null } : item)
        }));

        let successCount = 0;
        let failCount = 0;

        try {
            await Promise.all(itemsToUpdate.map(async (item) => {
                try {
                    await updateApiBin(item.id, binIdNum);
                    successCount++;
                } catch (e) {
                    console.error("Failed bulk assign for item", item.id, e);
                    failCount++;
                }
            }));
            
            await refreshSelectedSession();
            
            if (failCount > 0) {
                showNotif('warning', 'Partial Success', `Assigned ${successCount} items, but failed on ${failCount} items.`);
            } else {
                showNotif('success', 'Bulk Assign Successful', `Successfully assigned ${successCount} items to ${bin?.code || 'Bin'}.`);
            }
        } catch (error) {
            console.error("Bulk assign failed:", error);
            showNotif('error', 'Bulk Assign Failed', 'An error occurred during bulk bin assignment.');
            await refreshSelectedSession();
        } finally {
            setIsLoading(false);
        }
    };

    const handleBinChange = async (itemId, binId) => {
        if (!selectedSession) return;
        if (isInventoryCountingSession(selectedSession)) {
            showNotif('info', 'Expected Bin Locked', 'Inventory counting keeps the expected bin from the snapshot. Use the scan-bin selector to record where the unit was found.');
            return;
        }

        const prevItem = selectedSession.items.find(i => i.id === itemId);
        const newBinIdNum = binId ? Number(binId) : null;
        const prevBinIdNum = prevItem?.binId ?? null;

        // If the user is reassigning a row that was ALREADY at a real bin to a DIFFERENT
        // real bin, ask whether they want to move this row or keep it and add a new row
        // for the new bin (the multi-bin-per-product workflow).
        if (prevItem && prevBinIdNum != null && newBinIdNum != null && prevBinIdNum !== newBinIdNum) {
            const newBin = warehouseBins.find(b => String(b.id) === String(newBinIdNum));
            const oldBinCode = prevItem.binCode || `Bin #${prevBinIdNum}`;
            const newBinCode = newBin?.code || `Bin #${newBinIdNum}`;
            setNotifModal({
                type: 'confirm',
                title: 'Same product, different bin',
                message: `This product is currently at ${oldBinCode}. Add a separate row at ${newBinCode}, or move this row to ${newBinCode}?`,
                confirmLabel: `Add row at ${newBinCode}`,
                confirmClass: 'bg-amber-500 hover:bg-amber-600 text-white',
                onConfirm: async () => {
                    setNotifModal(null);
                    try {
                        const newItem = await addItemToSession(
                            selectedSession.sessionId,
                            prevItem.productId,
                            0,
                            newBinIdNum
                        );
                        const mapped = mapStockTakeItem(newItem);
                        setSelectedSession(prev => ({
                            ...prev,
                            items: [mapped, ...(prev.items || [])]
                        }));
                        setUndoHistory(prev => [...prev, { type: 'ADD_ITEM', itemId: newItem.id }]);
                        showNotif('success', 'Row Added',
                            `Added a separate row for this product at ${newBinCode}.`);
                    } catch (error) {
                        showNotif('error', 'Failed to Add',
                            error?.response?.data?.message || 'Could not add a row for the new bin.');
                    }
                },
                cancelLabel: `Move to ${newBinCode}`,
                onCancel: () => {
                    setNotifModal(null);
                    moveRowToBin(itemId, newBinIdNum, prevItem);
                },
            });
            return;
        }

        // Direct path: row is unbinned, or user cleared the bin, or picked the same bin.
        await moveRowToBin(itemId, newBinIdNum, prevItem);
    };

    // Reassigns an item's bin in place (the original updateItemBin behaviour). Extracted
    // so handleBinChange can call it from either the direct path or the confirm-dialog path.
    const moveRowToBin = async (itemId, newBinIdNum, prevItem) => {
        const bin = warehouseBins.find(b => String(b.id) === String(newBinIdNum));
        setSelectedSession(prev => ({
            ...prev,
            items: prev.items.map(item =>
                item.id === itemId
                    ? { ...item, binId: newBinIdNum, binCode: bin?.code || null }
                    : item
            )
        }));
        try {
            const updated = await updateApiBin(itemId, newBinIdNum);
            const mappedUpdated = mapStockTakeItem(updated);
            setSelectedSession(prev => ({
                ...prev,
                items: prev.items.map(item =>
                    item.id === itemId
                        ? { ...item, ...mappedUpdated }
                        : item
                )
            }));
            setSelectedItemForCount(prev => prev?.id === itemId ? { ...prev, ...mappedUpdated } : prev);
        } catch (error) {
            console.error('Failed to update bin assignment:', error);
            setSelectedSession(prev => ({
                ...prev,
                items: prev.items.map(item =>
                    item.id === itemId
                        ? { ...item, binId: prevItem?.binId || null, binCode: prevItem?.binCode || null }
                        : item
                )
            }));
            showNotif('error', 'Failed to Save Bin', error?.response?.data?.message || error.message || 'Server error');
        }
    };

    const handleDeleteItem = (itemId) => {
        if (!selectedSession) return;
        setNotifModal({
            type: 'confirm',
            title: 'Remove Item',
            message: 'Are you sure you want to remove this item from the stock take?',
            confirmLabel: 'Remove',
            confirmClass: 'bg-red-500 hover:bg-red-600 text-white',
            onConfirm: async () => {
                setNotifModal(null);
                setIsItemDeleting(true);
                try {
                    await deleteStockTakeItem(itemId);
                    // Re-fetch session from backend — ensures UI reflects DB state after delete.
                    // Local filter alone won't catch a silent backend failure.
                    const sessionId = selectedSession.sessionId;
                    const detail = await getStockTakeSession(sessionId);
                    setSelectedSession(prev => prev ? {
                        ...prev,
                        items: detail.items.map(item => ({
                            ...item,
                            impact: item.varianceValue ? `${item.varianceValue > 0 ? '+' : ''}AED ${Math.abs(item.varianceValue).toFixed(2)}` : null,
                            status: item.status.charAt(0) + item.status.slice(1).toLowerCase()
                        }))
                    } : prev);
                } catch (error) {
                    console.error("Error deleting item:", error);
                    showNotif('error', 'Error', 'Failed to delete item.');
                } finally {
                    setIsItemDeleting(false);
                }
            }
        });
    };

    const handleSaveDraft = async () => {
        if (!selectedSession) return;
        // Re-fetch all sessions from backend so the list shows correct progress/variance
        await fetchSessions();
        setViewMode('list');
    };

    // Re-fetch the current session from the backend so any server-side derived
    // values (countedQty / variance / batches list) are reflected in the UI.
    const refreshSelectedSession = async () => {
        if (!selectedSession) return;
        try {
            const detail = await getStockTakeSession(selectedSession.sessionId);
            setSelectedSession(prev => prev ? {
                ...prev,
                items: (detail.items || []).map(item => ({
                    ...item,
                    impact: item.varianceValue ? `${item.varianceValue > 0 ? '+' : ''}AED ${Math.abs(item.varianceValue).toFixed(2)}` : null,
                    status: item.status ? (item.status.charAt(0) + item.status.slice(1).toLowerCase()) : 'Pending'
                }))
            } : prev);
            // Also refresh the modal's selected item so its batch list / countedQty stays in sync
            setSelectedItemForCount(prev => {
                if (!prev) return prev;
                const fresh = (detail.items || []).find(it => it.id === prev.id);
                return fresh ? { ...prev, ...fresh } : prev;
            });
            refreshCoverage({ ...selectedSession, ...detail, sessionId: detail.sessionId || selectedSession.sessionId });
        } catch (e) {
            console.error('Failed to refresh session', e);
        }
    };

    const handleSubmitApproval = async () => {
        if (!selectedSession) return;

        if (isInventoryCountingSession(selectedSession)) {
            const latestCoverage = await refreshCoverage(selectedSession);
            if ((latestCoverage?.unexpectedScans || 0) > 0) {
                showNotif('warning', 'Review Unexpected Scans', 'Unexpected unit scans must be accepted as found stock or ignored before submitting.');
                return;
            }
        } else {
            const itemsWithoutBin = (selectedSession.items || []).filter(item => !item.binId);
            if (itemsWithoutBin.length > 0) {
                showNotif('warning', 'Bin Required', `${itemsWithoutBin.length} item(s) are missing a bin assignment. Please assign a bin to all items before submitting.`);
                return;
            }
        }

        try {
            await submitForApproval(selectedSession.sessionId);
            fetchSessions();
            setViewMode('list');
        } catch (error) {
            console.error("Error submitting for approval:", error);
            showNotif('error', 'Error', error?.response?.data?.message || 'Failed to submit session.');
        }
    };

    const handleResolveUnknownScan = async (scanId, action, productId = null) => {
        if (!scanId) return;
        try {
            await resolveStockTakeUnitScan(scanId, { action, productId });
            await refreshCoverage(selectedSession);
            showNotif('success', 'Unexpected Scan Updated', action === 'IGNORE' ? 'The scan was ignored.' : 'The unit was accepted as found stock.');
        } catch (error) {
            console.error("Failed to resolve unexpected scan:", error);
            showNotif('error', 'Error', error?.response?.data?.message || 'Failed to resolve unexpected scan.');
        }
    };

    const handleApproveSession = async () => {
        if (!selectedSession || isApproving) return;

        // A large opening stock (thousands of units) takes a minute or more to post; keep the
        // button busy so it is not clicked again or the dialog closed mid-approval.
        setIsApproving(true);
        try {
            await approveStockTakeSession(selectedSession.sessionId, 'Admin User');
            fetchSessions();
            setIsReviewModalOpen(false);
            setViewMode('list');
        } catch (error) {
            console.error("Error approving session:", error);
            showNotif('error', 'Error', 'Failed to approve session.');
        } finally {
            setIsApproving(false);
        }
    };

    const handleRejectSession = async () => {
        if (!selectedSession) return;

        try {
            await rejectStockTakeSession(selectedSession.sessionId);
            fetchSessions();
            setIsReviewModalOpen(false);
            setViewMode('list');
        } catch (error) {
            console.error("Error rejecting session:", error);
            showNotif('error', 'Error', 'Failed to reject session.');
        }
    };

    const handleCsvUpload = (e) => {
        const file = e.target.files[0];
        if (file) setCsvFile(file);
    };

    const processCsv = () => {
        if (!csvFile || !selectedSession) return;

        setIsLoading(true);
        const reader = new FileReader();
        reader.onload = async (e) => {
            const text = e.target.result;
            const rows = text.split('\n').filter(row => row.trim());

            const updates = [];
            rows.forEach((row, index) => {
                if (index === 0 && row.toLowerCase().includes('sku')) return; // Skip header
                const [sku, count] = row.split(',').map(s => s?.trim());
                if (sku && count && !isNaN(parseInt(count))) {
                    updates.push({ sku, countedQty: parseInt(count) });
                }
            });

            if (updates.length === 0) {
                showNotif('warning', 'Invalid CSV', 'No valid data found in CSV. Format: SKU, Counted_Qty');
                setIsLoading(false);
                return;
            }

            try {
                const updatedItemsResponse = await bulkUpdateItems(selectedSession.sessionId, updates);

                // Map the response items for frontend display
                const mappedItems = updatedItemsResponse.map(item => ({
                    ...item,
                    impact: item.varianceValue ? `${item.varianceValue > 0 ? '+' : ''}AED ${Math.abs(item.varianceValue).toFixed(2)}` : null,
                    status: item.status.charAt(0) + item.status.slice(1).toLowerCase()
                }));

                setSelectedSession({ ...selectedSession, items: mappedItems });
                setIsCsvModalOpen(false);
                setCsvFile(null);
                showNotif('success', 'Import Complete', `Successfully imported ${updates.length} items.`);
            } catch (error) {
                console.error("CSV Import failed:", error);
                showNotif('error', 'Import Failed', 'Failed to process CSV import. Please check the format.');
            } finally {
                setIsLoading(false);
            }
        };
        reader.readAsText(csvFile);
    };

    const handleBarcodeKeyDown = async (e) => {
        if (e.key === 'Enter' && barcodeInput.trim()) {
            const scanned = barcodeInput.trim();

            if (isInventoryCountingSession(selectedSession)) {
                const existingItem = selectedSession?.items?.find(
                    i => i.sku === scanned || i.barcode === scanned
                );
                if (existingItem) {
                    const coverage = stockTakeCoverage?.products?.find(p => String(p.productId) === String(existingItem.productId));
                    setCoverageProduct(coverage ? { ...coverage, item: existingItem } : { item: existingItem, productName: existingItem.productName, productId: existingItem.productId });
                    setBarcodeInput('');
                    barcodeInputRef.current?.focus();
                    return;
                }

                if (!selectedScanBinId) {
                    showNotif('warning', 'Select Bin', 'Please select the bin/location before scanning unit barcodes.');
                    return;
                }

                setIsLoading(true);
                try {
                    const scan = await scanStockTakeUnit(selectedSession.sessionId, {
                        barcode: scanned,
                        binId: selectedScanBinId,
                    });
                    const statusMessage = mapScanStatusMessage(scan?.status);
                    if (scan?.status !== 'COUNTED') {
                        showNotif(statusMessage.type, statusMessage.title, scan?.message || statusMessage.message);
                    }
                    setLastScannedItem({
                        productName: scan?.productName || scanned,
                        name: scan?.productName || scanned,
                    });
                    setLastScannedAt(new Date());
                    setBarcodeInput('');
                    setScanFlash(true);
                    setTimeout(() => setScanFlash(false), 300);
                    await refreshSelectedSession();
                    await refreshCoverage(selectedSession);
                } catch (error) {
                    console.error("Unit barcode scan failed:", error);
                    showNotif('error', 'Scan Error', error?.response?.data?.message || 'Failed to scan unit barcode.');
                } finally {
                    setIsLoading(false);
                    barcodeInputRef.current?.focus();
                }
                return;
            }

            // BB-011: If item already exists in session, open count modal to adjust count
            const existingItem = selectedSession?.items?.find(
                i => i.sku === scanned || i.barcode === scanned
            );
            if (existingItem) {
                if (!existingItem.binId) {
                    showNotif('error', 'Bin Required', 'This item must be assigned to a Bin before counting.');
                    setBarcodeInput('');
                    return;
                }
                setBarcodeInput('');
                setSelectedItemForCount(existingItem);
                if (existingItem.batchEnabled || existingItem.expiryEnabled) {
                    // Batched items: countedQty is derived from batches, so +1 isn't meaningful.
                    // Open the modal in 'set' mode so the user manages batch rows directly.
                    setCountMode('set');
                    setCountToAdd(existingItem.countedQty != null ? existingItem.countedQty : 0);
                } else {
                    // Each barcode scan = add 1 more to the existing count
                    setCountMode('add');
                    setCountToAdd(1);
                }
                setIsCountModalOpen(true);
                barcodeInputRef.current?.focus();
                return;
            }

            setIsLoading(true);
            try {
                // Try exact barcode lookup first (product_barcodes table), then
                // fall back to code/name search so SKU entry still works.
                let results = await searchProductByBarcode(scanned);
                if (!results || results.length === 0) {
                    results = await searchExactProducts(scanned);
                }
                if (results && results.length > 0) {
                    const product = normalizeSelectorProduct(results[0]);
                    // If the scanned product is batch-enabled, add the item with 0 count
                    // and pop the count modal so the user can enter batches manually.
                    // A naked product barcode can't tell us which physical batch the unit
                    // belongs to, so we never auto-increment for batched items.
                    const isTracked = !!(product.batchEnabled || product.expiryEnabled);
                    if (isTracked) {
                        const created = await handleSelectProduct(product, 0);
                        const newItem = created || (selectedSession?.items || []).find(
                            i => String(i.productId) === String(product.id)
                        );
                        if (newItem) {
                            setSelectedItemForCount(mapStockTakeItem(newItem));
                            setCountMode('set');
                            setCountToAdd(newItem.countedQty != null ? newItem.countedQty : 0);
                            setIsCountModalOpen(true);
                        }
                    } else {
                        await handleSelectProduct(product, 1);
                    }
                    setBarcodeInput('');
                    setScanFlash(true);
                    setTimeout(() => setScanFlash(false), 300);
                } else {
                    showNotif('warning', 'Not Found', 'Product not found');
                }
            } catch (error) {
                console.error("Barcode search failed:", error);
                showNotif('error', 'Barcode Error', error?.response?.data?.message || 'Failed to add product in the session.');
            } finally {
                setIsLoading(false);
                barcodeInputRef.current?.focus();
            }
        }
    };



    const handleActionClick = async (session) => {
        setIsLoading(true);
        try {
            const [detail, bins] = await Promise.all([
                getStockTakeSession(session.sessionId),
                getWarehouseBins(session.warehouseId).catch(() => [])
            ]);
            const binList = Array.isArray(bins) ? bins : [];
            setWarehouseBins(binList);
            if (!selectedScanBinId && binList.length > 0) setSelectedScanBinId(binList[0].id);
            const sessionTimestamps = mapSessionTimestamps(detail);
            const mapped = {
                ...detail,
                id: detail.sessionId,
                dbId: detail.id,
                ...sessionTimestamps,
                status: detail.status === 'IN_PROGRESS' ? 'In Progress' :
                    detail.status === 'PENDING_APPROVAL' ? 'Pending Approval' :
                        detail.status === 'COMPLETED' ? 'Completed' : detail.status,
                // BB-014: Also map warehouseName for display in session view header
                warehouse: detail.warehouseName || detail.warehouse || '',
                items: detail.items.map(item => ({
                    ...item,
                    // BB-010: Ensure barcode is populated
                    barcode: item.barcode || item.product?.barcode || '',
                    impact: item.varianceValue ? `${item.varianceValue > 0 ? '+' : ''}AED ${Math.abs(item.varianceValue).toFixed(2)}` : null,
                    status: item.status.charAt(0) + item.status.slice(1).toLowerCase()
                }))
            };
            setSelectedSession(mapped);
            refreshCoverage(mapped);
            setLastScannedItem(null);
            setLastScannedAt(null);
            if (mapped.status === 'Pending Approval') {
                setIsReviewModalOpen(true);
            } else {
                setViewMode('session');
            }
        } catch (error) {
            console.error("Error loading session detail:", error);
            showNotif('error', 'Error', 'Failed to load session details.');
        } finally {
            setIsLoading(false);
        }
    };

    const handleDeleteSession = (session) => {
        if (session.status === 'Completed') return;
        setSessionToDelete(session);
        setIsDeleteModalOpen(true);
    };

    const confirmDeleteSession = async () => {
        if (!sessionToDelete) return;
        setIsLoading(true);
        setIsDeleteModalOpen(false);
        try {
            await deleteStockTakeSession(sessionToDelete.sessionId || sessionToDelete.id);
            await fetchSessions();
        } catch (error) {
            console.error("Error deleting session:", error);
        } finally {
            setIsLoading(false);
            setSessionToDelete(null);
        }
    };

    const handleViewOnlyClick = async (session) => {
        setIsLoading(true);
        try {
            const detail = await getStockTakeSession(session.sessionId || session.id);
            const sessionTimestamps = mapSessionTimestamps(detail);
            const mapped = {
                ...detail,
                id: detail.sessionId,
                dbId: detail.id,
                warehouse: detail.warehouseName || detail.warehouse || '',
                ...sessionTimestamps,
                status: 'View Only', // Force read-only
                items: detail.items.map(item => ({
                    ...item,
                    barcode: item.barcode || item.product?.barcode || '',
                    impact: item.varianceValue ? `${item.varianceValue > 0 ? '+' : ''}AED ${Math.abs(item.varianceValue).toFixed(2)}` : null,
                    status: item.status.charAt(0) + item.status.slice(1).toLowerCase()
                }))
            };
            setSelectedSession(mapped);
            setLastScannedItem(null);
            setLastScannedAt(null);
            setViewMode('session');
        } catch (error) {
            console.error("Error loading session detail:", error);
            showNotif('error', 'Error', 'Failed to load session details.');
        } finally {
            setIsLoading(false);
        }
    };

    return (
        <div className="min-h-screen bg-[#F7F7FA] p-4 md:p-6 font-sans text-slate-900 overflow-x-hidden">
            {viewMode === 'list' && (
                <ListView
                    activeTab={activeTab}
                    setActiveTab={setActiveTab}
                    allSessions={allSessions}
                    sessionsLoading={sessionsLoading}
                    searchTerm={searchTerm}
                    setSearchTerm={setSearchTerm}
                    setIsCreateModalOpen={setIsCreateModalOpen}
                    handleActionClick={handleActionClick}
                    handleViewOnlyClick={handleViewOnlyClick}
                    handleDeleteSession={handleDeleteSession}
                    ChevronRight={ChevronRight}
                    Plus={Plus}
                    Download={Download}
                    Search={Search}
                    ClipboardList={ClipboardList}
                    Eye={Eye}
                    Filter={Filter}
                    Trash2={Trash2}
                    getStatusStyle={getStatusStyle}
                />
            )}
            {viewMode === 'session' && (
                <SessionView
                    selectedSession={selectedSession}
                    refreshSelectedSession={refreshSelectedSession}
                    handleSaveDraft={handleSaveDraft}
                    setIsReviewModalOpen={setIsReviewModalOpen}
                    setViewMode={setViewMode}
                    barcodeInput={barcodeInput}
                    setBarcodeInput={setBarcodeInput}
                    handleBarcodeKeyDown={handleBarcodeKeyDown}
                    setIsProductSelectorOpen={setIsProductSelectorOpen}
                    setIsCsvModalOpen={setIsCsvModalOpen}
                    handleCountChange={handleCountChange}
                    handleDeleteItem={handleDeleteItem}
                    handleSelectProduct={handleSelectProduct}
                    handleUndoLast={handleUndoLast}
                    canUndo={undoHistory.length > 0}
                    lastSaved={lastSaved}
                    barcodeInputRef={barcodeInputRef}
                    scanFlash={scanFlash}
                    handleSubmitApproval={handleSubmitApproval}
                    lastScannedItem={lastScannedItem}
                    lastScannedAt={lastScannedAt}
                    warehouseBins={warehouseBins}
                    handleBinChange={handleBinChange}
                    stockTakeCoverage={stockTakeCoverage}
                    selectedScanBinId={selectedScanBinId}
                    setSelectedScanBinId={setSelectedScanBinId}
                    setCoverageProduct={setCoverageProduct}
                    handleResolveUnknownScan={handleResolveUnknownScan}
                    isCountModalOpen={isCountModalOpen}
                    setIsCountModalOpen={setIsCountModalOpen}
                    selectedItemForCount={selectedItemForCount}
                    setSelectedItemForCount={setSelectedItemForCount}
                    countToAdd={countToAdd}
                    setCountToAdd={setCountToAdd}
                    countMode={countMode}
                    setCountMode={setCountMode}
                    ChevronRight={ChevronRight}
                    Undo2={Undo2}
                    Save={Save}
                    ClipboardList={ClipboardList}
                    Barcode={Barcode}
                    Keyboard={Keyboard}
                    Search={Search}
                    Filter={Filter}
                    FileDown={FileDown}
                    ImageIcon={ImageIcon}
                    Trash2={Trash2}
                    PackageSearch={PackageSearch}
                    Package={Package}
                    RefreshCw={RefreshCw}
                    CheckSquare={CheckSquare}
                    MousePointer2={MousePointer2}
                    setIsBulkBinModalOpen={setIsBulkBinModalOpen}
                    getStatusStyle={getStatusStyle}
                    binCapacityViolations={binCapacityViolations}
                    isItemDeleting={isItemDeleting}
                    showNotif={showNotif}
                />
            )}

            <ProductSelector
                isOpen={isProductSelectorOpen}
                onClose={() => setIsProductSelectorOpen(false)}
                onSelect={handleProductSelectorSelect}
                title="Add Items to Stock Take Session"
                actionLabel="Add to Session"
                customFetchFn={stockTakeProductsFn}
            />

            {coverageProduct && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm animate-in fade-in duration-200">
                    <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl overflow-hidden border border-slate-200">
                        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
                            <div>
                                <h2 className="text-base font-bold text-slate-800">Product Coverage</h2>
                                <p className="text-xs text-slate-500">{coverageProduct.productName || coverageProduct.item?.productName}</p>
                            </div>
                            <button
                                onClick={() => setCoverageProduct(null)}
                                className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-full transition-colors"
                            >
                                <X className="h-4 w-4" />
                            </button>
                        </div>
                        <div className="p-5 space-y-4 max-h-[72vh] overflow-y-auto">
                            <div className="grid grid-cols-3 gap-3">
                                <div className="rounded-xl border border-slate-200 p-3">
                                    <p className="text-[10px] font-bold text-slate-400 uppercase">Expected Qty</p>
                                    <p className="text-xl font-black text-slate-900">{coverageProduct.expectedQty || 0}</p>
                                </div>
                                <div className="rounded-xl border border-emerald-200 p-3">
                                    <p className="text-[10px] font-bold text-emerald-600 uppercase">Scanned Qty</p>
                                    <p className="text-xl font-black text-emerald-700">{coverageProduct.scannedQty || 0}</p>
                                </div>
                                <div className="rounded-xl border border-red-200 p-3">
                                    <p className="text-[10px] font-bold text-red-500 uppercase">Missing Qty</p>
                                    <p className="text-xl font-black text-red-600">{coverageProduct.missingQty || 0}</p>
                                </div>
                            </div>

                            <div>
                                <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wide mb-2">Missing OS Barcodes</p>
                                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 max-h-48 overflow-y-auto">
                                    {(coverageProduct.missingBarcodes || []).length > 0 ? (
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                            {coverageProduct.missingBarcodes.map(code => (
                                                <span key={code} className="text-[10px] font-mono font-bold text-slate-700 bg-white border border-slate-200 rounded px-2 py-1 break-all">{code}</span>
                                            ))}
                                        </div>
                                    ) : (
                                        <p className="text-xs font-semibold text-slate-400">No missing unit barcodes.</p>
                                    )}
                                </div>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div>
                                    <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wide mb-2">Wrong-Bin Scans</p>
                                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 min-h-24">
                                        {(coverageProduct.wrongBinScans || []).length > 0 ? coverageProduct.wrongBinScans.map(scan => (
                                            <p key={`${scan.barcode}-${scan.scannedAt}`} className="text-[10px] font-mono font-bold text-slate-700 mb-1">
                                                {scan.barcode} | {scan.expectedBinCode || '-'} to {scan.scannedBinCode || '-'}
                                            </p>
                                        )) : <p className="text-xs font-semibold text-slate-400">None</p>}
                                    </div>
                                </div>
                                <div>
                                    <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wide mb-2">Duplicate Scans</p>
                                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 min-h-24">
                                        {(coverageProduct.duplicateScans || []).length > 0 ? coverageProduct.duplicateScans.map(scan => (
                                            <p key={`${scan.id}-${scan.barcode}`} className="text-[10px] font-mono font-bold text-slate-700 mb-1">{scan.barcode}</p>
                                        )) : <p className="text-xs font-semibold text-slate-400">None</p>}
                                    </div>
                                </div>
                            </div>
                        </div>
                        <div className="px-5 py-4 border-t border-slate-100 flex justify-end bg-slate-50">
                            <button
                                onClick={() => setCoverageProduct(null)}
                                className="px-5 py-2 text-xs font-bold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors shadow-sm"
                            >
                                Close
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Delete Session Confirmation Modal */}
            {isDeleteModalOpen && sessionToDelete && (
                <div className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-[2px] animate-in fade-in duration-150">
                    <div className="bg-white rounded-xl shadow-2xl w-full max-w-sm animate-in zoom-in-95 duration-150 border border-slate-200">
                        <div className="p-6">
                            <div className="flex items-start gap-4">
                                <div className="w-10 h-10 rounded-full bg-red-50 border border-red-100 flex items-center justify-center shrink-0">
                                    <Trash2 className="h-5 w-5 text-red-500" />
                                </div>
                                <div className="flex-1 min-w-0">
                                    <h3 className="text-sm font-bold text-slate-800 mb-1">Delete Session</h3>
                                    <p className="text-sm text-slate-600">
                                        Are you sure you want to delete session{' '}
                                        <span className="font-mono font-bold text-slate-800">{sessionToDelete.id || sessionToDelete.sessionId}</span>?
                                    </p>
                                    <p className="text-xs text-red-500 font-medium mt-2">This action cannot be fully undone.</p>
                                </div>
                            </div>
                        </div>
                        <div className="px-6 pb-5 flex items-center justify-end gap-3">
                            <button
                                onClick={() => { setIsDeleteModalOpen(false); setSessionToDelete(null); }}
                                className="px-4 py-2 text-xs font-semibold text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors"
                            >
                                Cancel
                            </button>
                            <button
                                onClick={confirmDeleteSession}
                                className="px-4 py-2 text-xs font-bold text-white bg-red-500 hover:bg-red-600 rounded-lg transition-colors shadow-sm"
                            >
                                Delete Session
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Create New Session Modal */}
            {isCreateModalOpen && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/10 backdrop-blur-[2px] animate-in fade-in duration-200">
                    <div className="bg-white rounded-xl shadow-2xl w-full max-w-md animate-in zoom-in-95 duration-200 border border-slate-200 relative">
                        {/* Modal Header */}
                        <div className="px-6 py-4 flex items-center justify-between border-b border-slate-50 bg-slate-50/50 rounded-t-xl">
                            <div>
                                <h3 className="text-[15px] font-bold text-slate-900">Create New Stock Take Session</h3>
                                <p className="text-[11px] text-slate-500 font-medium">Configure stock counting parameters and start a new session</p>
                            </div>
                            <button
                                onClick={() => { setIsCreateModalOpen(false); setIsTypeDropdownOpen(false); setIsCountTypeDropdownOpen(false); }}
                                className="p-1 hover:bg-slate-100 rounded-md text-slate-400 transition-colors"
                            >
                                <X className="h-4 w-4" />
                            </button>
                        </div>

                        {/* Modal Body */}
                        <div className="p-6 space-y-5">
                            {/* Warehouse Field */}
                            <div className="space-y-1.5">
                                <label className="text-[11px] font-bold text-slate-600">
                                    Warehouse <span className="text-red-500">*</span>
                                </label>
                                <div className="relative">
                                    <select
                                        value={selectedWarehouse}
                                        onChange={(e) => setSelectedWarehouse(e.target.value)}
                                        className="w-full h-10 px-3 bg-white border border-slate-200 rounded-lg text-xs outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-400 transition-all font-medium appearance-none"
                                    >
                                        {warehousesList.length > 0 ? (
                                            warehousesList.map((wh) => (
                                                <option key={wh.id} value={wh.name}>{wh.name}</option>
                                            ))
                                        ) : (
                                            <option>No warehouses available</option>
                                        )}
                                    </select>
                                    <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
                                </div>
                                {createWarehouseHasNoBins && (
                                    <div className="flex items-start gap-2 p-2.5 bg-amber-50 border border-amber-200 rounded-lg">
                                        <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0 mt-0.5" />
                                        <div className="space-y-1.5">
                                            <p className="text-[11px] font-bold text-amber-800">This warehouse has no bins yet.</p>
                                            <p className="text-[10px] text-amber-700 leading-relaxed">
                                                Counted items must be assigned to a bin before a stock take can be counted or
                                                submitted for approval. Create at least one bin for this warehouse first.
                                            </p>
                                            <button
                                                type="button"
                                                onClick={() => { setIsCreateModalOpen(false); navigate('/inventory/warehouses'); }}
                                                className="text-[10px] font-bold text-amber-900 underline underline-offset-2 hover:text-amber-700"
                                            >
                                                Go to Warehouses &amp; Storages
                                            </button>
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* Stock Take Type (Custom Dropdown) */}
                            <div className="space-y-1.5">
                                <label className="text-[11px] font-bold text-slate-600">
                                    Stock Take Type <span className="text-red-500">*</span>
                                </label>
                                <div className="relative">
                                    <button
                                        onClick={() => {
                                            setIsTypeDropdownOpen(!isTypeDropdownOpen);
                                            setIsCountTypeDropdownOpen(false);
                                        }}
                                        className="w-full h-auto min-h-[40px] px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs flex items-center justify-between outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-400 transition-all font-medium"
                                    >
                                        <div className="text-left">
                                            <div className="font-bold text-slate-800">{selectedType}</div>
                                            <div className="text-[10px] text-slate-400 mt-0.5">
                                                {selectedType === 'Opening Inventory'
                                                    ? 'Initial stock when starting systematic inventory (Once per warehouse)'
                                                    : 'Regular stock counts (Can be done frequently)'}
                                            </div>
                                        </div>
                                        <ChevronDown className={`h-4 w-4 text-slate-400 transition-transform ${isTypeDropdownOpen ? 'rotate-180' : ''}`} />
                                    </button>

                                    {isTypeDropdownOpen && (
                                        <div className="absolute top-full left-0 right-0 mt-1 bg-white border border-slate-200 rounded-lg shadow-xl z-[150] overflow-hidden animate-in slide-in-from-top-2 duration-200">
                                            <div
                                                onClick={() => { setSelectedType('Opening Inventory'); setIsTypeDropdownOpen(false); }}
                                                className={`p-3 cursor-pointer hover:bg-slate-50 transition-colors ${selectedType === 'Opening Inventory' ? 'bg-slate-50' : ''}`}
                                            >
                                                <div className="font-bold text-slate-800 text-[11px]">Opening Inventory</div>
                                                <p className="text-[10px] text-slate-400 mt-0.5">Initial stock when starting systematic inventory (Once per warehouse)</p>
                                            </div>
                                            <div
                                                onClick={() => { setSelectedType('Inventory Counting'); setIsTypeDropdownOpen(false); }}
                                                className={`p-3 cursor-pointer border-t border-slate-100 hover:bg-slate-50 transition-colors ${selectedType === 'Inventory Counting' ? 'bg-slate-50' : ''}`}
                                            >
                                                <div className="font-bold text-slate-800 text-[11px]">Inventory Counting</div>
                                                <p className="text-[10px] text-slate-400 mt-0.5">Regular stock counts (Can be done frequently)</p>
                                            </div>
                                        </div>
                                    )}
                                </div>

                                {/* Conditional Warning for Opening Inventory */}
                                {selectedType === 'Opening Inventory' && (
                                    <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 flex gap-3 animate-in fade-in slide-in-from-top-1 duration-300">
                                        <AlertCircle className="h-4 w-4 text-amber-500 shrink-0 mt-0.5" />
                                        <div>
                                            <p className="text-[10px] text-amber-900 leading-normal">
                                                <span className="font-bold">Important:</span> Opening Inventory can only be performed once per warehouse. This represents your initial stock when starting to use systematic inventory management.
                                            </p>
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* Count Type (Custom Dropdown) */}
                            <div className="space-y-1.5">
                                <label className="text-[11px] font-bold text-slate-600">
                                    Count Type
                                </label>
                                <div className="relative">
                                    <button
                                        onClick={() => {
                                            setIsCountTypeDropdownOpen(!isCountTypeDropdownOpen);
                                            setIsTypeDropdownOpen(false);
                                        }}
                                        className="w-full h-10 px-3 bg-white border border-slate-200 rounded-lg text-xs flex items-center justify-between outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-400 transition-all font-medium"
                                    >
                                        <span>{selectedCountType}</span>
                                        <ChevronDown className={`h-4 w-4 text-slate-400 transition-transform ${isCountTypeDropdownOpen ? 'rotate-180' : ''}`} />
                                    </button>

                                    {isCountTypeDropdownOpen && (
                                        <div className="absolute top-full left-0 right-0 mt-1 bg-white border border-slate-200 rounded-lg shadow-xl z-[150] overflow-hidden animate-in slide-in-from-top-2 duration-200">
                                            {[
                                                'Full Stock Take (All Items)',
                                                'Cycle Count (Scheduled)',
                                                'Selected Categories',
                                                'Selected Brands',
                                                'Selected Products'
                                            ].map((option) => (
                                                <div
                                                    key={option}
                                                    onClick={() => { setSelectedCountType(option); setIsCountTypeDropdownOpen(false); }}
                                                    className={`px-3 py-2.5 cursor-pointer text-[11px] font-medium transition-colors flex items-center justify-between
                                                        ${selectedCountType === option ? 'bg-[#EF4444] text-white' : 'text-slate-700 hover:bg-slate-50'}`}
                                                >
                                                    <span>{option}</span>
                                                    {selectedCountType === option && <Check className="h-3.5 w-3.5 text-white" />}
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            </div>

                            {/* BB-015: Show category or brand selector when applicable */}
                            {selectedCountType === 'Selected Categories' && (
                                <div>
                                    <label className="block text-[11px] font-semibold text-slate-500 mb-1.5">Select Categories</label>
                                    <div className="max-h-32 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
                                        {departmentsList.map(dept => (
                                            <label key={dept.id} className="flex items-center gap-2 px-3 py-1.5 hover:bg-slate-50 cursor-pointer">
                                                <input
                                                    type="checkbox"
                                                    checked={selectedCategoryIds.includes(dept.id)}
                                                    onChange={e => setSelectedCategoryIds(prev =>
                                                        e.target.checked ? [...prev, dept.id] : prev.filter(id => id !== dept.id)
                                                    )}
                                                    className="rounded text-amber-500"
                                                />
                                                <span className="text-xs text-slate-700">{dept.name}</span>
                                            </label>
                                        ))}
                                        {departmentsList.length === 0 && <p className="text-xs text-slate-400 px-3 py-2">No categories found</p>}
                                    </div>
                                </div>
                            )}

                            {selectedCountType === 'Selected Brands' && (
                                <div>
                                    <label className="block text-[11px] font-semibold text-slate-500 mb-1.5">Select Brands</label>
                                    <div className="max-h-32 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
                                        {brandsList.map(brand => (
                                            <label key={brand.id} className="flex items-center gap-2 px-3 py-1.5 hover:bg-slate-50 cursor-pointer">
                                                <input
                                                    type="checkbox"
                                                    checked={selectedBrandIds.includes(brand.id)}
                                                    onChange={e => setSelectedBrandIds(prev =>
                                                        e.target.checked ? [...prev, brand.id] : prev.filter(id => id !== brand.id)
                                                    )}
                                                    className="rounded text-amber-500"
                                                />
                                                <span className="text-xs text-slate-700">{brand.name}</span>
                                            </label>
                                        ))}
                                        {brandsList.length === 0 && <p className="text-xs text-slate-400 px-3 py-2">No brands found</p>}
                                    </div>
                                </div>
                            )}
                        </div>

                        {/* Modal Footer */}
                        <div className="px-6 py-4 flex items-center justify-end gap-2 bg-slate-50/30 rounded-b-xl">
                            <button
                                onClick={() => { setIsCreateModalOpen(false); setIsTypeDropdownOpen(false); setIsCountTypeDropdownOpen(false); }}
                                className="px-4 py-2 text-xs font-semibold text-slate-500 hover:bg-slate-100 rounded-lg transition-all"
                            >
                                Cancel
                            </button>
                            <button
                                onClick={handleStartSession}
                                disabled={isLoading || createWarehouseHasNoBins}
                                title={createWarehouseHasNoBins ? 'Create a bin for this warehouse before starting a stock take' : undefined}
                                className="flex items-center gap-2 h-10 px-6 text-xs font-semibold text-slate-900 bg-[#F5C742] rounded-lg hover:bg-amber-400 disabled:opacity-50 disabled:cursor-not-allowed transition-all shadow-sm"
                            >
                                {isLoading ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : null}
                                Start Session
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Review Modal */}
            {isReviewModalOpen && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm animate-in fade-in duration-200">
                    <div className="bg-white rounded-xl shadow-2xl w-full max-w-2xl overflow-hidden animate-in zoom-in-95 duration-200 border border-slate-200 flex flex-col max-h-[90vh]">
                        {/* Modal Header */}
                        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 shrink-0">
                            <h3 className="text-lg font-bold text-slate-900">Review & Approve Stock Take</h3>
                            <button
                                onClick={() => setIsReviewModalOpen(false)}
                                className="p-1 hover:bg-slate-100 rounded-md text-slate-400 transition-colors"
                            >
                                <X className="h-5 w-5" />
                            </button>
                        </div>

                        {/* Modal Body */}
                        <div className="p-6 overflow-y-auto space-y-6">
                            {/* Warning banner when no items have been counted */}
                            {(() => {
                                const countedItems = selectedSession?.items?.filter(i => i.countedQty != null) || [];
                                const totalItems = selectedSession?.items?.length || 0;
                                if (countedItems.length === 0) {
                                    return (
                                        <div className="p-4 bg-red-50 rounded-xl border border-red-200 flex gap-3">
                                            <AlertTriangle className="h-5 w-5 text-red-500 shrink-0 mt-0.5" />
                                            <div>
                                                <p className="text-xs font-bold text-red-700 mb-1">No Items Counted</p>
                                                <p className="text-[11px] text-red-600 leading-relaxed">
                                                    None of the {totalItems} item{totalItems !== 1 ? 's' : ''} in this session have been counted yet.
                                                    Approving now will <strong>not update any stock levels</strong>. Go back and count items before approving.
                                                </p>
                                            </div>
                                        </div>
                                    );
                                }
                                if (countedItems.length < totalItems) {
                                    return (
                                        <div className="p-4 bg-amber-50 rounded-xl border border-amber-200 flex gap-3">
                                            <AlertTriangle className="h-5 w-5 text-amber-500 shrink-0 mt-0.5" />
                                            <div>
                                                <p className="text-xs font-bold text-amber-700 mb-1">Partial Count — {totalItems - countedItems.length} item{totalItems - countedItems.length !== 1 ? 's' : ''} not yet counted</p>
                                                <p className="text-[11px] text-amber-600 leading-relaxed">
                                                    Only <strong>{countedItems.length} of {totalItems}</strong> items have been counted.
                                                    Uncounted items will be skipped and their stock levels will not change.
                                                </p>
                                            </div>
                                        </div>
                                    );
                                }
                                return null;
                            })()}

                            <div className="grid grid-cols-3 gap-4">
                                <div className="bg-slate-50 p-4 rounded-xl border border-slate-100">
                                    <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">Total Items</p>
                                    <p className="text-xl font-black text-slate-900">{selectedSession?.items?.length || 0}</p>
                                </div>
                                <div className="bg-slate-50 p-4 rounded-xl border border-slate-100">
                                    <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">Counted</p>
                                    <p className="text-xl font-black text-emerald-600">
                                        {selectedSession?.items?.filter(i => i.countedQty != null).length || 0}
                                    </p>
                                </div>
                                <div className="bg-slate-50 p-4 rounded-xl border border-slate-100">
                                    <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">Net Variance</p>
                                    <p className="text-xl font-black text-amber-600">
                                        {/* Only sum counted items — uncounted items carry a -systemQty placeholder */}
                                        {selectedSession?.items?.filter(i => i.countedQty != null).reduce((s, i) => s + (i.variance || 0), 0)}
                                    </p>
                                </div>
                            </div>

                            {/* Detailed Variances List */}
                            <div className="border border-slate-200 rounded-xl overflow-hidden shadow-sm">
                                <div className="bg-slate-50 border-b border-slate-200 px-4 py-2 flex items-center gap-2">
                                    <ClipboardList className="h-4 w-4 text-slate-500" />
                                    <h4 className="text-[11px] font-bold text-slate-700 uppercase tracking-widest">Variance Details</h4>
                                </div>
                                <div className="max-h-[250px] overflow-y-auto bg-white">
                                    <table className="bb-nowrap-table w-full text-left">
                                        <thead className="sticky top-0 bg-white shadow-sm ring-1 ring-slate-100 z-10">
                                            <tr>
                                                <th className="px-4 py-2 text-[10px] font-bold text-slate-500 uppercase tracking-widest">Product</th>
                                                <th className="px-4 py-2 text-[10px] font-bold text-slate-500 uppercase tracking-widest text-center">System Qty</th>
                                                <th className="px-4 py-2 text-[10px] font-bold text-slate-500 uppercase tracking-widest text-center">Counted</th>
                                                <th className="px-4 py-2 text-[10px] font-bold text-slate-500 uppercase tracking-widest text-center">Variance</th>
                                                <th className="px-4 py-2 text-[10px] font-bold text-slate-500 uppercase tracking-widest text-right">Value Impact</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-100">
                                            {reviewVarianceItems.length > 0 ? (
                                                reviewVarianceItems.slice(currentReviewPage * ITEM_PAGE_SIZE, (currentReviewPage + 1) * ITEM_PAGE_SIZE).map((item, idx) => (
                                                    <tr key={item.id ?? idx} className="hover:bg-slate-50 transition-colors">
                                                        <td className="px-4 py-3">
                                                            <div className="text-[11px] font-bold text-slate-900 truncate max-w-[200px]">{item.productName || item.name}</div>
                                                            <div className="text-[9px] font-mono text-slate-500 mt-0.5">{item.sku}</div>
                                                        </td>
                                                        <td className="px-4 py-3 text-center text-xs font-bold text-slate-600">{item.systemQty}</td>
                                                        <td className="px-4 py-3 text-center text-xs font-bold text-slate-900">{item.countedQty}</td>
                                                        <td className={`px-4 py-3 text-center text-xs font-black ${item.variance > 0 ? 'text-blue-600' : 'text-red-500'}`}>
                                                            {item.variance > 0 ? `+${item.variance}` : item.variance}
                                                        </td>
                                                        <td className="px-4 py-3 text-right text-xs font-bold text-slate-600"><ImpactAmount value={item.impact || item.varianceValue} /></td>
                                                    </tr>
                                                ))
                                            ) : (
                                                <tr>
                                                    <td colSpan="5" className="px-4 py-6 text-center text-xs font-medium text-slate-400">
                                                        No variances found. All counted items match system quantities! ✨
                                                    </td>
                                                </tr>
                                            )}
                                        </tbody>
                                    </table>
                                </div>
                                {reviewVarianceItems.length > ITEM_PAGE_SIZE && (
                                    <PaginationFooter
                                        page={currentReviewPage}
                                        size={ITEM_PAGE_SIZE}
                                        totalElements={reviewVarianceItems.length}
                                        totalPages={reviewTotalPages}
                                        onPageChange={setReviewPage}
                                    />
                                )}
                            </div>

                            <div className="space-y-3">
                                <div className="flex justify-between items-center py-2 border-b border-slate-50">
                                    <span className="text-xs font-bold text-slate-500 uppercase tracking-tight">Financial Impact</span>
                                    <span className="text-sm font-black text-slate-900">
                                        <CurrencyAmount value={selectedSession?.items?.reduce((sum, item) => sum + parseImpactAmount(item.impact || item.varianceValue), 0) || 0} />
                                    </span>
                                </div>
                                <div className="flex justify-between items-center py-2 border-b border-slate-50">
                                    <span className="text-xs font-bold text-slate-500 uppercase tracking-tight">Warehouse</span>
                                    <span className="text-sm font-bold text-slate-900">{selectedSession?.warehouse}</span>
                                </div>
                            </div>

                            <div className="p-4 bg-amber-50 rounded-xl border border-amber-100 flex gap-3">
                                <AlertTriangle className="h-5 w-5 text-amber-500 shrink-0" />
                                <p className="text-[11px] text-amber-700 leading-relaxed">
                                    Approving this session will <strong>atomically update</strong> the inventory levels for {selectedSession?.warehouse}. This action is logged for the audit trail and cannot be undone.
                                </p>
                            </div>

                            {/* Bin capacity violation banner — blocks approval */}
                            {binCapacityViolations.length > 0 && (
                                <div className="p-4 bg-red-50 rounded-xl border border-red-300 flex gap-3">
                                    <AlertTriangle className="h-5 w-5 text-red-500 shrink-0 mt-0.5" />
                                    <div>
                                        <p className="text-xs font-bold text-red-700 mb-1">Bin Capacity Exceeded — Approval Blocked</p>
                                        <p className="text-[11px] text-red-600 leading-relaxed mb-2">
                                            The following items exceed their bin&apos;s physical capacity. Edit the counted quantities before approving.
                                        </p>
                                        {/* Group by bin so we show one line per bin, not one per item */}
                                        <ul className="space-y-1">
                                            {Object.values(
                                                binCapacityViolations.reduce((acc, v) => {
                                                    if (!acc[v.binCode]) acc[v.binCode] = { binCode: v.binCode, capacity: v.capacity, binTotal: v.binTotal, products: [] };
                                                    acc[v.binCode].products.push(v.productName);
                                                    return acc;
                                                }, {})
                                            ).map((group, i) => (
                                                <li key={i} className="text-[11px] text-red-700 font-semibold">
                                                    • Bin <strong>{group.binCode}</strong>: total <strong>{group.binTotal}</strong> / max <strong>{group.capacity}</strong>
                                                    <span className="font-normal text-red-600"> ({group.products.join(', ')})</span>
                                                </li>
                                            ))}
                                        </ul>
                                    </div>
                                </div>
                            )}
                        </div>

                        {/* Modal Footer */}
                        <div className="flex items-center justify-end gap-3 px-6 py-4 bg-slate-50/50 border-t border-slate-100 shrink-0">
                            {isApproving && (
                                <span className="mr-auto text-[11px] text-slate-500 animate-in fade-in duration-300">
                                    Posting stock - large counts can take a minute or two. Please keep this open.
                                </span>
                            )}
                            <button
                                onClick={() => setIsReviewModalOpen(false)}
                                disabled={isApproving}
                                className="px-5 py-2 text-xs font-bold text-slate-500 hover:bg-slate-200 rounded-lg transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                                Cancel
                            </button>
                            <button
                                onClick={handleRejectSession}
                                disabled={isApproving}
                                className="flex items-center gap-2 px-5 py-2 text-xs font-bold text-red-600 bg-white border border-red-200 rounded-lg hover:bg-red-50 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                                <XCircle className="h-4 w-4" /> Reject Session
                            </button>
                            <button
                                onClick={handleApproveSession}
                                disabled={isApproving || !selectedSession?.items?.some(i => i.countedQty != null) || binCapacityViolations.length > 0}
                                className="flex items-center gap-2 px-6 py-2 text-xs font-bold text-white bg-[#10B981] rounded-lg hover:bg-emerald-600 transition-all shadow-md shadow-emerald-200 disabled:opacity-40 disabled:cursor-not-allowed disabled:shadow-none"
                            >
                                {isApproving
                                    ? <><RefreshCw className="h-4 w-4 animate-spin" /> Approving...</>
                                    : <><Check className="h-4 w-4" /> Approve & Update Stock</>}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Unified Notification / Confirm Modal */}
            {notifModal && (
                <div className="fixed inset-0 z-[300] flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-[2px] animate-in fade-in duration-150">
                    <div className="bg-white rounded-xl shadow-2xl w-full max-w-sm animate-in zoom-in-95 duration-150 border border-slate-200">
                        <div className="p-6">
                            <div className="flex items-start gap-4">
                                <div className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 border
                                    ${notifModal.type === 'error'   ? 'bg-red-50 border-red-100'    :
                                      notifModal.type === 'warning' ? 'bg-amber-50 border-amber-100' :
                                      notifModal.type === 'success' ? 'bg-emerald-50 border-emerald-100' :
                                      notifModal.type === 'confirm' ? 'bg-red-50 border-red-100'    :
                                                                      'bg-blue-50 border-blue-100'}`}>
                                    {notifModal.type === 'error'   && <AlertCircle className="h-5 w-5 text-red-500" />}
                                    {notifModal.type === 'warning' && <AlertTriangle className="h-5 w-5 text-amber-500" />}
                                    {notifModal.type === 'success' && <CheckCircle2 className="h-5 w-5 text-emerald-500" />}
                                    {notifModal.type === 'confirm' && <Trash2 className="h-5 w-5 text-red-500" />}
                                    {notifModal.type === 'info'    && <Info className="h-5 w-5 text-blue-500" />}
                                </div>
                                <div className="flex-1 min-w-0">
                                    <h3 className="text-sm font-bold text-slate-800 mb-1">{notifModal.title}</h3>
                                    <p className="text-sm text-slate-600 leading-relaxed">{notifModal.message}</p>
                                </div>
                            </div>
                        </div>
                        <div className="px-6 pb-5 flex items-center justify-end gap-3">
                            {notifModal.type === 'confirm' ? (
                                <>
                                    <button
                                        onClick={notifModal.onCancel || (() => setNotifModal(null))}
                                        className="px-4 py-2 text-xs font-semibold text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors"
                                    >
                                        {notifModal.cancelLabel || 'Cancel'}
                                    </button>
                                    <button
                                        onClick={notifModal.onConfirm}
                                        className={`px-4 py-2 text-xs font-bold rounded-lg transition-colors shadow-sm ${notifModal.confirmClass || 'bg-red-500 hover:bg-red-600 text-white'}`}
                                    >
                                        {notifModal.confirmLabel || 'Confirm'}
                                    </button>
                                </>
                            ) : (
                                <button
                                    onClick={() => setNotifModal(null)}
                                    className="px-5 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
                                >
                                    OK
                                </button>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* CSV Import Modal */}
            {isCsvModalOpen && (
                <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-slate-900/10 backdrop-blur-[2px] animate-in fade-in duration-200">
                    <div className="bg-white rounded-xl shadow-2xl w-full max-w-sm animate-in zoom-in-95 duration-200 border border-slate-200 p-6">
                        <div className="flex items-center justify-between mb-4">
                            <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wider">Import Stock Data</h3>
                            <button onClick={() => setIsCsvModalOpen(false)} className="text-slate-400 hover:text-slate-600"><X className="h-4 w-4" /></button>
                        </div>
                        <div className="space-y-4">
                            <div className="p-8 border-2 border-dashed border-slate-200 rounded-xl bg-slate-50 flex flex-col items-center justify-center gap-3">
                                <FileDown className="h-8 w-8 text-slate-300" />
                                <div className="text-center">
                                    <p className="text-[11px] font-bold text-slate-600">Select CSV File</p>
                                    <p className="text-[9px] text-slate-400 mt-0.5">Format: SKU, Counted_Qty</p>
                                </div>
                                <input type="file" accept=".csv" onChange={handleCsvUpload} className="hidden" id="csv-upload" />
                                <label htmlFor="csv-upload" className="px-4 py-1.5 bg-white border border-slate-200 rounded-lg text-[10px] font-bold text-slate-700 cursor-pointer shadow-sm hover:bg-slate-50 transition-all">
                                    Browse Files
                                </label>
                                {csvFile && <p className="text-[10px] font-bold text-amber-600 truncate max-w-full italic">{csvFile.name}</p>}
                            </div>
                            <div className="flex items-center gap-2">
                                <button onClick={() => setIsCsvModalOpen(false)} className="flex-1 h-9 rounded-lg text-xs font-bold text-slate-500 hover:bg-slate-100 transition-all">Cancel</button>
                                <button
                                    onClick={processCsv}
                                    disabled={!csvFile || isLoading}
                                    className="flex-1 h-9 rounded-lg text-xs font-bold bg-[#F5C742] text-slate-900 shadow-sm hover:bg-amber-400 transition-all disabled:opacity-50"
                                >
                                    {isLoading ? <RefreshCw className="h-3.5 w-3.5 animate-spin mx-auto" /> : 'Process Import'}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Bulk Assign Bin Modal */}
            {isBulkBinModalOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
                    <div className="absolute inset-0 bg-slate-900/30 backdrop-blur-[2px]" onClick={() => { setIsBulkBinModalOpen(false); setPendingBulkBinId(''); }}></div>
                    <div className="relative bg-white rounded-2xl shadow-xl w-full max-w-sm flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-200">
                        <div className="flex items-center justify-between p-4 border-b border-slate-100">
                            <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2">
                                <PackageSearch className="h-4 w-4 text-slate-400" />
                                Bulk Assign Bin
                            </h3>
                            <button onClick={() => { setIsBulkBinModalOpen(false); setPendingBulkBinId(''); }} className="text-slate-400 hover:text-slate-600"><X className="h-4 w-4" /></button>
                        </div>
                        <div className="p-4 space-y-4">
                            <p className="text-[11px] text-slate-500">
                                Assign a single bin to all{' '}
                                <span className="font-bold text-slate-700">
                                    {selectedSession?.items?.filter(item => !item.binId).length || 0}
                                </span>{' '}
                                unassigned items in this session.
                            </p>
                            <div className="space-y-1.5">
                                <label className="block text-[11px] font-bold text-slate-600">Select Bin <span className="text-red-500">*</span></label>
                                <div className="relative">
                                    <select
                                        value={pendingBulkBinId}
                                        onChange={e => setPendingBulkBinId(e.target.value)}
                                        className="w-full h-10 px-3 bg-white border border-slate-200 rounded-lg text-xs outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-400 transition-all font-medium appearance-none"
                                    >
                                        <option value="">-- Choose a bin --</option>
                                        {warehouseBins.map(bin => (
                                            <option key={bin.id} value={bin.id}>
                                                {bin.code}{bin.name ? ` — ${bin.name}` : ''}
                                            </option>
                                        ))}
                                    </select>
                                    <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
                                </div>
                                {warehouseBins.length === 0 && (
                                    <div className="flex items-start gap-2 p-2.5 bg-amber-50 border border-amber-200 rounded-lg">
                                        <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0 mt-0.5" />
                                        <div className="space-y-1.5">
                                            <p className="text-[11px] font-bold text-amber-800">This warehouse has no bins.</p>
                                            <p className="text-[10px] text-amber-700 leading-relaxed">
                                                There is nothing to assign here. Create a bin for this warehouse, then reopen
                                                this session to assign the unassigned items.
                                            </p>
                                            <button
                                                type="button"
                                                onClick={() => { setIsBulkBinModalOpen(false); setPendingBulkBinId(''); navigate('/inventory/warehouses'); }}
                                                className="text-[10px] font-bold text-amber-900 underline underline-offset-2 hover:text-amber-700"
                                            >
                                                Go to Warehouses &amp; Storages
                                            </button>
                                        </div>
                                    </div>
                                )}
                            </div>
                        </div>
                        <div className="p-3 bg-slate-50 border-t border-slate-100 flex items-center justify-end gap-2">
                            <button
                                onClick={() => { setIsBulkBinModalOpen(false); setPendingBulkBinId(''); }}
                                className="px-4 py-2 rounded-lg text-xs font-bold text-slate-500 hover:bg-slate-100 transition-all"
                            >
                                Cancel
                            </button>
                            <button
                                onClick={() => { if (pendingBulkBinId) handleBulkAssignBin(pendingBulkBinId); }}
                                disabled={!pendingBulkBinId || isLoading}
                                className="px-4 py-2 rounded-lg text-xs font-bold bg-amber-500 text-white hover:bg-amber-600 disabled:opacity-50 disabled:cursor-not-allowed transition-all flex items-center gap-1.5"
                            >
                                {isLoading ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <PackageSearch className="h-3.5 w-3.5" />}
                                Assign to All
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default StockTaking;
