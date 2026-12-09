import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useLocation } from 'react-router-dom';
import api from '@billbull/shared/api/axiosConfig';
import {
    ShoppingCart,
    Search,
    Plus,
    MoreHorizontal,
    ChevronDown,
    User,
    Calendar,
    Save,
    Printer,
    Mail,
    MessageCircle,
    CheckCircle2,
    AlertCircle,
    FileText,
    CreditCard,
    Trash2,
    DollarSign,
    Edit,
    ArrowLeft,
    X, // ✅ Added X for Modal Close
    AlertTriangle,
    Box, // ✅ Added Box for product image placeholder
    Menu,
    ChevronUp,
    ChevronRight,
    ArrowDown,
    ArrowUp,
    Package,
    TrendingUp,
    History,
    Zap,
    Receipt,
    Download,
    Loader2
} from 'lucide-react';

// ✅ DYNAMIC UI COMPONENTS



import { getAllCustomers } from '@billbull/shared/api/customerledgerApi';
import { getAllSalesOrders } from '@billbull/shared/api/salesorderApi';
import { getAllProformas } from '../../api/proformaApi';
import { getDeliveryNotes, getPickingNotes, getUninvoicedDNsForCustomer } from '../../api/deliveryNoteApi';
import { getEmployeeNames, getSalespersons } from '@billbull/shared/api/employeeApi';
import {
    getAllSalesInvoices,
    getSalesInvoicesPage,
    getSalesInvoiceStats,
    saveSalesInvoice,
    getNextInvoiceNumber,
    recordInvoicePayment,
    getItemPriceHistory,
    updateInvoiceStatus,
    getCustomerOutstanding,
    getSalesInvoiceById,
    sendSalesInvoiceEmail
} from '@billbull/shared/api/salesInvoiceApi';
import { getSalesSettings } from '@billbull/shared/api/salesSettingsApi';
import { salesCostDisplay } from '@billbull/shared/utils/costCode';
import { getSalesPaymentsByInvoice } from '@billbull/shared/api/salesPaymentApi';
import { receiptVoucherApi } from '@billbull/shared/api/receiptVoucherApi';
import { getStockAvailability } from '@billbull/shared/api/stockAvailabilityApi';
import { formatDisplayDate } from '@billbull/shared/utils/dateUtils';
import { pickSalesItemPrice, isPolicyOverridingPackings } from '../../utils/salesPricing';
import { computeLineTaxTotals, resolveLineTaxRate } from '@billbull/shared/utils/vatMath';
import { getBranchTaxSummary } from '../../api/taxApi';
import { getWarehouses } from '../../api/warehouseApi';
import { getTemplatesByCategory, getTemplateFamily } from '@billbull/shared/api/printTemplateApi';
import DocumentTermsCard from '../../components/common/DocumentTermsCard';
import { generatePrintHtmlAsync, generatePdfHtmlAsync, generateEmailHtml, printHtml, downloadPdf, downloadPdfViaServer } from '@billbull/shared/utils/printGenerator';
import { generateOverlayInvoiceHtml } from '@billbull/shared/utils/overlayInvoiceRenderer';
import { applyTaxAwareDisplayOptions } from '@billbull/shared/pages/Sales/POS/posPrintUtils';
import { isTaxInvoiceDocument, getInvoiceDocumentTitle } from '@billbull/shared/utils/documentTaxType';
import { buildDocumentHeaderProfile } from '../../utils/branchPrintProfile';
import SendDocumentEmailModal from '@billbull/shared/components/SendDocumentEmailModal';
import InvoicePreviewModal from './components/InvoicePreviewModal';
import InvoiceSettlementModal from './components/InvoiceSettlementModal';
import { getImageUrl } from '@billbull/shared/utils/urlUtils';
import { getDefaultProductUnit, resolveUnitAmount } from '../../utils/unitPricing';
import { summarizeSalesItems, summarizeStoredSalesItems, makeFooterDiscount, allocateFooterDiscount, resolveSourceFooterDiscount, printLineMoney, FOOTER_DISCOUNT_HELP } from '@billbull/shared/utils/documentSummaryUtils';
import billBullLogo from '@billbull/shared/assets/billBullLogo.png';
import { generateDocFilename } from '@billbull/shared/utils/filenameUtils';
import { usePrintDocument } from '../../hooks/usePrintDocument';
import { useCompany } from '@billbull/shared/context/CompanyContext';
import { useBranch } from '@billbull/shared/context/BranchContext';
import ExportDropdown from '../../components/common/ExportDropdown';
import DateFilter from '../../components/common/DateFilter';
import KpiCards from '../../components/common/KpiCards';
import { exportToExcel, exportToPDF } from '@billbull/shared/utils/exportUtils';
import CurrencyAmount, { CurrencySymbol } from '@billbull/shared/components/CurrencyAmount';
import CostValue from '@billbull/shared/components/CostValue';
import { formatCurrencyDisplay } from '@billbull/shared/utils/countryCurrencyOptions';
import { useWhatsAppDocumentSend } from '../../components/whatsapp/useWhatsAppDocumentSend';
import { isAutoNumberingEnabled } from '../../utils/salesNumbering';
import { compareDocumentValues } from '../../utils/documentOrdering';
import { getListSerialNumber, withListSerialNumbers } from '../../utils/serialNumbering';
import toast from 'react-hot-toast';
import { fetchInvoicePaymentHistory, useInvoicePaymentHistory } from '../../hooks/useInvoicePaymentHistory';
import { getInvoiceStatusBadge, resolveInvoiceSourceType, getInvoiceTypeBadge } from './utils/invoiceStatusBadge';
import { getAvailableInvoiceActions } from './utils/invoiceActionRules';
import InvoicePreviewSplitView from './components/InvoicePreviewSplitView';

// Round-off adjustment for an exact total, per the Sales Settings rounding rule.
// Returns (rounded − exact) so net = exact + roundOff lands on a clean figure.
const computeRoundOff = (exact, mode = 'NEAREST', precision = 1) => {
    const step = Number(precision) > 0 ? Number(precision) : 1;
    if (!mode || mode === 'NONE') return 0;
    const units = Number(exact) / step;
    let roundedUnits;
    if (mode === 'UP') roundedUnits = Math.ceil(units - 1e-9);
    else if (mode === 'DOWN') roundedUnits = Math.floor(units + 1e-9);
    else roundedUnits = Math.round(units);
    return Number((roundedUnits * step - Number(exact)).toFixed(2));
};

// A template is an overlay (pre-printed / letterhead) template when its
// templateType says so, or its saved designer settings use the overlay designer.
const isOverlayInvoiceTemplate = (tpl) => {
    if (!tpl) return false;
    const type = String(tpl.templateType || '').toUpperCase();
    if (type === 'PREPRINTED' || type === 'LETTERHEAD') return true;
    try {
        const opts = typeof tpl.displayOptions === 'string'
            ? JSON.parse(tpl.displayOptions)
            : (tpl.displayOptions || {});
        return opts.salesDesigner === 'overlay' || opts?.salesDesignerSettings?.mode === 'preprinted';
    } catch {
        return false;
    }
};

// ==========================================
// 1. CONFIGURATION
// ==========================================

import {
    buildPaymentBlockFromRecords,
    matchesPaymentFilter,
    paymentDetailsForExport,
    summaryLabelForModes,
    PAYMENT_FILTERS,
} from '@billbull/shared/pages/Sales/POS/payments/paymentPresentation';
import PaymentDetailsPanel from './POS/payments/PaymentDetailsPanel';
import { getInvoicePaymentSummaries } from '@billbull/shared/api/salesPaymentApi';

const SALES_INVOICE_COLUMNS = [
    { header: 'S.No.', key: 'sNo', width: 8 },
    { header: 'Invoice No', key: 'invoiceNumber', width: 15 },
    { header: 'Date', key: 'invoiceDate', width: 12 },
    { header: 'Customer', key: 'customerName', width: 25 },
    { header: 'Pay Mode', key: 'paymentMode', width: 18 },
    // The per-tender breakdown the receipt showed ("Cash 80.00 | Visa 10.00"), so an
    // exported sheet can be reconciled against the drawer without opening each invoice.
    { header: 'Payment Details', key: 'paymentDetails', width: 32 },
    { header: 'Total', key: 'invoiceTotal', width: 15 },
    { header: 'Paid', key: 'amountPaid', width: 15 },
    { header: 'Balance', key: 'balance', width: 15 },
    { header: 'Status', key: 'status', width: 12 }
];

// ✅ PRODUCT SELECTOR
const firstPresentNumber = (...values) => {
    for (const value of values) {
        if (value === null || value === undefined || value === '') continue;
        const number = Number(value);
        if (Number.isFinite(number)) return number;
    }
    return 0;
};

const calculateLineAmounts = ({ qty, price, disc, tax }) => {
    const quantity = Number(qty) || 0;
    const unitPrice = Number(price) || 0;
    const discountPercent = Number(disc) || 0;
    const taxPercent = Number(tax) || 0;
    const gross = quantity * unitPrice;
    const discountAmount = gross * (discountPercent / 100);
    const taxable = Math.max(0, gross - discountAmount);
    const taxAmt = taxable * (taxPercent / 100);
    const net = taxable + taxAmt;

    return { gross, taxAmt, net, taxableAmount: taxable };
};

import ProductSelector from '../../components/ProductSelector';

// ✅ CUSTOMER SELECTOR
import CustomerSelector from '../../components/CustomerSelector';
import CustomerShippingPanel from '../../components/CustomerShippingPanel';
import { resolveCustomer, hydrateCustomerFromSource } from '../../utils/customerResolution';
import { ItemDescriptionCell, ItemDescriptionHeader } from '../../components/ItemDescriptionCell';
// QA-FAST-ENTRY: inline row search input that auto-opens ProductSelector
import InlineProductSearchCell from '../../components/InlineProductSearchCell';
import PaginationFooter from '../../components/common/PaginationFooter';

// ✅ STOCK AVAILABILITY MODAL
import StockAvailabilityModal from '../../components/StockAvailabilityModal';
import BatchSelectionModal from '../../components/BatchSelectionModal';

// ✅ ITEM ADD-ONS MODAL (BB-026)
import ItemAddOnsModal from '../../components/ItemAddOnsModal';

// ✅ SHORTCUTS HOOK
import useShortcuts from '../../hooks/useShortcuts';
import { usePermissions } from '@billbull/shared/context/PermissionContext';
import usePriceLevels from '@billbull/shared/hooks/usePriceLevels';
import usePriceLevelRepricing from '@billbull/shared/hooks/usePriceLevelRepricing';
import PriceLevelSelect from '@billbull/shared/components/pricing/PriceLevelSelect';
import { customerLevelOf, customerPricingSummary, isWalkInCode, levelHasTiers, pricingKeyFor, resolveClientLevel } from '@billbull/shared/utils/priceLevels';
import useCustomerPricingStatus from '@billbull/shared/hooks/useCustomerPricingStatus';
import PriceSourceTag from '@billbull/shared/components/pricing/PriceSourceTag';
import { OwnershipIndicator } from '../../components/common/OwnershipIndicator';
// Blank search row pinned on top, filled lines below numbered 1, 2, 3 (display only)
import { isBlankEntryRow as isBlankInvoiceRow, orderRowsForEntryDisplay, entryRowAttrs, placeEntryLine, findOpenEntryRow } from '../../utils/entryRowOrder';
import { findStackableLine, addQtyToLine } from '../../utils/lineMerge';
import useEntryRowTable from '../../hooks/useEntryRowTable';

// ==========================================
// COMPONENT
// ==========================================

const SalesInvoice = () => {
    const { canAction } = usePermissions();
    const canManualBatchSelect = canAction('batch_manual_select', 'edit');
    const { print } = usePrintDocument();
    const { company } = useCompany();
    const { defaultBranch, branches: availableBranches, activeBranch } = useBranch();
    const invoiceCurrency = company?.currency || company?.currencySymbol || 'AED';
    const location = useLocation();
    const fromQuotationHandled = useRef(false);
    const fromSOHandled = useRef(false);
    const fromDNHandled = useRef(false);
    const directCreateHandled = useRef(false);
    const directOpenHandled = useRef(false);
    const editorDataLoaded = useRef(false);
    // Capture invoiceId at mount so location.state changes can't lose it
    const pendingOpenIdRef = useRef(location.state?.invoiceId ?? null);
    const [activeTab, setActiveTab] = useState('list'); // 'list' | 'preview' | 'create'
    // Which invoice the Transaction Preview is showing. Left set after returning to
    // the list so the row you came from stays highlighted.
    const [previewInvoiceId, setPreviewInvoiceId] = useState(null);
    const [isLoading, setIsLoading] = useState(false);

    const openInvoicePreview = (inv) => {
        if (!inv?.id) return;
        setPreviewInvoiceId(inv.id);
        setActiveTab('preview');
    };

    // --- DATA LIST STATES ---
    const [invoicesList, setInvoicesList] = useState([]);
    // Pagination state (server-driven via /api/sales/invoices/page)
    const [listPage, setListPage] = useState(0);
    const [listPageMeta, setListPageMeta] = useState({ page: 0, size: 30, totalElements: 0, totalPages: 0 });
    const [isListLoading, setIsListLoading] = useState(false);
    const [invoiceStats, setInvoiceStats] = useState(null);
    const [isStatsLoading, setIsStatsLoading] = useState(false);
    const [salesSettings, setSalesSettings] = useState(null);
    const invoiceAutoNumbering = isAutoNumberingEnabled(salesSettings, 'SALES_INVOICE');

    const [searchTerm, setSearchTerm] = useState('');
    const [filterStatus, setFilterStatus] = useState('All');
    const [filterPayMode, setFilterPayMode] = useState('All');

    // How each listed invoice was actually paid, keyed by invoice number. Reconstructed from
    // the recorded tender rows rather than read off the invoice's paymentMode text, which
    // cannot say how much went on each tender and, for older sales, may only say "Mixed".
    // Fetched for the whole page in one request; a failure leaves this empty and every
    // consumer falls back to the stored text.
    const [paymentBlocks, setPaymentBlocks] = useState({});

    useEffect(() => {
        const numbers = invoicesList.map(inv => inv.invoiceNumber).filter(Boolean);
        if (numbers.length === 0) { setPaymentBlocks({}); return undefined; }
        let cancelled = false;
        getInvoicePaymentSummaries(numbers).then(summaries => {
            if (cancelled) return;
            const blocks = {};
            Object.entries(summaries).forEach(([invoiceNumber, summary]) => {
                const invoice = invoicesList.find(i => i.invoiceNumber === invoiceNumber);
                const block = buildPaymentBlockFromRecords(summary.allocations, {
                    invoiceTotal: Number(invoice?.invoiceTotal) || 0,
                });
                if (block) blocks[invoiceNumber] = block;
            });
            setPaymentBlocks(blocks);
        });
        return () => { cancelled = true; };
    }, [invoicesList]);
    const _today = new Date().toISOString().slice(0, 10);
    const [dateRange, setDateRange] = useState({ fromDate: _today, toDate: _today });
    const [sortConfig, setSortConfig] = useState({ key: null, direction: 'desc' });

    const filteredInvoices = useMemo(() => {
        let data = [...invoicesList];

        if (filterStatus !== 'All') {
            data = data.filter(inv => {
                if (filterStatus === 'Draft') return inv.status === 'DRAFT';
                if (filterStatus === 'Posted') return inv.status === 'POSTED';
                if (filterStatus === 'Confirmed') return inv.status === 'CONFIRMED';
                if (filterStatus === 'PartiallyPaid') return inv.status === 'PARTIALLY_PAID';
                if (filterStatus === 'Paid') return inv.status === 'PAID';
                if (filterStatus === 'Overdue') return inv.status === 'OVERDUE';
                if (filterStatus === 'Cancelled') return inv.status === 'CANCELLED';
                return true;
            });
        }

        if (filterPayMode !== 'All') {
            // Matched against the sale's allocations, not an equality test on its stored
            // payment-mode text: a sale settled Cash + Visa belongs under both Cash and
            // Card, and is stored as neither.
            data = data.filter(inv => matchesPaymentFilter(
                filterPayMode, paymentBlocks[inv.invoiceNumber], inv.paymentMode,
            ));
        }

        if (searchTerm) {
            const lower = searchTerm.toLowerCase();
            data = data.filter(inv =>
                (inv.invoiceNumber && inv.invoiceNumber.toLowerCase().includes(lower)) ||
                (inv.customerName && inv.customerName.toLowerCase().includes(lower)) ||
                (inv.customerCode && inv.customerCode.toLowerCase().includes(lower)) ||
                (inv.linkedSalesOrder && inv.linkedSalesOrder.toLowerCase().includes(lower)) ||
                (inv.linkedDeliveryNote && inv.linkedDeliveryNote.toLowerCase().includes(lower)) ||
                (inv.linkedProforma && inv.linkedProforma.toLowerCase().includes(lower))
            );
        }

        if (sortConfig.key) {
            data.sort((a, b) => {
                let aValue = a[sortConfig.key];
                let bValue = b[sortConfig.key];

                if (sortConfig.key === 'invoiceTotal' || sortConfig.key === 'amountPaid' || sortConfig.key === 'balance') {
                    aValue = Number(aValue || 0);
                    bValue = Number(bValue || 0);
                }

                if (sortConfig.key === 'invoiceNumber') {
                    return compareDocumentValues(aValue, bValue, sortConfig.direction);
                }

                if (aValue < bValue) {
                    return sortConfig.direction === 'asc' ? -1 : 1;
                }
                if (aValue > bValue) {
                    return sortConfig.direction === 'asc' ? 1 : -1;
                }
                return 0;
            });
        }

        return data;
    }, [invoicesList, searchTerm, filterStatus, filterPayMode, sortConfig, paymentBlocks]);

    const handleSort = (key) => {
        if (sortConfig.key === key) {
            setSortConfig({ key, direction: sortConfig.direction === 'asc' ? 'desc' : 'asc' });
        } else {
            setSortConfig({ key, direction: 'asc' });
        }
    };

    const [customersList, setCustomersList] = useState([]);
    const [salesOrdersList, setSalesOrdersList] = useState([]);
    const [proformaList, setProformaList] = useState([]);
    const [deliveryNotesList, setDeliveryNotesList] = useState([]);
    const [warehousesList, setWarehousesList] = useState([]);

    // ✅ Invoice ID for tracking edit vs create
    const [invoiceId, setInvoiceId] = useState(null);
    // null | 'need-draft' | 'need-batches'
    const [batchGuideStep, setBatchGuideStep] = useState(null);
    const [isEmailModalOpen, setIsEmailModalOpen] = useState(false); // QA-040: Send-Email modal
    // WhatsApp: PDF via the Business API when configured, else download + wa.me chat.
    const { openWhatsApp, whatsAppElement } = useWhatsAppDocumentSend();

    // --- FORM STATES ---
    const [status, setStatus] = useState('Draft');
    const [salesType, setSalesType] = useState('STANDARD_FLOW'); // Backend mapping
    const [invoiceTypeUI, setInvoiceTypeUI] = useState('Direct Sale'); // UI Dropdown state
    const [invoiceNo, setInvoiceNo] = useState('');
    const [invoiceDate, setInvoiceDate] = useState('2026-01-21');
    const [deliveryDate, setDeliveryDate] = useState(''); // Due Date
    const [reference, setReference] = useState('');
    const [salesChannel, setSalesChannel] = useState('Retail');

    // Linking
    const [selectedCustomer, setSelectedCustomer] = useState(null);
    const [isCustomerOpen, setIsCustomerOpen] = useState(false);
    const [isCustomerSearchOpen, setIsCustomerSearchOpen] = useState(false);
    const [linkedSO, setLinkedSO] = useState('');
    const [linkedDN, setLinkedDN] = useState('');
    const [linkedPI, setLinkedPI] = useState('');
    const [linkedQuotation, setLinkedQuotation] = useState('');
    const [shippingAddress, setShippingAddress] = useState('');
    // QA-032: advance amount carried from the source Sales Order. Stored
    // separately from amountCollected so we can show a clear note in the
    // payment panel and so it's obvious it's not "new" money collected here.
    const [carriedSoAdvance, setCarriedSoAdvance] = useState(0);
    // VAT mode for line-price interpretation (EXCLUSIVE | INCLUSIVE).
    const [vatMode, setVatMode] = useState('EXCLUSIVE');

    // Branch Tax Configuration — Branch Default VAT Rate (used only when a product has no
    // Sales Tax configured) and Tax Enabled (a full kill switch: when off, resolveLineTaxRate
    // returns 0 regardless of product tax or branch default — see vatMath.js). One fetch feeds
    // both, plus the initial Tax Mode below.
    const [branchDefaultVatRate, setBranchDefaultVatRate] = useState(null);
    const [branchTaxEnabled, setBranchTaxEnabled] = useState(true);
    useEffect(() => {
        getBranchTaxSummary(activeBranch?.id).then(cfg => {
            if (!cfg) return;
            setBranchDefaultVatRate(cfg.branchDefaultVatRate ?? null);
            setBranchTaxEnabled(cfg.taxEnabled !== false);
            // Seed the initial Tax Mode for a brand-new invoice from the Branch Tax
            // Configuration (not hardcoded EXCLUSIVE) — but only when this mount isn't about
            // to load a specific existing invoice (pendingOpenIdRef, captured synchronously
            // from location.state at mount), so this can never race past and overwrite the
            // invoice's own loaded vatMode.
            if (!pendingOpenIdRef.current) {
                setVatMode(cfg.taxInclusive ? 'INCLUSIVE' : 'EXCLUSIVE');
            }
        });
    }, [activeBranch?.id]);

    // Payment Details
    const [paymentMode, setPaymentMode] = useState('');
    const [paymentTerms, setPaymentTerms] = useState('Immediate');
    const [salesperson, setSalesperson] = useState('');
    // Back-office salesperson attribution (Phase 2), gated by SalesSettings.
    // salespersonRequiredAtBackOffice. When OFF, none of this renders and the legacy free-text
    // `salesperson` behaves exactly as before.
    const [salespersonEnabled, setSalespersonEnabled] = useState(false);
    const [salespersonOptions, setSalespersonOptions] = useState([]);
    const [salespersonEmployeeId, setSalespersonEmployeeId] = useState('');
    const [employeesList, setEmployeesList] = useState([]);
    const [branch, setBranch] = useState(activeBranch?.name || defaultBranch?.name || '');
    const createBlankInvoiceItem = () => ({
        id: Date.now() + Math.random(),
        code: '',
        image: '',
        name: '',
        unit: 'PCS',
        qty: 0,
        price: 0,
        disc: 0,
        tax: 0,
        taxAmt: 0,
        gross: 0,
        net: 0,
        cost: 0,
        gp: 0,
        warehouseId: defaultBranch?.defaultWarehouseId || (warehousesList.length > 0 ? warehousesList[0].id : ''),
        binId: null,
        binCode: '',
        batchControlled: false,
        fefoEnabled: true,
        minExpiryDaysForSale: 0,
        baseRequiredQuantity: 0,
        batchSelectedQuantity: 0,
        batchSelectionMode: 'AUTO_FEFO',
        batchSelections: []
    });

    const mapServerInvoiceItem = (i, fallbackId = Date.now() + Math.random()) => ({
        id: fallbackId,
        invoiceItemId: i.id || i.invoiceItemId || null,
        salesOrderItemId: i.salesOrderItemId || null,
        code: i.itemCode || i.code || '',
        image: i.image || '',
        name: i.itemName || i.name || '',
        desc: i.description || i.desc || '',
        sku: i.sku || '',
        brand: i.brand || i.brandName || '',
        shortDesc: i.shortDesc || '',
        detailedDesc: i.detailedDesc || '',
        localName: i.localName || '',
        unit: i.unit || 'PCS',
        qty: i.quantity ?? i.qty ?? 0,
        price: i.price || 0,
        disc: i.discount || i.disc || 0,
        // Nullish-coalesce, not ||: a genuinely tax-free line (taxRate 0, e.g. no
        // Sales Tax/Branch Default configured) must stay 0 on reload, not collapse
        // to a fallback just because 0 is falsy. The final 0 only fires when the
        // server sent no tax field at all (new/legacy rows).
        tax: i.taxRate ?? i.tax ?? 0,
        taxAmt: i.taxAmount || i.taxAmt || 0,
        gross: i.grossAmount || i.gross || 0,
        net: i.netAmount || i.net || 0,
        // Editor rows hold PRE-footer values (calculateRow recomputes them). The server's
        // netAmount/taxAmount are POST-footer, so the stored footer share is added back
        // here — re-deriving taxable as net − tax re-applied the footer discount (audit N1).
        taxableAmount: (i.netAmount != null || i.net != null)
            ? Math.max(0, (i.netAmount ?? i.net ?? 0) - (i.taxAmount ?? i.taxAmt ?? 0) + (Number(i.footerDiscount) || 0))
            : Math.max(0, (i.grossAmount || i.gross || 0) * (1 - ((i.discount || i.disc || 0) / 100))),
        // Immutable snapshot of the server's authoritative line money, used to display
        // saved/read-only documents exactly as stored (summarizeStoredSalesItems).
        serverLine: (i.netAmount != null && i.taxAmount != null) ? {
            netAmount: i.netAmount,
            taxAmount: i.taxAmount,
            footerDiscount: i.footerDiscount ?? null,
            taxableAmount: i.taxableAmount ?? null,
            grossAmount: i.grossAmount ?? null,
        } : undefined,
        focUnit: i.focUnit || i.unit || 'PCS',
        cost: i.cost || 0,
        gp: 0,
        foc: i.foc || 0,
        warehouseId: i.warehouseId || defaultBranch?.defaultWarehouseId || '',
        binId: i.binId || null,
        binCode: i.binCode || '',
        barcode: i.barcode || '',
        availableUnits: i.availableUnits || ['PCS'],
        batchControlled: Boolean(i.batchControlled ?? i.isBatch ?? i.product?.isBatch),
        fefoEnabled: i.fefoEnabled != null ? Boolean(i.fefoEnabled) : true,
        minExpiryDaysForSale: Number(i.minExpiryDaysForSale) || 0,
        baseRequiredQuantity: Number(i.baseRequiredQuantity) || 0,
        batchSelectedQuantity: Number(i.batchSelectedQuantity) || 0,
        batchSelectionMode: i.batchSelectionMode || 'AUTO_FEFO',
        batchSelections: Array.isArray(i.batchSelections) ? i.batchSelections : [],
        voided: Boolean(i.voided ?? i.isVoided ?? false),
    });

    // Items
    const [items, setItems] = useState([
        { id: 1, code: '', image: '', name: '', unit: 'PCS', qty: 0, price: 0, disc: 0, tax: 0, taxAmt: 0, gross: 0, net: 0, cost: 0, gp: 0 }
    ]);
    const entryTableRef = useEntryRowTable(items);

    // Price level (Pricing Phase 1): explicit choice → customer default → default prices, resolved
    // by the backend. Only lines added from the product master in this editor (priceLevelAuto) are
    // re-priced; lines loaded from a saved invoice or carried from a SO/DN/PI keep their prices,
    // and a hand-edited price (priceOverridden) is never replaced.
    // Customer-specific prices (Phase 2): the pricing key also names the customer (and the invoice
    // date their negotiated prices must be valid on), so changing either re-resolves auto lines.
    const [explicitPriceLevelId, setExplicitPriceLevelId] = useState(null);
    const { levels: priceLevels, activeLevels: activePriceLevels, hasCustomLevels, loaded: priceLevelsLoaded } = usePriceLevels();
    const pricingCustomer = selectedCustomer && selectedCustomer.code ? selectedCustomer : null;
    const priceLevelEffective = useMemo(
        () => resolveClientLevel({ levels: priceLevels, explicitLevelId: explicitPriceLevelId, customer: pricingCustomer }),
        [priceLevels, explicitPriceLevelId, pricingCustomer]
    );
    const priceLevelKey = pricingCustomer
        ? `${pricingKeyFor(priceLevelEffective.level, pricingCustomer)}|d:${invoiceDate || ''}`
        : pricingKeyFor(priceLevelEffective.level, null);
    const namedPricingCustomer = pricingCustomer && !isWalkInCode(pricingCustomer.code) ? pricingCustomer : null;
    const customerPricingStatus = useCustomerPricingStatus(namedPricingCustomer?.code || null);
    const customerPricing = useMemo(
        () => (namedPricingCustomer ? customerPricingSummary(items.filter(it => it.code), customerPricingStatus) : null),
        [namedPricingCustomer, items, customerPricingStatus]
    );
    const customerPriceLevel = customerLevelOf(priceLevels, pricingCustomer);
    const autoPricedItems = useMemo(() => items.filter(it => it.priceLevelAuto), [items]);
    const priceLevelRequest = useMemo(() => ({
        priceLevelId: explicitPriceLevelId,
        customerCode: pricingCustomer?.code || null,
        pricingDate: invoiceDate || null,
    }), [explicitPriceLevelId, pricingCustomer, invoiceDate]);
    const { pending: priceLevelPending, error: priceLevelError } = usePriceLevelRepricing({
        items: autoPricedItems,
        levelKey: priceLevelKey,
        request: priceLevelRequest,
        // calculateRow is declared further down; this updater only runs after render.
        setItems: (updater) => setItems(prev => updater(prev).map((it, i) => (it === prev[i] ? it : calculateRow(it)))),
        enabled: priceLevels.length > 0 || (priceLevelsLoaded && Boolean(namedPricingCustomer)),
        // Quantity tiers: a quantity / unit change re-prices the product's auto lines, counting
        // every live line of that product (carried ones included), as the save does.
        tierAware: levelHasTiers(priceLevelEffective.level),
        contextItems: items,
    });
    const [billDiscount, setBillDiscount] = useState(0);
    const [billDiscountType, setBillDiscountType] = useState('percent'); // 'percent' | 'amount'
    // Every pre-fill / reload path takes the footer discount through ONE resolver so its type
    // and value are never lost or reinterpreted (QTN/SO/PI -> Invoice, reopen).
    const applySourceFooterDiscount = (src) => {
        const { type, value } = resolveSourceFooterDiscount(src);
        setBillDiscountType(type);
        setBillDiscount(value);
    };
    const [deliveryCharge, setDeliveryCharge] = useState(0);
    // Round Off is auto-computed (nearest ฿1.00) by default; the user can flip
    // `roundOffManual` on to override the figure by hand for edge cases.
    const [roundOff, setRoundOff] = useState(0);
    const [roundOffManual, setRoundOffManual] = useState(false);

    // ✅ PRODUCT SELECTOR STATE
    const [isProductSelectorOpen, setIsProductSelectorOpen] = useState(false);
    const [selectedAddonItem, setSelectedAddonItem] = useState(null); // BB-026
    const [batchSelectionTarget, setBatchSelectionTarget] = useState(null);

    // QA-FAST-ENTRY: inline-row-search → product-selector bridge state
    const [pendingFastEntrySearch, setPendingFastEntrySearch] = useState('');
    const [pendingFastEntryRowId, setPendingFastEntryRowId] = useState(null);
    const inlineSearchRefs = useRef({});
    const focusNextInlineSearchRef = useRef(null);

    // Payment Calculation State
    const [amountCollected, setAmountCollected] = useState(0);
    const [invoiceBalance, setInvoiceBalance] = useState(null); // server-side remaining balance
    const [customerOutstanding, setCustomerOutstanding] = useState(0); // total outstanding before this invoice
    const [pickingNoteVerification, setPickingNoteVerification] = useState(null);

    // ✅ MODAL STATES
    const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);

    // Preview-before-save + post-confirm AR settlement flow.
    // previewMode: null | 'Draft' | 'Confirmed' — drives the review modal and
    // which save action its primary button fires. settlementInvoice holds the
    // freshly saved invoice so the AR settlement modal can record payment.
    const [previewMode, setPreviewMode] = useState(null);
    const [settlementInvoice, setSettlementInvoice] = useState(null);
    const [isSettlementSaving, setIsSettlementSaving] = useState(false);
    // Step text for the blocking overlay shown while a confirm is saving
    // (null = no overlay). The settlement modal replaces it once saved.
    const [confirmProgress, setConfirmProgress] = useState(null);

    // QA-038: Receipts modal — shows the history of all receipts (sales
    // payments + financials receipt vouchers) tied to a given sales invoice,
    // with per-row Print / Download.
    const [isReceiptsModalOpen, setIsReceiptsModalOpen] = useState(false);
    const [receiptsForInvoice, setReceiptsForInvoice] = useState([]);
    const [receiptsLoading, setReceiptsLoading] = useState(false);
    const [receiptsInvoiceContext, setReceiptsInvoiceContext] = useState(null);
    const [modalPaymentDate, setModalPaymentDate] = useState(new Date().toISOString().split('T')[0]);
    const [modalPaymentAmount, setModalPaymentAmount] = useState(0);
    const [modalPaymentRef, setModalPaymentRef] = useState('');
    const [modalPaymentMode, setModalPaymentMode] = useState('Cash');
    const [modalBankAccount, setModalBankAccount] = useState('');
    const [modalChequeDate, setModalChequeDate] = useState(new Date().toISOString().split('T')[0]);
    const [modalNotes, setModalNotes] = useState('');
    const [bankAccountOptions, setBankAccountOptions] = useState([]);
    const [invoiceNotes, setInvoiceNotes] = useState('');
    // This invoice's own Terms & Conditions. null = not set yet: DocumentTermsCard pre-fills it
    // from the default Sales Invoice template (and invoices saved before terms existed print the
    // template's terms). Saved with the invoice and printed instead of the template's text.
    const [termsConditions, setTermsConditions] = useState(null);

    // Stock Check Modal
    const [selectedStockItem, setSelectedStockItem] = useState(null);
    const [isItemStockModalOpen, setIsItemStockModalOpen] = useState(false);

    // ✅ UN-INVOICED DN MODAL STATES
    const [uninvoicedDNs, setUninvoicedDNs] = useState([]);
    const [isDNModalOpen, setIsDNModalOpen] = useState(false);
    const [selectedDNRows, setSelectedDNRows] = useState([]);
    const [isGeneratedFromDN, setIsGeneratedFromDN] = useState(false);

    // --- ITEM CONTEXT / INTELLIGENCE ---
    const [focusedItemCode, setFocusedItemCode] = useState(null);
    const [focusedItemStock, setFocusedItemStock] = useState(null);
    const [focusedItemPriceHistory, setFocusedItemPriceHistory] = useState([]);
    const [isContextLoading, setIsContextLoading] = useState(false);
    const [liveStockMap, setLiveStockMap] = useState({});

    const resolveInvoiceTypeUI = ({
        linkedSalesOrder = '',
        linkedDeliveryNote = '',
        linkedProforma = ''
    } = {}) => {
        if (linkedDeliveryNote) return 'Against Delivery Note';
        if (linkedProforma) return 'Against Proforma Invoice';
        if (linkedSalesOrder) return 'Against Sales Order';
        // No source document: the dropdown has no "Standard" option, so a
        // no-link invoice is always a Direct Sale.
        return 'Direct Sale';
    };

    // ✅ GLOBAL SHORTCUTS
    const normalizedInvoiceStatus = String(status || '').toUpperCase();
    const isReadOnlyInvoice = Boolean(invoiceId) && !['', 'DRAFT'].includes(normalizedInvoiceStatus); // cancelled is final too

    useShortcuts({
        'ctrl+p': (e) => {
            if (activeTab === 'create' && !isReadOnlyInvoice) setIsProductSelectorOpen(prev => !prev);
        },
        'ctrl+s': (e) => {
            if (activeTab === 'create') openPreview('Draft');
        },
        'alt+c': (e) => {
            if (activeTab === 'create' && !isReadOnlyInvoice && !isGeneratedFromDN) setIsCustomerSearchOpen(prev => !prev);
        }
    });

    const fetchItemContext = async (itemCode) => {
        if (!itemCode) return;

        setIsContextLoading(true);
        setFocusedItemCode(itemCode);
        try {
            const [stockData, priceData] = await Promise.all([
                getStockAvailability(itemCode),
                getItemPriceHistory(itemCode, selectedCustomer?.code)
            ]);
            setFocusedItemStock(stockData);
            setFocusedItemPriceHistory(priceData || []);
            if (stockData?.locations) {
                const locs = stockData.locations;
                setLiveStockMap(prev => ({
                    ...prev,
                    [itemCode]: {
                        available: locs.reduce((s, l) => s + (l.available || 0), 0),
                        reserved: locs.reduce((s, l) => s + (l.reserved || 0), 0),
                    }
                }));
            }
        } catch (err) {
            console.error("Failed to fetch item context", err);
        } finally {
            setIsContextLoading(false);
        }
    };

    // --- SIDEBAR COMPONENTS ---
    const StockSidebarPanel = ({ stock, isLoading, itemCode }) => {
        const locations = stock?.locations || [];
        const totalAvailable = locations.reduce((sum, loc) => sum + (loc.available || 0), 0);
        const totalReserved = locations.reduce((sum, loc) => sum + (loc.reserved || 0), 0);

        if (!itemCode) return (
            <div className="bg-white rounded-xl border border-slate-200 p-6 shadow-sm">
                <div className="flex items-center gap-2 mb-4 text-slate-700 font-bold text-sm">
                    <Package size={18} className="text-[#F5C742]" />
                    Stock & Reservations
                </div>
                <div className="text-center py-4 text-slate-400 text-[11px] italic">
                    Select an item to view stock availability
                </div>
            </div>
        );

        return (
            <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm transition-all duration-300">
                <div className="bg-slate-50/80 px-4 py-2.5 border-b border-slate-200 flex justify-between items-center">
                    <div className="flex items-center gap-2 text-slate-700 font-bold text-[10px] uppercase tracking-wider">
                        <Package size={14} className="text-[#F5C742]" />
                        Stock & Reservations
                    </div>
                    {isLoading && <div className="animate-spin h-3.5 w-3.5 border-2 border-[#F5C742] border-t-transparent rounded-full" />}
                </div>
                <div className="p-4 space-y-4">
                    <div className="flex justify-between items-end border-b border-slate-100 pb-3">
                        <div>
                            <div className="text-[9px] text-slate-400 font-bold uppercase tracking-wider mb-1">On Hand</div>
                            <div className="text-2xl font-black text-slate-800 leading-none">{totalAvailable + totalReserved}</div>
                        </div>
                        <div className="text-right">
                            <div className="text-[9px] text-slate-400 font-bold uppercase tracking-wider mb-1">Reserved</div>
                            <div className="text-sm font-bold text-orange-500 leading-none">{totalReserved}</div>
                        </div>
                    </div>
                    <div className="space-y-2.5 max-h-[180px] overflow-y-auto pr-1">
                        {locations.length > 0 ? locations.map((loc, i) => (
                            <div key={i} className="flex justify-between items-center text-[11px] group">
                                <span className="text-slate-500 group-hover:text-slate-700 transition-colors truncate max-w-[120px]" title={loc.name}>
                                    {loc.name}
                                </span>
                                <div className="flex items-center gap-2">
                                    {loc.reserved > 0 && <span className="text-[9px] text-orange-400 font-medium">(Res: {loc.reserved})</span>}
                                    <span className="font-bold text-slate-700 bg-slate-50 px-2 py-0.5 rounded border border-slate-100">
                                        {loc.available}
                                    </span>
                                </div>
                            </div>
                        )) : <div className="text-center py-2 text-slate-400 text-[10px]">No warehouse stock found</div>}
                    </div>
                    {totalAvailable > 0 && (
                        <div className="pt-2 border-t border-slate-50 flex justify-between items-center">
                            <span className="text-[10px] font-bold text-emerald-600 uppercase">Available Net</span>
                            <span className="text-sm font-black text-emerald-600">{totalAvailable}</span>
                        </div>
                    )}
                </div>
            </div>
        );
    };

    const PriceHistorySidebarPanel = ({ history, isLoading, itemCode }) => {
        if (!itemCode) return (
            <div className="bg-white rounded-xl border border-slate-200 p-6 shadow-sm">
                <div className="flex items-center gap-2 mb-4 text-slate-700 font-bold text-sm">
                    <History size={18} className="text-[#F5C742]" />
                    Item Price History
                </div>
                <div className="text-center py-4 text-slate-400 text-[11px] italic">
                    Focus an item to see last sales rates
                </div>
            </div>
        );

        return (
            <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm transition-all duration-300">
                <div className="bg-slate-50/80 px-4 py-2.5 border-b border-slate-200 flex justify-between items-center">
                    <div className="flex items-center gap-2 text-slate-700 font-bold text-[10px] uppercase tracking-wider">
                        <TrendingUp size={14} className="text-[#F5C742]" />
                        Item Price History
                    </div>
                    {isLoading && <div className="animate-spin h-3.5 w-3.5 border-2 border-[#F5C742] border-t-transparent rounded-full" />}
                </div>
                <div className="max-h-[350px] overflow-y-auto">
                    <table className="bb-nowrap-table w-full text-left text-[11px]">
                        <thead className="bg-[#FBFBFD] text-slate-400 uppercase font-bold sticky top-0 z-10">
                            <tr>
                                <th className="px-4 py-2 border-b border-slate-100">Customer</th>
                                <th className="px-4 py-2 border-b border-slate-100 text-right">Rate</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-50">
                            {history.length > 0 ? history.map((h, i) => (
                                <tr key={i} className="hover:bg-slate-50/80 transition-colors group cursor-default">
                                    <td className="px-4 py-2.5">
                                        <div className="font-bold text-slate-700 truncate w-36 group-hover:text-blue-600 transition-colors" title={h.customerName}>{h.customerName}</div>
                                        <div className="text-[9px] text-slate-400 mt-0.5 flex items-center gap-1.5 font-medium">
                                            <span className="text-slate-300">#</span>{h.invoiceNo} <span className="text-slate-200">|</span> {formatDisplayDate(h.date)}
                                        </div>
                                    </td>
                                    <td className="px-4 py-2.5 text-right font-black text-slate-700">
                                        <CurrencyAmount value={h.rate} currency={invoiceCurrency} />
                                    </td>
                                </tr>
                            )) : (
                                <tr>
                                    <td colSpan="2" className="px-4 py-8 text-center text-slate-400 italic font-medium">No previous sales records</td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                </div>
                {history.length > 0 && (
                    <div className="px-4 py-1.5 bg-slate-50/50 border-t border-slate-100 text-center">
                        <span className="text-[9px] text-slate-400 font-bold uppercase tracking-tight">Viewing last {history.length} transactions</span>
                    </div>
                )}
            </div>
        );
    };

    // ==========================================
    // 1. FETCH MASTER DATA
    // ==========================================
    useEffect(() => {
        const loadData = async () => {
            try {
                const [custData, whsData, settingsData, bankAccData, empData] = await Promise.all([
                    getAllCustomers(),
                    getWarehouses(),
                    getSalesSettings().catch(() => null),
                    api.get('/api/ledger/accounts/bank-accounts').then(r => r.data).catch(() => []),
                    getEmployeeNames().catch(() => [])
                ]);
                setBankAccountOptions(Array.isArray(bankAccData) ? bankAccData : []);
                setEmployeesList(Array.isArray(empData) ? empData : []);

                // Only ACTIVE employees designated Salesperson / Cashier + Salesperson — the same
                // server-filtered roster the POS uses. Deliberately not getEmployeeNames(), which
                // returns Active AND Inactive and every designation.
                const backOfficeOn = !!settingsData?.salespersonRequiredAtBackOffice;
                setSalespersonEnabled(backOfficeOn);
                if (backOfficeOn) {
                    const roster = await getSalespersons().catch(() => null);
                    setSalespersonOptions(Array.isArray(roster?.options) ? roster.options : []);
                }

                let validCustomers = Array.isArray(custData) ? custData : [];
                const hasWalkin = validCustomers.some(c =>
                    c.name?.toLowerCase().includes('walkin') || c.name?.toLowerCase().includes('walk-in')
                );
                if (!hasWalkin) {
                    validCustomers = [{
                        id: 'WALKIN-ID', code: 'WALKIN', name: 'Walk-in Customer',
                        mobile: '', phone: '', creditStatus: 'Good', groupType: 'Walk-In', address: '', trn: ''
                    }, ...validCustomers];
                }
                setCustomersList(validCustomers);
                setWarehousesList(Array.isArray(whsData) ? whsData : []);
                if (settingsData) setSalesSettings(settingsData);

                // Load editor-only data (SOs, Proformas, DNs) if navigating directly into editor
                // or if a fromDeliveryNote navigation is pending.
                const needsEditorData = location.state?.fromDeliveryNote || location.state?.fromSalesOrder || location.state?.fromProforma;
                if (needsEditorData && !editorDataLoaded.current) {
                    editorDataLoaded.current = true;
                    const [soData, piData, dnData] = await Promise.all([
                        getAllSalesOrders().catch(() => []),
                        getAllProformas().catch(() => []),
                        getDeliveryNotes().catch(() => []),
                    ]);
                    setSalesOrdersList(Array.isArray(soData) ? soData : []);
                    setProformaList(Array.isArray(piData) ? piData : []);
                    setDeliveryNotesList(Array.isArray(dnData) ? dnData : []);
                }

            } catch (err) {
                console.error("Failed to load master data", err);
            }
        };
        loadData();
    }, []);

    // Auto-fill items' warehouseId once warehouses / default branch are available
    useEffect(() => {
        const defaultWhId = defaultBranch?.defaultWarehouseId || (warehousesList.length > 0 ? warehousesList[0].id : null);
        if (!defaultWhId) return;
        setItems(prev => prev.map(item => ({
            ...item,
            warehouseId: item.warehouseId || defaultWhId,
        })));
    }, [defaultBranch, warehousesList]);

    useEffect(() => {
        if (!invoiceId) {
            const preferred = activeBranch?.name || defaultBranch?.name;
            if (preferred) setBranch(preferred);
        }
    }, [activeBranch?.name, defaultBranch?.name, invoiceId]);

    // QA-FAST-ENTRY: focus the freshly-added empty row's inline search input.
    useEffect(() => {
        const targetId = focusNextInlineSearchRef.current;
        if (targetId == null) return;
        const raf = requestAnimationFrame(() => {
            const el = inlineSearchRefs.current[targetId];
            // the search row is pinned, so keep the latest lines in view
            if (el) el.focus({ preventScroll: true });
            focusNextInlineSearchRef.current = null;
        });
        return () => cancelAnimationFrame(raf);
    }, [items]);

    // Pre-fill form from Quotation navigation state
    useEffect(() => {
        const fromQtn = location.state?.fromQuotation;
        if (!fromQtn || fromQuotationHandled.current) return;
        if (customersList.length === 0) return; // wait until customers are loaded

        fromQuotationHandled.current = true;

        const matched = resolveCustomer(
            {
                customerId: fromQtn.customerId,
                customerCode: fromQtn.customerCode,
                customerName: fromQtn.customerName ?? fromQtn.customer,
            },
            customersList
        );

        const mappedItems = (fromQtn.items || [])
            .filter(i => i.code || i.desc)
            .map((i, idx) => ({
                id: Date.now() + idx,
                salesOrderItemId: i.id,
                code: i.code || '',
                name: i.desc || i.name || '',
                image: i.image || i.primaryImage || '',
                unit: i.unit || 'PCS',
                qty: Number(i.qty) || 0,
                price: Number(i.price) || 0,
                disc: Number(i.disc) || 0,
                tax: Number(i.tax ?? i.taxRate ?? 5),
                taxAmt: 0,
                gross: 0,
                net: 0,
                cost: 0
            }));

        if (invoiceAutoNumbering) {
            getNextInvoiceNumber()
                .then(nextNo => setInvoiceNo(nextNo))
                .catch(() => { });
        } else {
            setInvoiceNo('');
        }

        const resolvedCustomer = matched || { name: fromQtn.customer, code: '', id: null };
        setSelectedCustomer(resolvedCustomer);

        // Pre-fill paths bypass handleSelectCustomer, so the customer's prior
        // outstanding never gets fetched — "Previous Outstanding" stays at 0
        // until the user re-picks the customer. Fetch it here too. (mirrors
        // the fromSalesOrder fix.)
        if (resolvedCustomer?.code) {
            getCustomerOutstanding(resolvedCustomer.code)
                .then(d => setCustomerOutstanding(d?.outstanding || 0))
                .catch(() => setCustomerOutstanding(0));
        } else {
            setCustomerOutstanding(0);
        }

        // Resolve shipping address: prefer passed-through → customer master
        if (fromQtn.shippingAddress) {
            setShippingAddress(fromQtn.shippingAddress);
        } else if (matched) {
            const _defaultAddr = (matched.savedAddresses || []).find(a => a.isDefault);
            const _resolvedAddr = _defaultAddr
                ? [_defaultAddr.address1, _defaultAddr.address2, _defaultAddr.city, _defaultAddr.country].filter(Boolean).join(', ')
                : (matched.defaultShippingAddress || matched.shippingAddress || matched.address || '');
            setShippingAddress(_resolvedAddr);
        }

        setItems(mappedItems.length > 0 ? mappedItems : [{ id: Date.now(), code: '', name: '', unit: 'PCS', qty: 0, price: 0, disc: 0, tax: 0, taxAmt: 0, gross: 0, net: 0, cost: 0 }]);
        applySourceFooterDiscount(fromQtn);
        setReference(fromQtn.qtnNo || '');
        setLinkedQuotation(fromQtn.qtnNo || '');
        setInvoiceDate(new Date().toISOString().split('T')[0]);
        setStatus('Draft');
        setActiveTab('create');

        // Clear state so back-navigation doesn't re-trigger
        window.history.replaceState({}, document.title);
    }, [customersList, location.state]);

    // Pre-fill form from Sales Order navigation state
    useEffect(() => {
        const fromSO = location.state?.fromSalesOrder;
        if (!fromSO || fromSOHandled.current) return;
        if (customersList.length === 0) return;

        fromSOHandled.current = true;

        const matched = resolveCustomer(
            {
                customerId: fromSO.customerId,
                customerCode: fromSO.customerCode,
                customerName: fromSO.customerName ?? fromSO.customer,
            },
            customersList
        );

        const mappedItems = (fromSO.items || [])
            .filter(i => i.code || i.desc)
            .map((i, idx) => ({
                id: Date.now() + idx,
                salesOrderItemId: i.id,
                code: i.code || '',
                name: i.desc || i.name || '',
                image: i.image || '',
                unit: i.unit || 'PCS',
                qty: Number(i.qty) || 0,
                price: Number(i.price) || 0,
                disc: Number(i.disc) || 0,
                tax: Number(i.tax ?? i.taxRate ?? 5),
                taxAmt: 0,
                gross: 0,
                net: 0,
                cost: Number(i.cost) || 0,
                // Inherit batch picks from the SO so the invoice editor shows
                // "Batches N/N" instead of "0/N", and the auto-DN can reuse them.
                batchControlled: Boolean(i.batchControlled),
                fefoEnabled: i.fefoEnabled != null ? Boolean(i.fefoEnabled) : true,
                minExpiryDaysForSale: Number(i.minExpiryDaysForSale) || 0,
                batchSelectedQuantity: Number(i.batchSelectedQuantity) || 0,
                batchSelections: Array.isArray(i.batchSelections) ? i.batchSelections : [],
                warehouseId: i.warehouseId || null,
                binId: i.binId || null,
            }));

        if (invoiceAutoNumbering) {
            getNextInvoiceNumber()
                .then(nextNo => setInvoiceNo(nextNo))
                .catch(() => { });
        } else {
            setInvoiceNo('');
        }

        const resolvedCustomer = matched || { name: fromSO.customer, code: fromSO.customerCode || '', id: null };
        setSelectedCustomer(resolvedCustomer);

        // QA-035 follow-up: pre-fill paths (fromSalesOrder / fromDeliveryNote)
        // bypass handleSelectCustomer, so the customer's prior outstanding was
        // never fetched — Previous Outstanding stayed at 0 until the user
        // manually re-picked the customer. Fetch it here too.
        if (resolvedCustomer?.code) {
            getCustomerOutstanding(resolvedCustomer.code)
                .then(d => setCustomerOutstanding(d?.outstanding || 0))
                .catch(() => setCustomerOutstanding(0));
        } else {
            setCustomerOutstanding(0);
        }

        // Resolve shipping address: prefer passed-through → customer master
        if (fromSO.shippingAddress) {
            setShippingAddress(fromSO.shippingAddress);
        } else if (matched) {
            const _defaultAddr = (matched.savedAddresses || []).find(a => a.isDefault);
            const _resolvedAddr = _defaultAddr
                ? [_defaultAddr.address1, _defaultAddr.address2, _defaultAddr.city, _defaultAddr.country].filter(Boolean).join(', ')
                : (matched.defaultShippingAddress || matched.shippingAddress || matched.address || '');
            setShippingAddress(_resolvedAddr);
        }

        setItems(mappedItems.length > 0 ? mappedItems : [{ id: Date.now(), code: '', name: '', unit: 'PCS', qty: 0, price: 0, disc: 0, tax: 0, taxAmt: 0, gross: 0, net: 0, cost: 0 }]);
        setInvoiceTypeUI('Against Sales Order');
        setSalesType('STANDARD_FLOW');
        setLinkedSO(fromSO.soNumber || '');
        setLinkedPI(fromSO.linkedProforma || '');
        // The order's delivery charge becomes this invoice's Delivery Charge.
        setDeliveryCharge(Number(fromSO.deliveryCharge) || 0);
        // The order's salesperson carries over (the server also inherits it if none is sent).
        if (fromSO.salespersonEmployeeId) {
            setSalespersonEmployeeId(String(fromSO.salespersonEmployeeId));
            if (fromSO.salespersonName) setSalesperson(fromSO.salespersonName);
        }
        applySourceFooterDiscount(fromSO);
        setReference(fromSO.linkedQuotation || fromSO.linkedProforma || fromSO.soNumber || '');
        setInvoiceDate(new Date().toISOString().split('T')[0]);
        setStatus('Draft');
        setActiveTab('create');

        // QA-032: pre-fill any advance already paid on the source Sales Order
        // into amountCollected so it surfaces as already-paid against this
        // invoice. carriedSoAdvance is kept separately so the payment panel
        // can show a note explaining where the pre-fill came from. The user
        // can still override the amount before saving.
        const carriedAdvance = Number(fromSO.advanceAmount);
        if (Number.isFinite(carriedAdvance) && carriedAdvance > 0) {
            setAmountCollected(carriedAdvance);
            setCarriedSoAdvance(carriedAdvance);
        }

        window.history.replaceState({}, document.title);
    }, [customersList, location.state]);

    // Pre-fill form from Delivery Note navigation state (Convert to Invoice flow)
    useEffect(() => {
        const fromDN = location.state?.fromDeliveryNote;
        if (!fromDN || fromDNHandled.current) return;
        if (deliveryNotesList.length === 0 || customersList.length === 0) return;

        const dn = deliveryNotesList.find(d =>
            (fromDN.id && d.id === fromDN.id) || (fromDN.dnNumber && d.dnNumber === fromDN.dnNumber)
        );
        if (!dn) return;

        fromDNHandled.current = true;

        if (invoiceAutoNumbering) {
            getNextInvoiceNumber()
                .then(nextNo => setInvoiceNo(nextNo))
                .catch(() => { });
        } else {
            setInvoiceNo('');
        }

        setInvoiceTypeUI('Against Delivery Note');
        setSalesType('STANDARD_FLOW');
        setInvoiceDate(new Date().toISOString().split('T')[0]);
        setStatus('Draft');
        setReference(dn.dnNumber);
        setActiveTab('create');

        // Reuse the existing DN-to-invoice mapper (pulls SO pricing, sets items, customer, etc.)
        handleDNChange(dn.dnNumber);

        window.history.replaceState({}, document.title);
    }, [customersList, deliveryNotesList, location.state]);

    // When salesOrdersList loads after a saved invoice is opened, backfill carriedSoAdvance
    // so the totals block can show SO advance and invoice payments as separate lines.
    useEffect(() => {
        if (!linkedSO || salesOrdersList.length === 0 || !invoiceId) return;
        if (carriedSoAdvance > 0) return; // already set (new invoice pre-fill path)
        const soData = salesOrdersList.find(s => s.soNumber === linkedSO);
        const soAdv = Number(soData?.advanceAmount) || 0;
        if (soAdv > 0) setCarriedSoAdvance(soAdv);
    }, [salesOrdersList, linkedSO, invoiceId]);

    // Fetch invoices separately for refresh — uses paginated /page endpoint
    // so the list tab only loads the currently visible page.
    const fetchInvoices = async () => {
        setIsListLoading(true);
        try {
            const data = await getSalesInvoicesPage({
                page: listPage,
                size: 30,
                search: searchTerm || '',
                status: filterStatus && filterStatus !== 'All' ? filterStatus : '',
                fromDate: dateRange?.fromDate,
                toDate: dateRange?.toDate,
            });
            const rows = Array.isArray(data?.content) ? data.content : [];
            setInvoicesList(rows);
            setListPageMeta({
                page: data?.page ?? listPage,
                size: data?.size ?? 30,
                totalElements: data?.totalElements ?? 0,
                totalPages: data?.totalPages ?? 0,
            });
        } catch (err) {
            console.error("Failed to fetch invoices", err);
        } finally {
            setIsListLoading(false);
        }
    };

    const fetchInvoiceStats = async () => {
        setIsStatsLoading(true);
        try {
            const data = await getSalesInvoiceStats();
            setInvoiceStats(data);
        } catch (err) {
            console.error("Failed to load invoice stats", err);
        } finally {
            setIsStatsLoading(false);
        }
    };

    // Reset to page 0 when filters change.
    useEffect(() => { setListPage(0); }, [searchTerm, filterStatus, filterPayMode]);

    /** Adds the per-tender breakdown column to exported rows, from the same source the
     *  screen and the receipt use. */
    const withPaymentDetails = useCallback((rows) => rows.map(row => ({
        ...row,
        paymentDetails: paymentDetailsForExport(paymentBlocks[row.invoiceNumber], row.paymentMode),
    })), [paymentBlocks]);

    // Refetch on list tab + page + filter change.
    useEffect(() => {
        if (activeTab !== 'list') return;
        fetchInvoices();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeTab, listPage, searchTerm, filterStatus, dateRange]);

    // Stats are month-level aggregates — fetch once on mount, not on every filter.
    useEffect(() => {
        fetchInvoiceStats();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Lazy-load editor data (SOs, Proformas, DNs) only when the create tab is first opened.
    useEffect(() => {
        if (activeTab !== 'create' || editorDataLoaded.current) return;
        editorDataLoaded.current = true;
        Promise.all([
            getAllSalesOrders().catch(() => []),
            getAllProformas().catch(() => []),
            getDeliveryNotes().catch(() => []),
        ]).then(([soData, piData, dnData]) => {
            setSalesOrdersList(Array.isArray(soData) ? soData : []);
            setProformaList(Array.isArray(piData) ? piData : []);
            setDeliveryNotesList(Array.isArray(dnData) ? dnData : []);
        }).catch(err => console.error('Failed to load editor reference data', err));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeTab]);

    // Refetch when the global Branch Selector changes the active branch.
    useEffect(() => {
        const handler = () => {
            fetchInvoiceStats();
            if (activeTab === 'list') fetchInvoices();
        };
        window.addEventListener('billbull:branch-changed', handler);
        return () => window.removeEventListener('billbull:branch-changed', handler);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeTab]);

    const verifyPickingNoteAfterSave = async (savedInvoice) => {
        if (!savedInvoice?.id) {
            return null;
        }

        const expectedStatus =
            salesSettings?.salesMode === 'FAST_SALE' || salesType === 'DIRECT_SALE'
                ? 'DELIVERED'
                : 'DRAFT';

        try {
            const pickingNotes = await getPickingNotes();
            const generatedNote = pickingNotes.find(note =>
                note?.sourceDocumentType === 'SALES_INVOICE' &&
                (note?.sourceDocumentId === savedInvoice.id
                    || note?.linkedSalesInvoiceNumber === savedInvoice.invoiceNumber)
            );

            if (!generatedNote) {
                const message = `Picking note verification failed. No Picking document was found for invoice ${savedInvoice.invoiceNumber}.`;
                setPickingNoteVerification({ kind: 'error', message });
                return null;
            }

            if (generatedNote.status !== expectedStatus) {
                const message = `Picking note created, but status is ${generatedNote.status} instead of expected ${expectedStatus} for invoice ${savedInvoice.invoiceNumber}.`;
                setPickingNoteVerification({ kind: 'error', message });
                return generatedNote;
            }

            setPickingNoteVerification({
                kind: 'success',
                message: `Picking note ${generatedNote.dnNumber} verified as ${generatedNote.status}.`
            });
            return generatedNote;
        } catch (error) {
            console.error("Failed to verify Picking note", error);
            setPickingNoteVerification({
                kind: 'error',
                message: `Unable to verify the generated Picking note for invoice ${savedInvoice.invoiceNumber}.`
            });
            return null;
        }
    };

    // Add state for expandable rows
    const [expandedRows, setExpandedRows] = useState({});

    const toggleAllDescriptions = () => {
        if (Object.keys(expandedRows).length > 0) {
            setExpandedRows({});
        } else {
            const allExpanded = {};
            items.forEach(item => allExpanded[item.id] = true);
            setExpandedRows(allExpanded);
        }
    };

    const toggleRowDescription = (id) => {
        setExpandedRows(prev => ({ ...prev, [id]: !prev[id] }));
    };

    // ==========================================
    // CALCULATIONS
    // ==========================================
    // Total before round-off, used to derive the automatic rounding adjustment.
    // Editable invoices: live allocation (identical to what the server will save).
    // Read-only (finalized) invoices: the stored server values, never recomputed.
    const summarizeInvoice = (extras) => (isReadOnlyInvoice
        ? summarizeStoredSalesItems(items, {
            billDiscountType,
            billDiscount: billDiscountType === 'percent' ? billDiscount : 0,
            billDiscountAmount: billDiscountType === 'amount' ? billDiscount : 0,
        }, extras, vatMode)
        : summarizeSalesItems(items, makeFooterDiscount(billDiscountType, billDiscount), extras, vatMode));
    const preRoundSummary = useMemo(
        () => summarizeInvoice({ deliveryCharge, roundOff: 0 }),
        [items, billDiscount, billDiscountType, deliveryCharge, vatMode, isReadOnlyInvoice] // eslint-disable-line react-hooks/exhaustive-deps
    );
    // Auto round-off per the Sales Settings rule (mode + step). Default NEAREST 1.00.
    const autoRoundOff = useMemo(
        () => computeRoundOff(preRoundSummary.grandTotal, salesSettings?.roundingMode, salesSettings?.roundingPrecision),
        [preRoundSummary.grandTotal, salesSettings?.roundingMode, salesSettings?.roundingPrecision]
    );
    // Posted/cancelled invoices keep their saved figure (never recompute), so the
    // displayed net always matches what was posted to the ledger.
    const effectiveRoundOff = (roundOffManual || isReadOnlyInvoice) ? Number(roundOff) || 0 : autoRoundOff;

    // Keep the underlying roundOff state in sync with the auto value so the saved
    // payload and print always carry the figure actually shown on screen.
    useEffect(() => {
        if (!roundOffManual && !isReadOnlyInvoice && Number(roundOff) !== autoRoundOff) {
            setRoundOff(autoRoundOff);
        }
    }, [autoRoundOff, roundOffManual, isReadOnlyInvoice]); // eslint-disable-line react-hooks/exhaustive-deps

    const invoiceSummary = useMemo(
        () => summarizeInvoice({ deliveryCharge, roundOff: effectiveRoundOff }),
        [items, billDiscount, billDiscountType, deliveryCharge, effectiveRoundOff, vatMode, isReadOnlyInvoice] // eslint-disable-line react-hooks/exhaustive-deps
    );
    // Each line's slice of the footer discount, keyed by row id (rows render reversed).
    const footerLineById = useMemo(
        () => new Map(items.map((it, i) => [it.id, invoiceSummary.lines?.[i]])),
        [items, invoiceSummary]
    );
    const showFooterBreakdown = invoiceSummary.footerDiscountTotal > 0 && !invoiceSummary.headerOnlyFooter;
    const subTotal = invoiceSummary.grossTotal;
    const taxableSubTotal = invoiceSummary.subTotal;
    const totalDiscount = invoiceSummary.itemDiscountTotal;
    const billDiscountAmount = invoiceSummary.billDiscountAmount;
    const totalTax = invoiceSummary.tax;
    const netTotal = invoiceSummary.grandTotal;
    const totalCost = items.reduce((acc, i) => acc + ((Number(i.qty) || 0) * (Number(i.cost) || 0)), 0);
    // Margin on revenue AFTER the footer discount (it reduces what the invoice earns).
    const totalProfit = invoiceSummary.taxableTotal - totalCost;
    const marginPercent = invoiceSummary.taxableTotal > 0 ? (totalProfit / invoiceSummary.taxableTotal) * 100 : 0;

    // Calculate Outstanding
    const previousOutstanding = customerOutstanding;
    const newTotalOutstanding = (previousOutstanding + netTotal) - amountCollected;

    // Walk-in is a shared generic customer code, not a real account — it has no
    // meaningful running balance, so outstanding figures shouldn't be shown for it.
    const isWalkInCustomer = !!(selectedCustomer?.code === 'WALKIN'
        || selectedCustomer?.name?.toLowerCase().includes('walk-in')
        || selectedCustomer?.name?.toLowerCase().includes('walkin'));
    const MANDATORY_CUSTOMER_MESSAGE = "A customer is required on Sales Invoices. Please select a customer other than Walk-in Customer.";

    // ==========================================
    // HANDLERS
    // ==========================================
    const handleCreateNew = async (type = 'STANDARD_FLOW') => {
        setInvoiceId(null); // Reset ID for new creation
        setPickingNoteVerification(null);
        try {
            const nextNumber = invoiceAutoNumbering ? await getNextInvoiceNumber() : '';
            setInvoiceNo(nextNumber);
        } catch (err) {
            setInvoiceNo('');
        }
        setStatus('Draft');
        // Derive salesType from the resolved dropdown type so a blank (no-link)
        // invoice is a Direct Sale in both the UI and state.
        const newTypeUI = resolveInvoiceTypeUI({ salesType: type });
        setInvoiceTypeUI(newTypeUI);
        setSalesType(newTypeUI === 'Direct Sale' ? 'DIRECT_SALE' : 'STANDARD_FLOW');
        setInvoiceDate(new Date().toISOString().split('T')[0]);
        setDeliveryDate('');
        // BB-027: Default to Walk-In Customer for new invoices — unless Mandatory Customer is on
        // (Sales → Configure & customize), where the user must pick a real customer.
        const walkIn = salesSettings?.customerRequiredOnSalesInvoice ? null : customersList.find(c =>
            c.name?.toLowerCase().includes('walk-in') || c.name?.toLowerCase().includes('walkin')
        );
        setSelectedCustomer(walkIn || null);
        setExplicitPriceLevelId(null);
        setLinkedSO('');
        setLinkedDN('');
        setLinkedPI('');
        setLinkedQuotation('');
        setVatMode('EXCLUSIVE');
        setIsGeneratedFromDN(false);
        setPaymentMode('');
        setPaymentTerms('Immediate');
        setSalesperson('');
        setSalespersonEmployeeId('');
        setBranch(activeBranch?.name || defaultBranch?.name || '');
        setItems([{ id: Date.now(), code: '', name: '', unit: 'PCS', qty: 0, price: 0, disc: 0, tax: 0, taxAmt: 0, gross: 0, net: 0, cost: 0 }]);
        setBillDiscount(0);
        setDeliveryCharge(0);
        setRoundOff(0);
        setRoundOffManual(false);
        setAmountCollected(0);
        setInvoiceBalance(null);
        setCustomerOutstanding(0);
        setInvoiceNotes('');
        setTermsConditions(null);
        setBatchGuideStep(null);
        setActiveTab('create');
    };

    useEffect(() => {
        const shouldOpenCreate = location.state?.openCreate || location.state?.mode === 'create';
        if (!shouldOpenCreate || directCreateHandled.current) return;
        if (customersList.length === 0) return;

        directCreateHandled.current = true;
        handleCreateNew(location.state?.salesType || 'STANDARD_FLOW');
        window.history.replaceState({}, document.title);
    }, [customersList.length, location.state]);

    // Open a specific invoice by ID navigated from dashboard / global search
    useEffect(() => {
        const targetId = pendingOpenIdRef.current;
        if (!targetId || customersList.length === 0) return;
        pendingOpenIdRef.current = null; // consume so it doesn't re-fire
        api.get(`/api/sales/invoices/${targetId}`)
            .then(res => { handleLoadInvoice(res.data); })
            .catch(err => console.error('Failed to open invoice:', err));
    }, [customersList.length]);

    const handleSelectCustomer = async (cust) => {
        if (isReadOnlyInvoice) return;
        if (isGeneratedFromDN) return; // Prevent changing customer if locked

        setSelectedCustomer(cust);
        // A different customer starts from their own default price level.
        setExplicitPriceLevelId(null);
        const _defaultAddr = (cust.savedAddresses || []).find(a => a.isDefault);
        const _resolvedAddr = _defaultAddr
            ? [_defaultAddr.address1, _defaultAddr.address2, _defaultAddr.city, _defaultAddr.country].filter(Boolean).join(', ')
            : (cust.defaultShippingAddress || cust.shippingAddress || cust.address || '');
        setShippingAddress(_resolvedAddr);
        setIsCustomerOpen(false);
        setIsCustomerSearchOpen(false);

        // Auto-fill salesperson from customer default
        if (cust.salesman) setSalesperson(cust.salesman);

        // Auto-fill item warehouse from customer default warehouse
        if (cust.warehouse) {
            const matchedWh = warehousesList.find(w => w.name === cust.warehouse);
            if (matchedWh) {
                setItems(prev => prev.map(item => ({ ...item, warehouseId: matchedWh.id })));
            }
        }

        // Fetch real outstanding balance for this customer (QA-035)
        if (cust.code) {
            try {
                const outstandingData = await getCustomerOutstanding(cust.code);
                setCustomerOutstanding(outstandingData.outstanding || 0);
            } catch (e) {
                setCustomerOutstanding(0);
            }
        } else {
            setCustomerOutstanding(0);
        }

        // Fetch Uninvoiced DNs via axios (not raw fetch)
        try {
            const dns = await getUninvoicedDNsForCustomer(cust.code);
            if (dns && dns.length > 0) {
                setUninvoicedDNs(dns);
                setSelectedDNRows([]);
                setIsDNModalOpen(true);
            }
        } catch (e) {
            console.error("Failed to fetch uninvoiced DNs", e);
        }
    };

    // --- UNINVOICED DN MODAL HANDLERS ---
    const handleSelectAllDNs = () => {
        if (selectedDNRows.length === uninvoicedDNs.length) {
            setSelectedDNRows([]);
        } else {
            setSelectedDNRows(uninvoicedDNs.map(dn => dn.id));
        }
    };

    const handleToggleDNRow = (id) => {
        if (selectedDNRows.includes(id)) {
            setSelectedDNRows(selectedDNRows.filter(rowId => rowId !== id));
        } else {
            setSelectedDNRows([...selectedDNRows, id]);
        }
    };

    const handleProceedWithSelectedDNs = () => {
        if (selectedDNRows.length === 0) {
            alert("Please select at least one Delivery Note.");
            return;
        }

        const selectedDocs = uninvoicedDNs.filter(dn => selectedDNRows.includes(dn.id));

        // Find links
        const dnNumbers = selectedDocs.map(dn => dn.dnNumber).join(', ');
        const soNumbers = [...new Set(selectedDocs.map(dn => dn.salesOrderNo).filter(Boolean))].join(', ');

        setLinkedDN(dnNumbers);
        if (soNumbers && !linkedSO) setLinkedSO(soNumbers);
        const linkedSoDiscounts = [...new Set(selectedDocs.map(dn => dn.salesOrderNo).filter(Boolean))]
            .map(soNumber => salesOrdersList.find(s => s.soNumber === soNumber))
            .filter(Boolean);
        if (linkedSoDiscounts.length === 1) {
            const singleSO = linkedSoDiscounts[0];
            applySourceFooterDiscount(singleSO);
            // Carry SO advance
            const soAdvance = Number(singleSO.advanceAmount);
            if (Number.isFinite(soAdvance) && soAdvance > 0) {
                setAmountCollected(soAdvance);
                setCarriedSoAdvance(soAdvance);
            }
        }

        // Merge Items with Composite Key (productCode + unit + warehouse + price if available)
        const combinedItemsMap = new Map();

        selectedDocs.forEach(dn => {
            if (dn.items && dn.items.length > 0) {
                // Determine if we have pricing from SO
                let linkedSOData = null;
                if (dn.salesOrderNo) {
                    linkedSOData = salesOrdersList.find(s => s.soNumber === dn.salesOrderNo);
                }

                dn.items.forEach(dnItem => {
                    let price = 0;
                    let disc = 0;
                    let tax = 5;
                    let cost = 0;

                    if (linkedSOData && linkedSOData.items) {
                        const soItem = linkedSOData.items.find(si => si.itemCode === dnItem.itemCode);
                        if (soItem) {
                            price = Number(soItem.price) || 0;
                            disc = Number(soItem.discount) || 0;
                            tax = firstPresentNumber(soItem.taxRate, 5);
                            cost = Number(soItem.cost) || 0;
                        }
                    }

                    // Composite Key Strategy
                    const compositeKey = `${dnItem.itemCode}_${dnItem.unit}_${price}_${dn.warehouseId || ''}`;
                    const qty = Number(dnItem.currentQty) || Number(dnItem.orderedQty) || 0;

                    if (combinedItemsMap.has(compositeKey)) {
                        const existing = combinedItemsMap.get(compositeKey);
                        existing.qty += qty;
                        // For FOC we could do existing.foc += Number(dnItem.foc) if available
                    } else {
                        combinedItemsMap.set(compositeKey, {
                            id: Date.now() + Math.random(),
                            code: dnItem.itemCode || '',
                            image: dnItem.primaryImage || dnItem.image || dnItem.thumbnailUrl || dnItem.imageUrl || '',
                            name: dnItem.description || '',
                            unit: dnItem.unit || 'PCS',
                            qty: qty,
                            price: price,
                            cost: cost,
                            disc: disc,
                            tax: tax,
                            taxAmt: 0, // Recalculated below
                            gross: 0,
                            net: 0,
                            foc: Number(dnItem.foc) || 0,
                            warehouseId: dn.warehouseId || '',
                            gp: 0
                        });
                    }
                });
            }
        });

        // Calculate rows for the merged items
        const mergedArray = Array.from(combinedItemsMap.values()).map(item => calculateRow(item));

        setItems(mergedArray);
        setIsGeneratedFromDN(true);
        setIsDNModalOpen(false);
    };

    const handleProceedManually = () => {
        setIsDNModalOpen(false);
    };

    // ===========================================
    // AUTO-FILL FROM LINKED DOCUMENTS
    // ===========================================
    const handleSOChange = (soNumber) => {
        if (isReadOnlyInvoice) return;
        setLinkedSO(soNumber);
        if (!soNumber) {
            setBillDiscount(0);
            return;
        }

        const so = salesOrdersList.find(s => s.soNumber === soNumber);
        if (so) {
            applySourceFooterDiscount(so);
            setDeliveryCharge(Number(so.deliveryCharge) || 0);
            if (so.salespersonEmployeeId) {
                setSalespersonEmployeeId(String(so.salespersonEmployeeId));
                if (so.salespersonName) setSalesperson(so.salespersonName);
            }
            // Resolve full customer master so the panel renders phone/balance/TRN/savedAddresses.
            const matched = resolveCustomer(
                { customerCode: so.customerCode, customerName: so.customerName },
                customersList
            );
            {
                const resolved = matched || { code: so.customerCode, name: so.customerName };
                setSelectedCustomer(resolved);
                if (resolved?.code) {
                    getCustomerOutstanding(resolved.code)
                        .then(d => setCustomerOutstanding(d?.outstanding || 0))
                        .catch(() => setCustomerOutstanding(0));
                } else {
                    setCustomerOutstanding(0);
                }
            }

            // Auto-fill items from SO
            if (so.items && so.items.length > 0) {
                setItems(so.items.map(i => ({
                    id: Date.now() + Math.random(),
                    salesOrderItemId: i.id,
                    code: i.itemCode || '',
                    image: i.primaryImage || i.image || i.thumbnailUrl || i.imageUrl || '',
                    name: i.description || '',
                    unit: i.unit || 'PCS',
                    qty: Number(i.quantity) || 0,
                    price: Number(i.price) || 0,
                    cost: Number(i.cost) || 0,
                    disc: Number(i.discount) || 0,
                    tax: firstPresentNumber(i.taxRate, 5),
                    taxAmt: Number(i.taxAmount) || 0,
                    gross: Number(i.quantity) * Number(i.price),
                    net: Number(i.lineTotal) || 0,
                    gp: 0
                })));
            }
        }
    };

    const handleDNChange = (dnNumber) => {
        if (isReadOnlyInvoice) return;
        setLinkedDN(dnNumber);
        if (!dnNumber) {
            setBillDiscount(0);
            return;
        }

        const dn = deliveryNotesList.find(d => d.dnNumber === dnNumber);
        if (dn) {
            const matched = resolveCustomer(
                { customerCode: dn.customerCode, customerName: dn.customerName },
                customersList
            );
            {
                const resolved = matched || { code: dn.customerCode, name: dn.customerName };
                setSelectedCustomer(resolved);
                if (resolved?.code) {
                    getCustomerOutstanding(resolved.code)
                        .then(d => setCustomerOutstanding(d?.outstanding || 0))
                        .catch(() => setCustomerOutstanding(0));
                } else {
                    setCustomerOutstanding(0);
                }
            }

            // Auto-fill SO if linked
            if (dn.salesOrderNo) {
                setLinkedSO(dn.salesOrderNo);

                // Get pricing from the linked Sales Order
                const linkedSO = salesOrdersList.find(s => s.soNumber === dn.salesOrderNo);

                if (linkedSO && linkedSO.items && linkedSO.items.length > 0) {
                    applySourceFooterDiscount(linkedSO);
                    // Carry SO advance so invoice shows pre-paid amount
                    const soAdvance = Number(linkedSO.advanceAmount);
                    if (Number.isFinite(soAdvance) && soAdvance > 0) {
                        setAmountCollected(soAdvance);
                        setCarriedSoAdvance(soAdvance);
                    }
                    // Stock lines come from the DN (with delivered qty); service
                    // lines come from the SO (since they're never on the DN — see
                    // DeliveryNoteService.mapToEntity QA-001 filter). The customer
                    // still needs to be billed for both halves on one invoice.
                    const dnStockItems = dn.items.map(dnItem => {
                        const soItem = linkedSO.items.find(si =>
                            (dnItem.salesOrderItemId && si.id === dnItem.salesOrderItemId)
                            || (dnItem.sourceLineId && si.id === dnItem.sourceLineId)
                            || si.itemCode === dnItem.itemCode);

                        const qty = Number(dnItem.currentQty) || Number(dnItem.orderedQty) || 0;
                        const price = firstPresentNumber(dnItem.price, soItem?.price);
                        const disc = firstPresentNumber(dnItem.disc, dnItem.discount, soItem?.discount);
                        const tax = firstPresentNumber(dnItem.tax, dnItem.taxRate, soItem?.taxRate, 5);
                        const cost = firstPresentNumber(dnItem.cost, soItem?.cost);
                        const { gross, taxAmt, net, taxableAmount } = calculateLineAmounts({ qty, price, disc, tax });

                        return {
                            id: Date.now() + Math.random(),
                            salesOrderItemId: dnItem.salesOrderItemId || soItem?.id || null,
                            code: dnItem.itemCode || '',
                            image: dnItem.primaryImage || dnItem.image || dnItem.thumbnailUrl || dnItem.imageUrl || '',
                            name: dnItem.description || '',
                            desc: dnItem.description || '',
                            unit: dnItem.unit || 'PCS',
                            qty: qty,
                            price: price,
                            cost: cost,
                            disc: disc,
                            tax: tax,
                            taxAmt: taxAmt,
                            taxableAmount: taxableAmount,
                            gross,
                            net: net,
                            gp: 0,
                            binId: dnItem.binId || null,
                            productType: (soItem?.productType || dnItem.productType || 'STOCK').toUpperCase(),
                            batchControlled: Boolean(dnItem.batchControlled),
                            fefoEnabled: dnItem.fefoEnabled != null ? Boolean(dnItem.fefoEnabled) : true,
                            minExpiryDaysForSale: Number(dnItem.minExpiryDaysForSale) || 0,
                            baseRequiredQuantity: Number(dnItem.baseRequiredQuantity) || 0,
                            batchSelectedQuantity: Number(dnItem.batchSelectedQuantity) || 0,
                            batchSelectionMode: dnItem.batchSelectionMode || 'AUTO_FEFO',
                            batchSelections: Array.isArray(dnItem.batchSelections) ? dnItem.batchSelections : []
                        };
                    });

                    // QA-001: append SO service lines that aren't on the DN.
                    const dnCodes = new Set(dn.items.map(i => i.itemCode));
                    const soServiceLines = linkedSO.items
                        .filter(si => (si.productType || '').toUpperCase() === 'SERVICE'
                                      && !dnCodes.has(si.itemCode))
                        .map(si => {
                            const qty = Number(si.quantity) || 0;
                            const price = Number(si.price) || 0;
                            const disc = Number(si.discount) || 0;
                            const tax = firstPresentNumber(si.taxRate, 5);
                            const cost = Number(si.cost) || 0;
                            const { gross, taxAmt, net, taxableAmount } = calculateLineAmounts({ qty, price, disc, tax });
                            return {
                                id: Date.now() + Math.random(),
                                salesOrderItemId: si.id || null,
                                code: si.itemCode || '',
                                image: si.image || '',
                                name: si.itemName || si.description || '',
                                desc: si.description || si.itemName || '',
                                unit: si.unit || 'PCS',
                                qty, price, cost, disc, tax, taxAmt, gross, net, taxableAmount,
                                gp: 0,
                                binId: null,
                                productType: 'SERVICE',
                                batchControlled: false,
                                fefoEnabled: true,
                                minExpiryDaysForSale: 0,
                                baseRequiredQuantity: 0,
                                batchSelectedQuantity: 0,
                                batchSelectionMode: 'AUTO_FEFO',
                                batchSelections: []
                            };
                        });

                    setItems([...dnStockItems, ...soServiceLines]);
                    setIsGeneratedFromDN(true);
                    return; // Exit early since we got pricing from SO
                }
            }

            // Fallback: Auto-fill items from DN pricing when no SO is linked.
            if (dn.items && dn.items.length > 0) {
                setItems(dn.items.map(i => {
                    const qty = Number(i.currentQty) || Number(i.orderedQty) || 0;
                    const price = firstPresentNumber(i.price);
                    const disc = firstPresentNumber(i.disc, i.discount);
                    const tax = firstPresentNumber(i.tax, i.taxRate, 5);
                    const cost = firstPresentNumber(i.cost);
                    const { gross, taxAmt, net, taxableAmount } = calculateLineAmounts({ qty, price, disc, tax });

                    return {
                        id: Date.now() + Math.random(),
                        salesOrderItemId: i.salesOrderItemId || null,
                        code: i.itemCode || '',
                        image: i.primaryImage || i.image || i.thumbnailUrl || i.imageUrl || '',
                        name: i.description || '',
                        desc: i.description || '',
                        unit: i.unit || 'PCS',
                        qty,
                        price,
                        cost,
                        disc,
                        tax,
                        taxAmt,
                        gross,
                        net,
                        gp: 0,
                        binId: i.binId || null,
                        batchControlled: Boolean(i.batchControlled),
                        fefoEnabled: i.fefoEnabled != null ? Boolean(i.fefoEnabled) : true,
                        minExpiryDaysForSale: Number(i.minExpiryDaysForSale) || 0,
                        baseRequiredQuantity: Number(i.baseRequiredQuantity) || 0,
                        batchSelectedQuantity: Number(i.batchSelectedQuantity) || 0,
                        batchSelectionMode: i.batchSelectionMode || 'AUTO_FEFO',
                        batchSelections: Array.isArray(i.batchSelections) ? i.batchSelections : []
                    };
                }));
                setIsGeneratedFromDN(true);
            }
        }
    };

    const handlePIChange = (piNumber) => {
        setLinkedPI(piNumber);
        if (!piNumber) {
            setBillDiscount(0);
            return;
        }

        const pi = proformaList.find(p => p.piNumber === piNumber || p.proformaNo === piNumber);
        if (pi) {
            const matched = resolveCustomer(
                { customerCode: pi.customerCode, customerName: pi.customerName },
                customersList
            );
            {
                const resolved = matched || { code: pi.customerCode, name: pi.customerName };
                setSelectedCustomer(resolved);
                if (resolved?.code) {
                    getCustomerOutstanding(resolved.code)
                        .then(d => setCustomerOutstanding(d?.outstanding || 0))
                        .catch(() => setCustomerOutstanding(0));
                } else {
                    setCustomerOutstanding(0);
                }
            }

            // Auto-fill SO if linked
            if (pi.salesOrderNo) {
                setLinkedSO(pi.salesOrderNo);
            }
            applySourceFooterDiscount(pi);

            // Auto-fill items from PI
            if (pi.items && pi.items.length > 0) {
                setItems(pi.items.map(i => ({
                    id: Date.now() + Math.random(),
                    salesOrderItemId: i.salesOrderItemId || null,
                    code: i.itemCode || '',
                    image: i.image || '',
                    desc: i.description || '',
                    name: i.description || '',
                    unit: i.unit || 'PCS',
                    qty: Number(i.quantity) || 0,
                    price: Number(i.price) || 0,
                    cost: 0,
                    disc: 0,
                    tax: firstPresentNumber(i.taxPercent, 5),
                    taxAmt: 0,
                    gross: Number(i.quantity) * Number(i.price),
                    net: Number(i.lineTotal) || 0,
                    gp: 0
                })));
            }
        }
    };

    const calculateRow = (item, vatModeOverride) => {
        const effectiveVatMode = vatModeOverride || vatMode;
        const qty = Number(item.qty) || 0;
        const price = Number(item.price) || 0;
        const focQty = Number(item.foc) || 0;
        const discPercent = Number(item.disc) || 0;
        const taxPercent = Number(item.tax) || 0;
        const costVal = Number(item.cost) || 0;

        const grossAmount = price * qty;
        let focDeduction = 0;

        if (focQty > 0 && item.focUnit && item.unitConversions) {
            const sellingUnit = item.unit;
            const focUnit = item.focUnit;

            if (sellingUnit === focUnit) {
                focDeduction = price * focQty;
            } else {
                const focConversion = item.unitConversions[focUnit] || 1;
                const sellingConversion = item.unitConversions[sellingUnit] || 1;
                const focInBaseUnit = focQty * focConversion;
                const focInSellingUnit = focInBaseUnit / sellingConversion;
                focDeduction = price * focInSellingUnit;
            }
        }

        const preDiscountAmount = Math.max(0, grossAmount - focDeduction);
        const discountAmount = preDiscountAmount * (discPercent / 100);
        const netAfterDiscount = preDiscountAmount - discountAmount;
        // VAT mode drives whether tax is added on top (EXCLUSIVE) or
        // extracted out of the entered price (INCLUSIVE).
        const { taxableAmount, taxAmount, total: netAmount } = computeLineTaxTotals({
            netAfterDiscount,
            taxPercent,
            vatMode: effectiveVatMode,
        });

        const salesExTax = taxableAmount;
        const totalCost = qty * costVal;
        const profit = salesExTax - totalCost;
        const gpPercent = salesExTax > 0 ? (profit / salesExTax) * 100 : 0;

        return {
            ...item,
            qty,
            price,
            foc: focQty,
            disc: discPercent,
            tax: taxPercent,
            taxAmt: taxAmount,
            gross: grossAmount,
            net: netAmount,
            taxableAmount,
            gp: gpPercent
        };
    };

    // Recompute every line whenever the document VAT mode flips.
    useEffect(() => {
        setItems(prev => prev.map(item => calculateRow(item)));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [vatMode]);

    const handleItemChange = (id, field, value) => {
        if (isReadOnlyInvoice) return;
        setItems(items.map(item => {
            if (item.id === id) {
                let updatedItem = { ...item, [field]: value };
                // BB-025: Do not auto-compute cost from price; keep existing cost value

                // A hand-typed price is kept when the price level changes.
                if (field === 'price' && Number(value) !== Number(item.price)) {
                    updatedItem.priceOverridden = true;
                }
                // A level-priced line re-resolves in its new unit.
                if (field === 'unit' && item.priceLevelAuto && !item.priceOverridden
                    && item.priceLevelKey && item.priceLevelKey !== 'default') {
                    updatedItem.priceLevelKey = '__unit_changed__';
                }

                // ✅ If unit is being changed, recalculate price based on conversion
                if (field === 'unit' && item.unitConversions) {
                    const newUnit = value;
                    updatedItem.price = resolveUnitAmount({
                        targetUnit: newUnit,
                        amountMap: item.unitPrices,
                        unitConversions: item.unitConversions,
                        currentUnit: item.unit,
                        currentAmount: item.price,
                        fallbackAmount: item.retailPrice ?? item.sellingPrice ?? item.price
                    });

                    // BB-025: Do not auto-compute cost from price on unit change
                }

                updatedItem = calculateRow(updatedItem);
                return updatedItem;
            }
            return item;
        }));
    };

    // A repeat add of an item stacks onto its existing line (qty + n) when price,
    // discount, tax, unit and warehouse all match; its batches/serials are then
    // allocated across that one line. Not when the user is replacing a filled
    // row in place, nor on invoices generated from Delivery Notes.
    const stackTargetFor = (newItem, targetRowId) => {
        if (isGeneratedFromDN) return null;
        if (targetRowId != null) {
            const target = items.find(it => it.id === targetRowId);
            if (target && !isBlankInvoiceRow(target)) return null;
        }
        return findStackableLine(items, newItem);
    };

    const stackOntoLine = (line, qty) => {
        const added = Number(qty) || 1;
        setItems(prev => addQtyToLine(prev, line.id, added).map(it => (it.id === line.id ? calculateRow(it) : it)));
        const nextQty = Math.round(((Number(line.qty) || 0) + added) * 1e6) / 1e6;
        toast.success(`${line.name || line.code}: qty ${nextQty} ${line.unit || ''}`.trim(), { id: `stack-${line.id}`, duration: 1800 });
    };

    // ✅ PRODUCT SELECTOR HANDLER
    const handleAddSingleProduct = (product) => {
        if (isReadOnlyInvoice) return;
        const defaultUnit = getDefaultProductUnit(product);
        // Use explicit null/undefined checks so that a master price of 0 does not
        // fall through to a sellingPrice from a different data path.
        // Master price is driven by the configured Sales Item Price Policy
        // (RETAIL / MAX_SALE / MIN_SALE) from Sales Settings. The picker
        // falls back to retail → selling → 0 when the configured field is
        // missing on this product, so item-add never produces a zero by
        // surprise.
        const policy = salesSettings?.salesItemPricePolicy;
        const masterPrice = pickSalesItemPrice(product, policy);
        // When the user explicitly opts into Max/Min as the default, the
        // configured master price wins over per-packing unitPrices. For the
        // legacy RETAIL policy we keep the unit-aware behaviour so existing
        // packing-level prices continue to apply.
        const price = isPolicyOverridingPackings(policy)
            ? masterPrice
            : resolveUnitAmount({
                targetUnit: defaultUnit,
                amountMap: product.unitPrices,
                unitConversions: product.unitConversions,
                fallbackAmount: masterPrice
            });
        const disc = parseFloat(product.maxDiscount) || 0;
        const tax = resolveLineTaxRate(product, branchDefaultVatRate, branchTaxEnabled);
        // Only carry through cost if the master explicitly has a non-null value
        const rawCost = product.cost != null ? parseFloat(product.cost) : NaN;
        const cost = !isNaN(rawCost) ? rawCost : 0;

        const rawItem = {
            id: Date.now() + Math.random(),
            code: product.code || product.itemCode || '',
            productId: product.id ?? null,
            // Priced from the product master: follows the invoice's price level.
            priceLevelAuto: true,
            barcode: product.barcode || '',
            image: product.primaryImage || product.image || product.thumbnailUrl || product.imageUrl || '',
            name: product.name || '',
            desc: product.name || product.description || '',
            sku: product.sku || '',
            brand: product.brandName || product.brand?.name || (typeof product.brand === 'string' ? product.brand : ''),
            shortDesc: product.shortDesc || '',
            detailedDesc: product.detailedDesc || '',
            localName: product.localName || '',
            unit: defaultUnit,
            qty: 1,
            price: price,
            foc: 0,
            focUnit: defaultUnit,
            availableUnits: product.availableUnits || ['PCS'],
            unitConversions: product.unitConversions || {},
            unitPrices: product.unitPrices || {},
            retailPrice: masterPrice,
            sellingPrice: masterPrice,
            disc: disc,
            tax: tax,
            taxAmt: 0,
            gross: 0,
            net: 0,
            cost: cost,
            gp: 0,
            remarks: product.detailedDesc || product.description || '',
            warehouseId: defaultBranch?.defaultWarehouseId || (warehousesList.length > 0 ? warehousesList[0].id : ''),
            // QA-001: SERVICE products can never be batch-controlled (no inventory).
            productType: (product.productType || 'STOCK').toUpperCase(),
            batchControlled: (product.productType || '').toUpperCase() !== 'SERVICE'
                && Boolean(product.batchControlled ?? product.isBatch ?? product.batch),
            fefoEnabled: product.fefoEnabled != null ? Boolean(product.fefoEnabled) : true,
            minExpiryDaysForSale: Number(product.minExpiryDaysForSale) || 0,
            batchSelectedQuantity: 0,
            batchSelections: []
        };

        const newItem = calculateRow(rawItem);

        // ✅ Trigger sidebar fetch immediately
        if (newItem.code) {
            fetchItemContext(newItem.code);
        }

        // QA-FAST-ENTRY: replace-in-place when triggered by inline row search.
        const targetRowId = pendingFastEntryRowId;

        // Same item already on the invoice: stack onto that line instead of a new row.
        const stackOnto = stackTargetFor(newItem, targetRowId);
        if (stackOnto) {
            stackOntoLine(stackOnto, newItem.qty);
            setPendingFastEntrySearch('');
            setPendingFastEntryRowId(null);
            setIsProductSelectorOpen(false);
            setTimeout(() => {
                const qtyEl = document.getElementById(`qty-${stackOnto.id}`);
                if (qtyEl) { qtyEl.focus(); qtyEl.select?.(); }
            }, 100);
            return;
        }

        setItems(prev => {
            if (targetRowId != null) {
                return prev.map(it => it.id === targetRowId ? { ...newItem, id: targetRowId } : it);
            }
            return placeEntryLine(prev, newItem, isBlankInvoiceRow);
        });
        const filledItem = { ...newItem, id: targetRowId != null ? targetRowId : newItem.id };
        setPendingFastEntrySearch('');
        setPendingFastEntryRowId(null);

        setIsProductSelectorOpen(false); // ✅ Close modal after adding
        setTimeout(() => {
            const qtyEl = document.getElementById(`qty-${filledItem.id}`);
            if (qtyEl) { qtyEl.focus(); qtyEl.select?.(); }
        }, 100);
    };

    const handleFastEntryAdd = (product, qty, price, disc) => {
        if (isReadOnlyInvoice) return;
        const defaultUnit = getDefaultProductUnit(product);
        const tax = resolveLineTaxRate(product, branchDefaultVatRate, branchTaxEnabled);
        const cost = product.cost != null ? parseFloat(product.cost) : 0;
        const rawItem = {
            id: Date.now() + Math.random(),
            code: product.code || '',
            productId: product.id ?? null,
            // Follows the price level only when the user kept the master price the entry offered.
            priceLevelAuto: Number(price) === Number(pickSalesItemPrice(product, salesSettings?.salesItemPricePolicy)),
            barcode: product.barcode || '',
            image: product.primaryImage || product.image || '',
            name: product.name || '',
            shortDesc: product.shortDesc || '',
            detailedDesc: product.detailedDesc || '',
            desc: product.name || product.description || '',
            unit: defaultUnit,
            qty,
            price,
            foc: 0,
            focUnit: defaultUnit,
            availableUnits: product.availableUnits || ['PCS'],
            unitConversions: product.unitConversions || {},
            unitPrices: product.unitPrices || {},
            retailPrice: price,
            sellingPrice: price,
            disc,
            tax,
            taxAmt: 0,
            gross: 0,
            net: 0,
            cost,
            gp: 0,
            remarks: product.detailedDesc || product.description || '',
            warehouseId: defaultBranch?.defaultWarehouseId || (warehousesList.length > 0 ? warehousesList[0].id : ''),
            batchControlled: Boolean(product.batchControlled ?? product.isBatch ?? product.batch),
            fefoEnabled: product.fefoEnabled != null ? Boolean(product.fefoEnabled) : true,
            minExpiryDaysForSale: Number(product.minExpiryDaysForSale) || 0,
            batchSelectedQuantity: 0,
            batchSelections: []
        };
        const newItem = calculateRow(rawItem);
        if (newItem.code) fetchItemContext(newItem.code);
        const stackOnto = stackTargetFor(newItem, null);
        if (stackOnto) {
            stackOntoLine(stackOnto, newItem.qty);
            return;
        }
        setItems(prev => {
            return placeEntryLine(prev, newItem, isBlankInvoiceRow);
        });
    };

    const handleAddItem = () => {
        if (isReadOnlyInvoice) return;
        setItems([...items, createBlankInvoiceItem()]);
    };

    const handleDeleteItem = (id) => {
        if (isReadOnlyInvoice) return;
        const nextItems = items.filter(i => i.id !== id);
        setItems(nextItems.length > 0 ? nextItems : [createBlankInvoiceItem()]);
    };


    // Open the review-before-commit preview. Runs only the cheap front-end
    // guards here; the heavy stock/credit checks stay in handleSave and fire
    // when the preview's primary button is pressed.
    const openPreview = (mode = 'Draft') => {
        if (isReadOnlyInvoice) {
            alert(normalizedInvoiceStatus === "CANCELLED" ? "This invoice is cancelled and cannot be changed." : "This invoice is view-only because it has already been completed.");
            return;
        }
        if (!selectedCustomer) { alert("Please select a customer"); return; }
        if (priceLevelPending) { toast.error("Prices are being updated for the selected price level. Please try again in a moment."); return; }
        if (salesSettings?.customerRequiredOnSalesInvoice && isWalkInCustomer) {
            alert(MANDATORY_CUSTOMER_MESSAGE);
            return;
        }
        if (!invoiceAutoNumbering && !invoiceNo.trim()) {
            alert("Please enter an invoice number.");
            return;
        }
        const hasItems = items.some(i => i && (i.code || i.name) && Number(i.qty) > 0);
        if (!hasItems) { alert("Add at least one item before saving."); return; }

        if (mode === 'Confirmed' && salesType === 'DIRECT_SALE') {
            const incompleteBatchItems = items.filter(i =>
                i && i.batchControlled &&
                Number(i.batchSelectedQuantity || 0) < Number(i.baseRequiredQuantity || i.qty || 0)
            );
            if (incompleteBatchItems.length > 0) {
                setBatchGuideStep(!invoiceId ? 'need-draft' : 'need-batches');
                return;
            }
        }

        setPreviewMode(mode);
    };

    // Fired from the preview modal's primary button — closes the preview and
    // runs the real save with the previewed status.
    const handlePreviewConfirm = async () => {
        const mode = previewMode || 'Draft';
        setPreviewMode(null);
        if (mode !== 'Confirmed') {
            await handleSave(mode);
            return;
        }
        setConfirmProgress('Validating invoice…');
        try {
            await handleSave(mode);
        } finally {
            setConfirmProgress(null);
        }
    };

    const handleSave = async (newStatus = 'Draft') => {
        if (isReadOnlyInvoice) {
            alert("This invoice is view-only because it has already been completed.");
            return;
        }
        if (!selectedCustomer) { alert("Please select a customer"); return; }
        if (priceLevelPending) { toast.error("Prices are being updated for the selected price level. Please try again in a moment."); return; }
        if (!invoiceAutoNumbering && !invoiceNo.trim()) {
            alert("Please enter an invoice number.");
            return;
        }

        const freshSettings = await getSalesSettings().catch(() => salesSettings);
        if (freshSettings) setSalesSettings(freshSettings);
        const activeSettings = freshSettings || salesSettings;

        // Mandatory Customer — re-checked against fresh settings; the backend refuses it too.
        if (activeSettings?.customerRequiredOnSalesInvoice && isWalkInCustomer) {
            alert(MANDATORY_CUSTOMER_MESSAGE);
            return;
        }

        // Zero-price policy check
        const zeroPricePolicy = activeSettings?.zeroPricePolicy ?? 'BLOCK';
        if (zeroPricePolicy !== 'ALLOW') {
            const zeroPriceItems = items.filter(i => (i.code || i.name) && Number(i.qty) > 0 && !(Number(i.price) > 0));
            if (zeroPriceItems.length > 0) {
                const names = zeroPriceItems.map(i => i.name || i.code).join(', ');
                if (zeroPricePolicy === 'BLOCK') {
                    alert(`Zero-price items are not allowed.\n\nThe following item(s) have a unit price of zero:\n${names}\n\nPlease set a price before saving.`);
                    return;
                }
                if (zeroPricePolicy === 'WARN') {
                    const proceed = window.confirm(`Some items have a zero price:\n${names}\n\nDo you want to continue saving?`);
                    if (!proceed) return;
                }
            }
        }

        // Build payload for backend
        // Resolve invoice-level warehouse ID for fallback on items that have no warehouseId
        const invoiceLevelWarehouseId =
            defaultBranch?.defaultWarehouseId ||
            (warehousesList.length > 0 ? warehousesList[0].id : null);

        const payload = {
            id: invoiceId,
            invoiceNumber: invoiceNo,
            invoiceDate: invoiceDate,
            dueDate: deliveryDate || null,

            customerCode: selectedCustomer?.code || '',
            customerName: selectedCustomer?.name || '',
            // Explicit price level only (null = customer's default); resolved again on the server.
            priceLevelId: explicitPriceLevelId,

            linkedSalesOrder: linkedSO,
            linkedDeliveryNote: linkedDN,
            linkedProforma: linkedPI,
            linkedQuotation: linkedQuotation,
            vatMode,

            paymentMode: paymentMode,
            paymentTerms: paymentTerms,
            // LEGACY, unchanged: existing reports read this free-text field and it keeps its
            // exact current behaviour (including the server's createdBy default when blank).
            salesperson: salesperson,
            // Phase 2 attribution. The server re-resolves the employee from this id and writes
            // the canonical id/code/name itself — the name above is never trusted as identity.
            // Null when the back-office toggle is off, which is the pre-Phase-2 shape.
            salespersonEmployeeId: salespersonEnabled && salespersonEmployeeId
                ? Number(salespersonEmployeeId) : null,
            salespersonEmployeeCode: salespersonEnabled && salespersonEmployeeId
                ? (salespersonOptions.find(o => String(o.id) === String(salespersonEmployeeId))?.employeeCode || null)
                : null,
            branch: branch,
            shippingAddress: shippingAddress,
            amountPaid: Number(amountCollected),
            billDiscount: billDiscountType === 'percent' ? Number(billDiscount) : 0,
            billDiscountAmount: Number(billDiscountAmount),
            billDiscountType: billDiscountType,
            billDiscountFixed: billDiscountType === 'amount' ? Number(billDiscount) : 0,
            deliveryCharge: Number(deliveryCharge) || 0,
            roundOff: Number(effectiveRoundOff) || 0,
            totalDiscount: Number(totalDiscount) + Number(billDiscountAmount),
            subTotal: Number(taxableSubTotal),
            taxableSubTotal: Number(taxableSubTotal),
            totalTax: Number(totalTax),
            netTotal: Number(netTotal),
            status: newStatus === 'Confirmed' ? 'CONFIRMED' : 'DRAFT',
            salesType: salesType,
            requirePickingNote: true,
            requestedFulfillmentType: 'Picking',
            customerNotes: invoiceNotes || '',
            termsConditions,

            // Preview of the server's allocation — the backend recomputes these and is
            // authoritative (SalesInvoiceService.applyFooterDiscountAllocation).
            items: allocateFooterDiscount(items, makeFooterDiscount(billDiscountType, billDiscount), vatMode).map(i => {
                const alloc = i.footerAllocation;
                const qty = Number(i.qty) || 1;

                return {
                    id: i.invoiceItemId || ((i.id > 1000000000000) ? null : i.id),
                    salesOrderItemId: i.salesOrderItemId || null,
                    itemCode: i.code,
                    barcode: i.barcode || '',
                    image: i.image,
                    itemName: i.name,
                    description: i.desc || '',
                    sku: i.sku || '',
                    brand: i.brand || i.brandName || '',
                    shortDesc: i.shortDesc || '',
                    detailedDesc: i.detailedDesc || '',
                    localName: i.localName || '',
                    unit: i.unit,
                    quantity: qty,
                    price: Number(i.price) || 0,
                    cost: Number(i.cost),
                    discount: Number(i.disc) || 0,
                    footerDiscount: alloc.share,
                    taxRate: Number(i.tax),
                    taxAmount: alloc.tax,
                    taxableAmount: alloc.taxable,
                    grossAmount: alloc.gross,
                    netAmount: alloc.total,
                    foc: Number(i.foc) || 0,
                    focUnit: i.focUnit || null,
                    binId: i.binId || null,
                    warehouseId: (i.warehouseId && i.warehouseId !== '')
                        ? Number(i.warehouseId)
                        : (invoiceLevelWarehouseId ? Number(invoiceLevelWarehouseId) : null)
                };
            })
        };

        // Stock check enforcement (skip for Draft saves)
        const isSourceLinkedInvoice = Boolean((linkedSO || '').trim() || (linkedDN || '').trim());
        if (newStatus !== 'Draft' && activeSettings?.stockCheckRequired && !isSourceLinkedInvoice) {
            setConfirmProgress(p => (p ? 'Checking stock availability…' : p));
            const stockIssues = [];
            for (const item of items) {
                if (!item.code) continue;
                // QA-001: service items hold no inventory — skip stock validation.
                if ((item.productType || '').toUpperCase() === 'SERVICE') continue;
                try {
                    const warehouseId = (item.warehouseId && item.warehouseId !== '')
                        ? Number(item.warehouseId)
                        : (invoiceLevelWarehouseId ? Number(invoiceLevelWarehouseId) : null);
                    const stockData = await getStockAvailability(item.code, warehouseId);
                    const locs = stockData?.locations || [];
                    const available = locs.reduce((sum, l) => sum + (Number(l.available) || 0), 0);
                    if (Number(item.qty) > available) {
                        stockIssues.push(`${item.name || item.code}: requested ${item.qty}, available ${available}`);
                    }
                } catch {
                    // skip items where stock check fails
                }
            }
            if (stockIssues.length > 0) {
                alert(`Insufficient stock for the following items:\n\n${stockIssues.join('\n')}\n\nPlease adjust quantities or disable stock check in Configure & customize.`);
                return;
            }
        }

        // Credit limit BLOCK enforcement
        if (activeSettings?.creditLimitPolicy === 'BLOCK' &&
            selectedCustomer.creditLimitAmount > 0 &&
            (customerOutstanding + netTotal) > selectedCustomer.creditLimitAmount) {
            toast.error(`Credit Limit Blocked: The projected outstanding balance (${formatCurrencyDisplay(customerOutstanding + netTotal, company)}) exceeds this customer's credit limit of ${formatCurrencyDisplay(selectedCustomer.creditLimitAmount, company)}. Please collect payment first or adjust the credit limit in the customer profile.`, { duration: 6000 });
            return;
        }

        try {
            setConfirmProgress(p => (p ? 'Saving and posting invoice…' : p));
            const savedInvoice = await saveSalesInvoice(payload);
            setInvoiceId(savedInvoice.id);
            setInvoiceNo(savedInvoice.invoiceNumber || invoiceNo);
            setStatus(savedInvoice.status);
            if (Array.isArray(savedInvoice.items)) {
                setItems(savedInvoice.items.map((i, index) => calculateRow(mapServerInvoiceItem(i, Date.now() + index))));
            }

            if (newStatus === 'Confirmed') {
                // Invoice confirmed — open AR settlement straight away. The
                // picking-note check (scans every picking note) and the list
                // refresh only update banners/the list, so they run behind
                // the modal instead of delaying it by several seconds.
                setSettlementInvoice(savedInvoice);
                verifyPickingNoteAfterSave(savedInvoice).catch(() => {});
                fetchInvoices().catch(() => {});
                fetchInvoiceStats();
                return;
            }

            if (newStatus !== 'Draft') await verifyPickingNoteAfterSave(savedInvoice);

            await fetchInvoices();
            fetchInvoiceStats();
            const hasBatchLines = Array.isArray(savedInvoice.items)
                && savedInvoice.items.some(item => item.batchControlled);
            if (newStatus === 'Draft' && salesType === 'DIRECT_SALE' && hasBatchLines) {
                setActiveTab('create');
                setBatchGuideStep('need-batches');
            } else {
                setActiveTab('list');
            }
        } catch (e) {
            console.error("Save failed", e);
            alert(e.response?.data?.message || "Failed to save Invoice. Please check inputs.");
        }
    };

    // ✅ Load existing invoice for editing
    const handleBatchSelectionSaved = async (updatedInvoice) => {
        if (updatedInvoice?.id) {
            setInvoiceId(updatedInvoice.id);
            setStatus(updatedInvoice.status || status);
            const updatedItems = (updatedInvoice.items || []).map((i, index) => calculateRow(mapServerInvoiceItem(i, Date.now() + index)));
            setItems(updatedItems);
            const allBatchesDone = updatedItems.every(i =>
                !i.batchControlled ||
                Number(i.batchSelectedQuantity || 0) >= Number(i.baseRequiredQuantity || i.qty || 0)
            );
            if (allBatchesDone) setBatchGuideStep(null);
            await fetchInvoices();
            fetchInvoiceStats();
        }
    };

    const handleLoadInvoice = (invoice) => {
        setPickingNoteVerification(null);
        setInvoiceId(invoice.id);
        setInvoiceNo(invoice.invoiceNumber);
        setInvoiceDate(invoice.invoiceDate);
        setDeliveryDate(invoice.dueDate || '');
        setSalesChannel(invoice.salesChannel || 'Retail');

        // Resolve from master so reopening a saved invoice rehydrates the customer
        // panel (phone, balance, TRN, savedAddresses) — invoice persists only code+name.
        {
            const matched = resolveCustomer(
                { customerCode: invoice.customerCode, customerName: invoice.customerName },
                customersList
            );
            setSelectedCustomer(matched || { code: invoice.customerCode, name: invoice.customerName });
        }
        // Reopen at the level it was priced at, so nothing is re-priced on load.
        setExplicitPriceLevelId(invoice.priceLevelId ?? null);

        // Fetch outstanding for this customer excluding the current invoice's own balance,
        // so "Previous Outstanding" reflects what was owed before this invoice. (QA-035)
        if (invoice.customerCode) {
            const thisInvoiceBalance = invoice.balance != null ? invoice.balance : 0;
            getCustomerOutstanding(invoice.customerCode)
                .then(data => setCustomerOutstanding(Math.max(0, (data.outstanding || 0) - thisInvoiceBalance)))
                .catch(() => setCustomerOutstanding(0));
        } else {
            setCustomerOutstanding(0);
        }

        setShippingAddress(invoice.shippingAddress || '');

        setLinkedSO(invoice.linkedSalesOrder || '');
        setLinkedDN(invoice.linkedDeliveryNote || '');
        setLinkedPI(invoice.linkedProforma || '');
        setLinkedQuotation(invoice.linkedQuotation || '');
        setVatMode(invoice.vatMode === 'INCLUSIVE' ? 'INCLUSIVE' : 'EXCLUSIVE');

        setPaymentMode(invoice.paymentMode || '');
        setPaymentTerms(invoice.paymentTerms || 'Immediate');
        setSalesperson(invoice.salesperson || 'John Doe');
        setSalespersonEmployeeId(invoice.salespersonEmployeeId ? String(invoice.salespersonEmployeeId) : '');
        setBranch(invoice.branch || defaultBranch?.name || '');

        setAmountCollected(invoice.amountPaid || 0);

        // Restore SO advance from salesOrdersList so totals block can show
        // "Advance from SO" and "Payments on Invoice" as separate lines.
        if (invoice.linkedSalesOrder) {
            const linkedSOData = salesOrdersList.find(s => s.soNumber === invoice.linkedSalesOrder);
            const soAdv = Number(linkedSOData?.advanceAmount) || 0;
            setCarriedSoAdvance(soAdv);
        } else {
            setCarriedSoAdvance(0);
        }
        applySourceFooterDiscount(invoice);
        setDeliveryCharge(Number(invoice.deliveryCharge) || 0);
        setRoundOff(Number(invoice.roundOff) || 0);
        setRoundOffManual(false);
        setInvoiceBalance(invoice.balance != null ? invoice.balance : null);
        setStatus(invoice.status || 'Draft');
        // Keep salesType in sync with the resolved dropdown type: a no-link
        // invoice has no "Standard" UI option, so it is always a Direct Sale.
        // Deriving from the UI type avoids the stored-STANDARD_FLOW/shows-Direct-Sale
        // mismatch that left the batch button disabled.
        const resolvedTypeUI = resolveInvoiceTypeUI({
            linkedSalesOrder: invoice.linkedSalesOrder || '',
            linkedDeliveryNote: invoice.linkedDeliveryNote || '',
            linkedProforma: invoice.linkedProforma || '',
            salesType: invoice.salesType || 'STANDARD_FLOW'
        });
        setInvoiceTypeUI(resolvedTypeUI);
        setSalesType(resolvedTypeUI === 'Direct Sale' ? 'DIRECT_SALE' : 'STANDARD_FLOW');
        setIsGeneratedFromDN(!!invoice.linkedDeliveryNote && invoice.status !== 'CANCELLED');

        // Map items back. Recompute each row's derived fields (taxableAmount,
        // taxAmt, net) against the invoice's OWN vatMode explicitly — the
        // `vatMode` state var may not have flushed yet (setVatMode above is
        // async), and mapServerInvoiceItem's stored taxableAmount can be stale
        // relative to whatever VAT mode the row is now being viewed under.
        if (invoice.items && invoice.items.length > 0) {
            const loadedVatMode = invoice.vatMode === 'INCLUSIVE' ? 'INCLUSIVE' : 'EXCLUSIVE';
            setItems(invoice.items.map((i, index) => calculateRow(mapServerInvoiceItem(i, Date.now() + index), loadedVatMode)));
        } else {
            setItems([createBlankInvoiceItem()]);
        }

        setInvoiceNotes(invoice.customerNotes || invoice.notes || '');
        setTermsConditions(typeof invoice.termsConditions === 'string' ? invoice.termsConditions : null);
        setActiveTab('create');
    };

    // ✅ MODAL HANDLERS
    const handleOpenPaymentModal = (invRow) => {
        // Support being called from the list (with invRow) or from the editor (no arg)
        // Check for specific properties to ensure it's not a React event object
        if (invRow && (invRow.id || invRow.invoiceNumber)) {
            handleLoadInvoice(invRow);
        }
        // Use server-side balance if available (authoritative), otherwise compute locally
        const outstanding = invoiceBalance != null
            ? invoiceBalance
            : Math.max(netTotal - amountCollected, 0);
        setModalPaymentAmount(outstanding > 0 ? outstanding.toFixed(2) : 0);
        setModalBankAccount('');
        setModalChequeDate(new Date().toISOString().split('T')[0]);
        setIsPaymentModalOpen(true);
    };

    const handleAddPaymentFromModal = async () => {
        if (!modalPaymentAmount || Number(modalPaymentAmount) <= 0) {
            alert("Please enter a valid amount.");
            return;
        }

        if (invoiceId && status !== 'Draft') {
            setIsLoading(true);
            try {
                await recordInvoicePayment(invoiceId, {
                    amount: Number(modalPaymentAmount),
                    paymentMode: modalPaymentMode,
                    paymentReference: modalPaymentRef,
                    paymentDate: modalPaymentDate,
                    ...(modalBankAccount ? { bankAccount: modalBankAccount } : {}),
                    ...(modalPaymentMode === 'Cheque' && modalChequeDate ? { chequeDate: modalChequeDate } : {})
                });
                await fetchInvoices();
                fetchInvoiceStats();
                alert("Payment recorded successfully!");
                setIsPaymentModalOpen(false);

                // Refetch to refresh current view
                const list = await getAllSalesInvoices();
                const updated = Array.isArray(list) ? list.find(i => i.id === invoiceId) : null;
                if (updated) {
                    handleLoadInvoice(updated);
                } else {
                    setActiveTab('list');
                }
            } catch (err) {
                console.error("Payment error - status:", err?.response?.status);
                console.error("Payment error - data:", JSON.stringify(err?.response?.data));
                console.error("Payment error - message:", err?.message);
                const message = err?.response?.data?.message
                    || (typeof err?.response?.data === 'string' ? err.response.data : null)
                    || err?.message
                    || "Failed to record payment. Please try again.";
                alert(message);
            } finally {
                setIsLoading(false);
            }
        } else {
            // Draft or unsaved: just update local state
            const newCollected = Number(amountCollected) + Number(modalPaymentAmount);
            setAmountCollected(newCollected);
            setIsPaymentModalOpen(false);
        }
    };

    // ── Post-confirm AR settlement handlers ──────────────────────────────
    // Record each split entry against the just-confirmed invoice via the
    // existing payment API, then return to the list.
    const handleSettlementConfirm = async (entries) => {
        const inv = settlementInvoice;
        if (!inv?.id || !Array.isArray(entries) || entries.length === 0) {
            return null;
        }
        setIsSettlementSaving(true);
        const todayStr = new Date().toISOString().split('T')[0];
        try {
            const paidEntries = entries.filter(e => e.mode !== 'Credit' && Number(e.amount) > 0);
            const hasCreditEntry = entries.some(e => e.mode === 'Credit');
            // One shared UUID links all entries of the same split transaction
            const splitGroupId = paidEntries.length > 1 ? crypto.randomUUID() : null;
            // Build combined label upfront (e.g. "Cash + Card") so the backend can
            // stamp it on the invoice without relying on a mid-transaction DB query.
            const combinedPaymentMode = splitGroupId
                ? summaryLabelForModes(paidEntries)
                : null;

            // Post each real-money entry through /payment-detailed
            for (const e of paidEntries) {
                await recordInvoicePayment(inv.id, {
                    amount: Number(e.amount),
                    paymentMode: e.mode,
                    paymentReference: e.reference || '',
                    paymentDate: todayStr,
                    ...(e.bankAccount ? { bankAccount: e.bankAccount } : {}),
                    ...(e.mode === 'Cheque' && e.chequeDate ? { chequeDate: e.chequeDate } : {}),
                    ...(splitGroupId ? { splitGroupId } : {}),
                    ...(combinedPaymentMode ? { combinedPaymentMode } : {}),
                });
            }
            // Credit entry: stamp paymentMode=Credit on the invoice (no amount)
            if (hasCreditEntry) {
                await recordInvoicePayment(inv.id, {
                    amount: 0,
                    paymentMode: 'Credit',
                    paymentReference: entries.find(e => e.mode === 'Credit')?.reference || '',
                    paymentDate: todayStr,
                });
            }
            await fetchInvoices();
            fetchInvoiceStats();

            // Refresh settlementInvoice with the post-payment state so that
            // receipt prints show the correct outstanding/balance figures.
            try {
                const refreshed = await getSalesInvoiceById(inv.id);
                if (refreshed) setSettlementInvoice(refreshed);
            } catch { /* non-fatal — receipt print will fall back gracefully */ }

            // Surface the real voucher number(s) the backend just created for
            // this invoice (mirrors the Receipts-history mapping).
            let receipts = [];
            try {
                if (paidEntries.length > 0) {
                    const sps = await getSalesPaymentsByInvoice(inv.invoiceNumber);
                    receipts = (Array.isArray(sps) ? sps : [])
                        .sort((a, b) => (Number(b.id) || 0) - (Number(a.id) || 0))
                        .slice(0, paidEntries.length)
                        .map(sp => ({
                            id: sp.id,
                            receiptNumber: sp.paymentNumber || `SP-${sp.id}`,
                            date: sp.paymentDate,
                            customerName: sp.customerName || inv.customerName,
                            amount: Number(sp.amount || 0),
                            mode: sp.paymentMode || 'Cash',
                            reference: sp.referenceNumber || '',
                            status: sp.status || 'Completed',
                        }))
                        .reverse();
                }
                // For credit settlement, surface a synthetic entry in the done-phase
                if (hasCreditEntry) {
                    receipts.push({
                        id: 'credit',
                        receiptNumber: 'On Credit',
                        date: todayStr,
                        customerName: inv.customerName,
                        amount: 0,
                        mode: 'Credit',
                        reference: entries.find(e => e.mode === 'Credit')?.reference || '',
                        status: 'On Credit',
                    });
                }
            } catch { /* number lookup is best-effort */ }

            return { receipts };
        } catch (err) {
            const message = err?.response?.data?.message
                || (typeof err?.response?.data === 'string' ? err.response.data : null)
                || err?.message
                || 'Failed to record settlement. Please try again.';
            alert(message);
            return null;
        } finally {
            setIsSettlementSaving(false);
        }
    };

    // Skip from the input phase (leave on credit) and Done from the success
    // phase both close the modal and return to the list.
    const handleSettlementSkip = () => {
        setSettlementInvoice(null);
        setBatchGuideStep(null);
        setActiveTab('list');
    };
    const handleSettlementDone = () => {
        setSettlementInvoice(null);
        setBatchGuideStep(null);
        setActiveTab('list');
    };

    // Voucher actions operate on the real ReceiptVoucher records returned after
    // recording, reusing the existing receipt-voucher print engine.
    const handleSettlementVoucherPrint = (receipt) => {
        if (!settlementInvoice || !receipt) return;
        handlePrintReceipt(receipt, settlementInvoice);
    };

    // For split payments, merge all receipts into one print instead of opening
    // separate print dialogs per receipt (only the last one would survive).
    const handlePrintAllSettlementVouchers = async (receipts = []) => {
        if (!settlementInvoice || receipts.length === 0) return;
        if (receipts.length === 1) {
            handleSettlementVoucherPrint(receipts[0]);
            return;
        }
        try {
            const templates = await getTemplatesByCategory('Receipt Voucher');
            const defaultTemplate = (templates && templates.find((t) => t.isDefault)) || (templates && templates[0]) || {
                category: 'Receipt Voucher', paperSize: 'A4', orientation: 'Portrait',
                headerContent: '', footerContent: '', termsContent: '',
                displayOptions: { showLogo: true, showCompanyDetails: true, showCustomerDetails: true, showTerms: false, showItemImage: false },
                columns: { qty: false, unitPrice: false, taxableAmount: false, tax: false, discount: false, total: true }
            };
            const totalAmount = receipts.reduce((s, r) => s + (Number(r.amount) || 0), 0);
            const invoiceTotal = Number(settlementInvoice?.invoiceTotal || settlementInvoice?.netTotal || 0);
            const balanceAfter = Math.max(0, invoiceTotal - totalAmount);
            const methodLabel = receipts.map(r => `${r.mode} ${Number(r.amount).toFixed(2)}`).join(' + ');
            const receiptNums = receipts.map(r => r.receiptNumber).filter(Boolean).join(', ');
            const mergedReceipt = {
                receiptNumber: receiptNums,
                date: receipts[0]?.date || '',
                status: 'Completed',
                session: null,
                invoiceCount: '1 invoice',
                account: null,
                bankAccount: null,
            };
            const printData = {
                receiptData: mergedReceipt,
                customerData: {
                    name: settlementInvoice?.customerName || '',
                    code: settlementInvoice?.customerCode || '',
                    address: settlementInvoice?.customerAddress || '',
                    phone: settlementInvoice?.customerPhone || '',
                    email: settlementInvoice?.customerEmail || '',
                    trn: settlementInvoice?.customerTrn || '',
                    crn: settlementInvoice?.customerCrn || '',
                },
                invoices: [{
                    ref: settlementInvoice?.invoiceNumber || '—',
                    soRef: settlementInvoice?.linkedSalesOrder || '',
                    date: settlementInvoice?.invoiceDate || '',
                    total: invoiceTotal,
                    outstanding: invoiceTotal,
                    received: totalAmount,
                    balance: balanceAfter,
                    status: balanceAfter <= 0 ? 'Fully paid' : 'Partial',
                }],
                summary: {
                    totalOutstanding: invoiceTotal,
                    discount: 0,
                    remaining: balanceAfter,
                    totalReceived: totalAmount,
                },
                payment: { method: methodLabel, depositedTo: '', chequeRef: '', chequeDate: '' },
                note: '',
                title: 'PAYMENT RECEIPT',
                docNo: receiptNums,
                date: receipts[0]?.date || '',
                customer: { name: settlementInvoice?.customerName || '' },
                totals: { subTotal: totalAmount, tax: 0, grandTotal: totalAmount, currency: company?.currencySymbol || 'AED' },
            };
            const receiptBranchId = settlementInvoice?.branchId ?? activeBranch?.id;
            const branchProfile = buildDocumentHeaderProfile({
                company, branches: availableBranches || [], branchId: receiptBranchId,
            });
            const html = await generatePrintHtmlAsync(defaultTemplate, printData, { companyProfile: branchProfile, billBullLogo });
            const title = `Payment Receipt - ${receiptNums}`;
            const titledHtml = html.replace(/<title>.*?<\/title>/i, `<title>${title}</title>`);
            printHtml(titledHtml);
        } catch (err) {
            console.error('Failed to print merged receipt voucher', err);
        }
    };

    const handleSettlementVoucherEmail = () => {
        if (!(settlementInvoice?.id || invoiceId)) {
            alert('Save the invoice before emailing a voucher.');
            return;
        }
        setIsEmailModalOpen(true);
    };

    const handleSettlementVoucherWhatsApp = (receipts = []) => {
        const phone = (customersList.find(c => c.code === selectedCustomer?.code)?.mobile)
            || selectedCustomer?.mobile || selectedCustomer?.phone || '';
        const digits = String(phone).replace(/[^0-9]/g, '');
        const nums = receipts.map(r => r.receiptNumber).filter(Boolean).join(', ');
        const total = receipts.reduce((s, r) => s + (Number(r.amount) || 0), 0);
        const msg = `AR Payment Voucher ${nums} for Invoice ${settlementInvoice?.invoiceNumber || ''}: ${formatCurrencyDisplay(total, invoiceCurrency)} received. Thank you.`;
        const url = digits
            ? `https://wa.me/${digits}?text=${encodeURIComponent(msg)}`
            : `https://wa.me/?text=${encodeURIComponent(msg)}`;
        window.open(url, '_blank');
    };

    // ✅ PRINT FUNCTIONALITY
    const [isPrinting, setIsPrinting] = useState(false);
    // Sales Invoice print templates (standard + letterhead + pre-printed) for the
    // split Print button's dropdown, and which invoice is queued for the menu.
    const [invoiceTemplates, setInvoiceTemplates] = useState([]);
    const [printMenuFor, setPrintMenuFor] = useState(null);

    // ------------------------------------------------------------------
    // QA-038: Receipts history modal — opened from the invoice list row
    // action. Fetches every receipt tied to this sales invoice from both
    // sources (sales payments by invoice number, financials receipt vouchers
    // by salesInvoiceId) and normalizes into a single list. Each row prints
    // a Receipt Voucher via the existing print template engine, with field
    // mapping aligned to the receipt voucher layout.
    // ------------------------------------------------------------------
    const handleViewReceipts = async (invoice) => {
        if (!invoice) return;
        setReceiptsInvoiceContext(invoice);
        setReceiptsForInvoice([]);
        setIsReceiptsModalOpen(true);
        setReceiptsLoading(true);
        try {
            const merged = await fetchInvoicePaymentHistory(invoice);
            setReceiptsForInvoice(merged);
        } catch (err) {
            console.error('Failed to load receipts for invoice', err);
        } finally {
            setReceiptsLoading(false);
        }
    };

    const buildReceiptVoucherPrintData = (receipt, invoice) => {
        const amount = Number(receipt.amount) || 0;
        const currencyCode = company?.currencySymbol || company?.currency || 'AED';
        const invoiceTotal = Number(invoice?.invoiceTotal || invoice?.netTotal || 0);
        // Use invoice.balance as the authoritative pre-payment outstanding.
        // invoice.balance is the remaining balance at the point the invoice object was loaded —
        // if loaded before this payment it equals (invoiceTotal - priorPayments - soAdvance),
        // which is correct. The old formula (invoiceTotal - (amountPaid - amount)) broke when
        // amountPaid already included a carried SO advance, yielding an inflated previous paid.
        const invoiceBalance = invoice?.balance != null ? Number(invoice.balance) : null;
        const outstandingBefore = invoiceBalance != null
            ? Math.max(0, invoiceBalance + amount)
            : Math.max(0, invoiceTotal - Math.max(0, Number(invoice?.amountPaid || 0) - amount));
        const balanceAfter = Math.max(0, outstandingBefore - amount);
        return {
            // Rich receipt layout data (used by renderCustomerPaymentReceiptHtml)
            receiptData: {
                receiptNumber: receipt.receiptNumber || '',
                date: receipt.date || '',
                status: receipt.status || 'Completed',
                session: null,
                invoiceCount: '1 invoice',
                account: null,
                bankAccount: receipt.bankName || null,
            },
            customerData: {
                name: receipt.customerName || invoice?.customerName || '',
                code: invoice?.customerCode || '',
                address: invoice?.customerAddress || '',
                phone: invoice?.customerPhone || '',
                email: invoice?.customerEmail || '',
                trn: invoice?.customerTrn || '',
                crn: invoice?.customerCrn || '',
            },
            invoices: [{
                ref: invoice?.invoiceNumber || receipt.linkedInvoice || '—',
                soRef: invoice?.linkedSalesOrder || '',
                date: invoice?.invoiceDate || '',
                total: invoiceTotal,
                outstanding: outstandingBefore,
                received: amount,
                balance: balanceAfter,
                status: balanceAfter <= 0 ? 'Fully paid' : 'Partial',
            }],
            summary: {
                totalOutstanding: outstandingBefore,
                discount: 0,
                remaining: balanceAfter,
                totalReceived: amount,
            },
            payment: {
                method: receipt.mode || '',
                depositedTo: receipt.bankName || '',
                chequeRef: receipt.reference || '',
                chequeDate: receipt.chequeDate || '',
            },
            note: '',
            // Fallback fields for generic renderer
            title: 'PAYMENT RECEIPT',
            docNo: receipt.receiptNumber,
            date: receipt.date,
            customer: { name: receipt.customerName || invoice?.customerName || '' },
            totals: { subTotal: amount, tax: 0, grandTotal: amount, currency: currencyCode },
            summaryAmount: { label: 'Amount Received', value: amount, currency: currencyCode },
            meta: { status: receipt.status || 'Completed', paymentMode: receipt.mode || '' },
        };
    };

    const handlePrintReceipt = async (receipt, invoiceContext = receiptsInvoiceContext) => {
        try {
            const templates = await getTemplatesByCategory('Receipt Voucher');
            const defaultTemplate = (templates && templates.find((t) => t.isDefault)) || (templates && templates[0]) || {
                category: 'Receipt Voucher',
                paperSize: 'A4',
                orientation: 'Portrait',
                headerContent: '',
                footerContent: '',
                termsContent: '',
                displayOptions: { showLogo: true, showCompanyDetails: true, showCustomerDetails: true, showTerms: false, showItemImage: false },
                columns: { qty: false, unitPrice: false, taxableAmount: false, tax: false, discount: false, total: true }
            };

            const printData = buildReceiptVoucherPrintData(receipt, invoiceContext);
            // Use the originating invoice's branch so reprints carry the right
            // header even when an admin is viewing under a different branch.
            const receiptBranchId = receipt?.branchId ?? invoiceContext?.branchId ?? activeBranch?.id;
            const branchProfile = buildDocumentHeaderProfile({
                company,
                branches: availableBranches || [],
                branchId: receiptBranchId,
            });
            const html = await generatePrintHtmlAsync(defaultTemplate, printData, { companyProfile: branchProfile, billBullLogo });

            const title = generateDocFilename(
                'Receipt Voucher',
                receipt.receiptNumber,
                receipt.customerName || invoiceContext?.customerName || '',
                receipt.date,
                company?.currencySymbol || company?.currency || ''
            );
            const titledHtml = html.replace(/<title>.*?<\/title>/i, `<title>${title}</title>`);
            printHtml(titledHtml);
        } catch (err) {
            console.error('Failed to print receipt voucher', err);
        }
    };

    // QA-040: build the print payload for the currently-open invoice (form
    // state). Reused by the Send-Email modal so the emailed Sales Invoice
    // mirrors what Print produces. Print's own handler keeps its richer
    // dual-mode (list-row vs form) logic; this covers the form path only.
    const buildCurrentInvoicePrintData = () => {
        const custCode = selectedCustomer?.code;
        const fullCustomer = customersList.find(c => c.code === custCode);
        const invoiceBranchId = activeBranch?.id;
        const printBranch = availableBranches?.find(b => b.id === invoiceBranchId) || activeBranch || {};
        const resolvedBillDiscount = Number(billDiscount) || 0;
        const resolvedDeliveryCharge = Number(deliveryCharge) || 0;
        const resolvedRoundOff = Number(effectiveRoundOff) || 0;
        // Same summary the screen shows, so print == screen (live or stored values).
        const resolvedSummary = invoiceSummary;

        return {
            title: getInvoiceDocumentTitle(resolvedSummary),
            docNo: invoiceNo,
            date: invoiceDate,
            vatMode,
            customer: {
                name: selectedCustomer?.name || '',
                address: fullCustomer?.address || fullCustomer?.defaultShippingAddress || '',
                shippingAddress: shippingAddress || fullCustomer?.shippingAddress || fullCustomer?.defaultShippingAddress || '',
                phone: fullCustomer?.mobile || fullCustomer?.phone || '',
                email: fullCustomer?.email || '',
                trn: fullCustomer?.trn
            },
            items: (items || []).map((i, idx) => ({
                code: i.itemCode || i.code,
                name: i.itemName || i.name || '',
                desc: i.description || i.shortDescription || i.desc || '',
                sku: i.sku || i.productSku || '',
                brand: i.brand || i.brandName || '',
                shortDesc: i.shortDesc || '',
                detailedDesc: i.detailedDesc || '',
                localName: i.localName || i.productLocalName || '',
                barcode: i.barcode || i.itemBarcode || '',
                salesPerson: salesperson || '',
                location: branch || '',
                unit: i.unit,
                qty: Number(i.quantity || i.qty),
                price: Number(i.price),
                disc: Number(i.discount || i.disc),
                tax: Number(i.taxRate || i.tax),
                // Post-footer line money from the allocation, so printed lines add up
                // to the printed totals.
                ...printLineMoney(resolvedSummary.lines?.[idx], i),
                image: i.image || i.imageUrl ? getImageUrl(i.image || i.imageUrl) : '',
                batchSelections: Array.isArray(i.batchSelections) ? i.batchSelections : [],
                batchNumber: Array.isArray(i.batchSelections)
                    ? i.batchSelections.map(batch => batch.batchNumber).filter(Boolean).join(', ')
                    : (i.batchNumber || ''),
                batchNumbers: Array.isArray(i.batchSelections)
                    ? i.batchSelections.map(batch => batch.batchNumber).filter(Boolean).join(', ')
                    : '',
                expiry: i.expiry || i.expiryDate || ''
            })),
            totals: {
                subTotal: resolvedSummary.grossTotal,
                taxableAmount: resolvedSummary.taxableTotal,
                tax: resolvedSummary.tax,
                grandTotal: resolvedSummary.grandTotal,
                currency: company?.currencySymbol || company?.currency || 'AED',
                billDiscount: billDiscountType === 'percent' ? resolvedBillDiscount : 0,
                billDiscountAmount: (resolvedSummary.itemDiscountTotal || 0) + (resolvedSummary.billDiscountAmount || 0),
                discountAmount: (resolvedSummary.itemDiscountTotal || 0) + (resolvedSummary.billDiscountAmount || 0),
                itemDiscountAmount: resolvedSummary.itemDiscountTotal || 0,
                footerDiscountAmount: resolvedSummary.billDiscountAmount || 0,
                deliveryCharge: resolvedDeliveryCharge,
                roundOff: resolvedRoundOff
            },
            meta: {
                status,
                paymentTerm: paymentTerms,
                dueDate: '',
                linkedSalesOrder: linkedSO || '',
                linkedDeliveryNote: linkedDN || '',
                linkedProforma: linkedPI || '',
                location: branch || printBranch.name || '',
                locationStore: branch || printBranch.name || printBranch.code || '',
                warehouse: printBranch.defaultWarehouseName || '',
                deliveryTerms: '',
                salesPerson: salesperson || '',
                notes: invoiceNotes || '',
                // The invoice's own terms replace the template's (undefined → template terms).
                terms: termsConditions ?? undefined,
                // Read by the styled invoice layouts only (Pay Mode / Balance Due);
                // kept out of totals so standard templates print unchanged.
                paymentMode: paymentMode || '',
                amountPaid: Number(amountCollected) || 0
            }
        };
    };

    // Snapshot of the current editor form as a print-source object (same shape
    // handlePrintClick uses for an unsaved invoice). Shared by Print and the
    // review preview so both render from identical data.
    const buildCurrentFormPrintSource = () => ({
        invoiceNumber: invoiceNo,
        invoiceDate,
        customerCode: selectedCustomer?.code,
        customerName: selectedCustomer?.name,
        linkedSalesOrder: linkedSO,
        linkedDeliveryNote: linkedDN,
        linkedProforma: linkedPI,
        branch,
        paymentMode,
        items,
        subTotal: taxableSubTotal,
        totalTax,
        invoiceTotal: netTotal,
        amountPaid: amountCollected,
        vatMode,
        taxInclusive: vatMode === 'INCLUSIVE',
        billDiscount,
        billDiscountType,
        billDiscountAmount,
        deliveryCharge,
        roundOff: effectiveRoundOff,
        status,
        paymentTerms,
        salesperson,
        shippingAddress,
        customerNotes: invoiceNotes || '',
        notes: invoiceNotes || '',
        termsConditions,
    });

    // Build the print HTML for an invoice (saved row or current-form source)
    // using the default Sales Invoice print template. Returns the HTML string,
    // or null if no template could be resolved. `titleOverride` lets callers
    // stamp the document title (e.g. DRAFT INVOICE / TAX INVOICE) for previews.
    // `rememberChoice: false` renders without making the template the Print menu's last-used one.
    const buildInvoiceHtml = async (dataToPrint, { chosenTemplate = null, rememberChoice = true, titleOverride, forPdf = false, storedValues = false } = {}) => {
        // Resolve which template to print with: an explicit choice from the
        // dropdown, else the last-used one, else the category default, else first.
        let selectedTemplate = chosenTemplate;
        if (!selectedTemplate) {
            const family = await getTemplateFamily('Sales Invoice');
            const list = Array.isArray(family) ? family : [];
            if (list.length) setInvoiceTemplates(list);
            const lastId = sessionStorage.getItem('salesInvoiceTemplateId');
            selectedTemplate = (lastId && list.find(t => String(t.id) === lastId))
                || list.find(t => t.isDefault)
                || list[0];
        }
        if (rememberChoice && selectedTemplate?.id != null) {
            sessionStorage.setItem('salesInvoiceTemplateId', String(selectedTemplate.id));
        }
        const defaultTemplate = selectedTemplate;
        if (!defaultTemplate) return null;

        {
            const { type: resolvedBillDiscountType, value: resolvedBillDiscount } = resolveSourceFooterDiscount(dataToPrint);
            const resolvedDeliveryCharge = Number(dataToPrint.deliveryCharge) || 0;
            const resolvedRoundOff = Number(dataToPrint.roundOff) || 0;
            const resolvedVatMode = dataToPrint.vatMode
                || (dataToPrint.taxInclusive ? 'INCLUSIVE' : 'EXCLUSIVE');
            const printExtras = { deliveryCharge: resolvedDeliveryCharge, roundOff: resolvedRoundOff };
            // Saved invoices print their STORED line money (never re-discounted — audit N1);
            // an unsaved/editable form prints the live allocation.
            const resolvedSummary = storedValues
                ? summarizeStoredSalesItems(dataToPrint.items || [], dataToPrint, printExtras, resolvedVatMode)
                : summarizeSalesItems(dataToPrint.items || [], makeFooterDiscount(resolvedBillDiscountType, resolvedBillDiscount), printExtras, resolvedVatMode);

            {
                // Find Customer details
                const custCode = dataToPrint.customerCode || (selectedCustomer?.code);
                const fullCustomer = customersList.find(c => c.code === custCode);
                const invoiceBranchId = dataToPrint.branchId ?? activeBranch?.id;
                const printBranch = availableBranches?.find(b => b.id === invoiceBranchId) || activeBranch || {};

                const invoiceHasTax = isTaxInvoiceDocument(resolvedSummary);
                const printData = {
                    title: getInvoiceDocumentTitle(resolvedSummary, { titleOverride }),
                    docNo: dataToPrint.invoiceNumber,
                    date: dataToPrint.invoiceDate,
                    vatMode: resolvedVatMode,
                    customer: {
                        name: dataToPrint.customerName || '',
                        code: dataToPrint.customerCode || fullCustomer?.code || '',
                        address: fullCustomer?.address || fullCustomer?.defaultShippingAddress || dataToPrint.customerAddress || '',
                        shippingAddress: dataToPrint.shippingAddress || shippingAddress || fullCustomer?.shippingAddress || fullCustomer?.defaultShippingAddress || '',
                        phone: fullCustomer?.mobile || fullCustomer?.phone || dataToPrint.customerPhone || '',
                        email: fullCustomer?.email || dataToPrint.customerEmail || '',
                        // fullCustomer requires the customer to be present in the page's
                        // locally-loaded customersList; when that lookup misses (list not
                        // yet loaded, paginated, etc.) fall back to dataToPrint.customerTrn
                        // — the server-resolved TRN the backend already attaches to every
                        // invoice response (see InvoiceCustomerContactService) — instead of
                        // silently printing no TRN.
                        trn: fullCustomer?.trn || dataToPrint.customerTrn || ''
                    },
                    items: (dataToPrint.items || []).map((i, idx) => {
                        const isVoided = Boolean(i.voided ?? i.isVoided ?? false);
                        return {
                        code: i.itemCode || i.code,
                        name: i.itemName || i.name || '',
                        desc: i.description || i.shortDescription || i.desc || '',
                        sku: i.sku || i.productSku || '',
                        brand: i.brand || i.brandName || '',
                        shortDesc: i.shortDesc || '',
                        detailedDesc: i.detailedDesc || '',
                    localName: i.localName || i.productLocalName || '',
                        barcode: i.barcode || i.itemBarcode || '',
                        salesPerson: dataToPrint.salesperson || '',
                        location: dataToPrint.branch || '',
                        unit: i.unit,
                        // Voided lines keep their REAL values (no longer zeroed): the
                        // renderer prints them with a leading "-" + [VOID] tag via the
                        // `voided` flag. They're already excluded from the totals by
                        // summarizeSalesItems and disclosed in the Voided Items row.
                        // When a stored voided line came back with netAmount/taxAmount
                        // zeroed (older POS posts), pass them as undefined so the
                        // renderer re-derives taxable/tax/total from qty×price×disc
                        // instead of printing 0.00.
                        qty: Number(i.quantity || i.qty),
                        price: Number(i.price),
                        disc: Number(i.discount || i.disc),
                        tax: Number(i.taxRate || i.tax),
                        ...(isVoided
                            ? {
                                taxAmt: Number(i.taxAmount || i.taxAmt || 0) === 0 ? undefined : Number(i.taxAmount || i.taxAmt || 0),
                                total: Number(i.netAmount || i.net || 0) === 0 ? undefined : Number(i.netAmount || i.net),
                            }
                            : printLineMoney(resolvedSummary.lines?.[idx], i)),
                        image: i.image || i.imageUrl ? getImageUrl(i.image || i.imageUrl) : '',
                        batchSelections: Array.isArray(i.batchSelections) ? i.batchSelections : [],
                        // QA-030: provide both joined (legacy) and singular
                        // (renderer-compatible) batchNumber fields so the
                        // Batch # line / column shows on the print.
                        batchNumber: Array.isArray(i.batchSelections)
                            ? i.batchSelections.map(batch => batch.batchNumber).filter(Boolean).join(', ')
                            : (i.batchNumber || ''),
                        batchNumbers: Array.isArray(i.batchSelections)
                            ? i.batchSelections.map(batch => batch.batchNumber).filter(Boolean).join(', ')
                            : '',
                        expiry: i.expiry || i.expiryDate || '',
                        voided: isVoided,
                        };
                    }),
                    totals: {
                        subTotal: resolvedSummary.grossTotal,
                        // True ex-VAT taxable base (after item + footer discount). Passed
                        // explicitly so the renderer doesn't (mis)derive it as
                        // subTotal − discount, which is wrong under VAT-inclusive pricing.
                        taxableAmount: resolvedSummary.taxableTotal,
                        tax: resolvedSummary.tax,
                        grandTotal: resolvedSummary.grandTotal,
                        currency: dataToPrint.currency || company?.currencySymbol || company?.currency || 'AED',
                        // Only show % label when type is explicitly percent; amount-type has no % label.
                        billDiscount: resolvedBillDiscountType === 'percent' ? resolvedBillDiscount : 0,
                        billDiscountAmount: (resolvedSummary.itemDiscountTotal || 0) + (resolvedSummary.footerDiscountTotal || 0),
                        discountAmount: (resolvedSummary.itemDiscountTotal || 0) + (resolvedSummary.footerDiscountTotal || 0),
                        itemDiscountAmount: resolvedSummary.itemDiscountTotal || 0,
                        // Equals Σ printed line footer shares (stored or live allocation).
                        footerDiscountAmount: resolvedSummary.footerDiscountTotal || 0,
                        deliveryCharge: resolvedDeliveryCharge,
                        roundOff: resolvedRoundOff,
                        // Informational voided-lines disclosure (excluded from grandTotal).
                        voidedTotal: resolvedSummary.voidedTotal || 0,
                        voidedCount: resolvedSummary.voidedCount || 0
                    },
                    meta: {
                        status: dataToPrint.status,
                        paymentTerm: dataToPrint.paymentTerms,
                        dueDate: dataToPrint.dueDate || '',
                        // QA-031: explicit source-doc cross-references — each
                        // renders as its own labeled row when the template
                        // toggle is on.
                        linkedQuotation: dataToPrint.linkedQuotation || '',
                        linkedSalesOrder: dataToPrint.linkedSalesOrder || '',
                        linkedDeliveryNote: dataToPrint.linkedDeliveryNote || '',
                        location: dataToPrint.branch || printBranch.name || '',
                        locationStore: dataToPrint.branch || printBranch.name || printBranch.code || '',
                        warehouse: printBranch.defaultWarehouseName || '',
                        deliveryTerms: dataToPrint.deliveryType || '',
                        salesPerson: dataToPrint.salesperson || '',
                        notes: dataToPrint.customerNotes || dataToPrint.notes || '',
                        // Saved invoices print the terms they were issued with; null (older
                        // invoices, POS bills) falls back to the template's terms.
                        terms: typeof dataToPrint.termsConditions === 'string' ? dataToPrint.termsConditions : undefined,
                        // Read by the styled invoice layouts only (Pay Mode / Balance Due);
                        // kept out of totals so standard templates print unchanged.
                        paymentMode: dataToPrint.paymentMode || '',
                        amountPaid: Number(dataToPrint.amountPaid) || 0
                    }
                };

                const branchProfile = buildDocumentHeaderProfile({
                    company,
                    branches: availableBranches || [],
                    branchId: invoiceBranchId,
                });
                // Drop VAT columns (Tax % / Tax Amount) from the item table when the
                // invoice carries no tax, so a no-tax SALES INVOICE doesn't print an
                // empty tax-invoice grid. Overlay templates are fixed-position PDFs
                // and aren't column-driven, so they're left untouched.
                const taxAwareTemplate = applyTaxAwareDisplayOptions(defaultTemplate, invoiceHasTax);
                const html = isOverlayInvoiceTemplate(defaultTemplate)
                    ? generateOverlayInvoiceHtml(defaultTemplate, printData, { companyProfile: branchProfile })
                    : forPdf
                    ? await generatePdfHtmlAsync(taxAwareTemplate, printData, { companyProfile: branchProfile, billBullLogo })
                    : await generatePrintHtmlAsync(taxAwareTemplate, printData, { companyProfile: branchProfile, billBullLogo });
                return html;
            }
        }
    };

    // Async source for the review preview modal — uses the email renderer so
    // the preview has no fixed paper-height blank gaps and matches email layout.
    const getPreviewHtml = async () => {
        const family = await getTemplateFamily('Sales Invoice');
        const list = Array.isArray(family) ? family : [];
        const lastId = sessionStorage.getItem('salesInvoiceTemplateId');
        const defaultTemplate = (lastId && list.find(t => String(t.id) === lastId))
            || list.find(t => t.isDefault)
            || list[0];
        if (!defaultTemplate) return null;
        // buildCurrentInvoicePrintData() already stamps the tax-aware title
        // (TAX INVOICE when taxed, SALES INVOICE when not) — don't override it.
        const printData = buildCurrentInvoicePrintData();
        const invoiceBranchId = activeBranch?.id;
        const branchProfile = buildDocumentHeaderProfile({
            company,
            branches: availableBranches || [],
            branchId: invoiceBranchId,
        });
        return generateEmailHtml(defaultTemplate, printData, { companyProfile: branchProfile, billBullLogo });
    };

    const handleDownloadClick = async (invoice = null) => {
        const isListView = invoice && invoice.invoiceNumber;
        const dataToPrint = isListView ? invoice : buildCurrentFormPrintSource();
        if (!dataToPrint.items || dataToPrint.items.length === 0) return;
        const titleOverride = getInvoiceDocumentTitle(dataToPrint);
        setIsPrinting(true);
        try {
            // forPdf:false -> use the PRINT renderer (real @page / page-break CSS);
            // the backend renders it with headless Chromium for a correctly
            // paginated, vector PDF (same engine as the print preview).
            const html = await buildInvoiceHtml(dataToPrint, { titleOverride, forPdf: false, storedValues: Boolean(isListView) || isReadOnlyInvoice });
            if (html) await downloadPdfViaServer(html, dataToPrint.invoiceNumber || 'Sales-Invoice');
        } catch (e) { console.error('Download error:', e); }
        finally { setIsPrinting(false); }
    };

    // Sends the invoice PDF (same document as Download PDF) on WhatsApp. `invoice` is a list
    // row; without one it sends the invoice open in the form (API path only once saved).
    const handleWhatsAppClick = (invoice = null) => {
        const isListView = invoice && invoice.invoiceNumber;
        const source = isListView ? invoice : buildCurrentFormPrintSource();
        const full = customersList.find(c => c.code === source.customerCode);
        openWhatsApp({
            documentType: 'SALES_INVOICE',
            documentId: isListView ? invoice.id : invoiceId,
            documentNo: source.invoiceNumber,
            customerName: source.customerName || full?.name,
            phone: (isListView ? invoice.customerPhone : selectedCustomer?.mobile) || full?.mobile || full?.phone || '',
            amountText: formatCurrencyDisplay(isListView ? (invoice.invoiceTotal || 0) : netTotal, invoiceCurrency),
            dateText: source.dueDate ? formatDisplayDate(source.dueDate) : '',
            buildHtml: () => buildInvoiceHtml(source, { titleOverride: getInvoiceDocumentTitle(source), forPdf: false }),
        });
    };

    const handlePrintClick = async (invoice = null, chosenTemplate = null) => {
        const isListView = invoice && invoice.invoiceNumber;
        const dataToPrint = isListView ? invoice : buildCurrentFormPrintSource();

        if (!dataToPrint.items || dataToPrint.items.length === 0) {
            alert("Nothing to print. Add items first.");
            return;
        }

        const titleOverride = getInvoiceDocumentTitle(dataToPrint);

        setIsPrinting(true);
        try {
            const html = await buildInvoiceHtml(dataToPrint, { chosenTemplate, titleOverride, storedValues: Boolean(isListView) || isReadOnlyInvoice });
            if (html) {
                printHtml(html);
            } else {
                alert("No default template selected. Using browser print.");
                const title = generateDocFilename(
                    'Sales Invoice',
                    dataToPrint.invoiceNumber,
                    dataToPrint.customerName,
                    dataToPrint.invoiceDate,
                    dataToPrint.currency || 'AED'
                );
                print(title);
            }
        } catch (error) {
            console.error("Print error:", error);
            const title = generateDocFilename(
                'Sales Invoice',
                dataToPrint.invoiceNumber,
                dataToPrint.customerName,
                dataToPrint.invoiceDate,
                dataToPrint.currency || 'AED'
            );
            print(title);
        } finally {
            setIsPrinting(false);
        }
    };

    // Helper for Status Badges
    const renderListStatus = (statusVal, inv = null) => {
        const { label, colorClasses } = getInvoiceStatusBadge(statusVal, inv);
        return <span className={colorClasses}>{label}</span>;
    };

    // Lazily load the invoice template family the first time a print menu opens.
    const openPrintMenu = async (key) => {
        setPrintMenuFor((prev) => (prev === key ? null : key));
        if (invoiceTemplates.length === 0) {
            try {
                const family = await getTemplateFamily('Sales Invoice');
                if (Array.isArray(family)) setInvoiceTemplates(family);
            } catch {
                /* fall back to one-click default print */
            }
        }
    };

    // Caret + dropdown that lets the user pick a specific print template
    // (standard / letterhead / pre-printed) next to a one-click Print button.
    const renderPrintCaret = (menuKey, invoice = null) => (
        <div className="relative inline-block">
            <button
                type="button"
                disabled={isPrinting}
                onClick={() => openPrintMenu(menuKey)}
                title="Choose print template"
                className="h-8 px-1.5 border border-l-0 border-slate-300 rounded-r-md bg-white hover:bg-slate-50 text-slate-600 flex items-center justify-center disabled:opacity-50"
            >
                <ChevronDown className="h-4 w-4" />
            </button>
            {printMenuFor === menuKey && (
                <>
                    <div className="fixed inset-0 z-40" onClick={() => setPrintMenuFor(null)} />
                    <div className="absolute right-0 mt-1 w-72 max-h-80 overflow-y-auto bg-white border border-slate-200 rounded-lg shadow-xl z-50 py-1">
                        <div className="px-3 py-1.5 text-[10px] font-bold text-slate-400 uppercase tracking-wide">Print template</div>
                        {invoiceTemplates.length === 0 ? (
                            <div className="px-3 py-2 text-xs text-slate-400">Loading templates…</div>
                        ) : (
                            [['FULL', 'Standard'], ['LETTERHEAD', 'Letterhead'], ['PREPRINTED', 'Pre-printed']].map(([groupKey, groupLabel]) => {
                                const groupTemplates = invoiceTemplates
                                    .filter((t) => {
                                        const ty = String(t.templateType || '').toUpperCase();
                                        const resolved = ['FULL', 'LETTERHEAD', 'PREPRINTED'].includes(ty)
                                            ? ty
                                            : (isOverlayInvoiceTemplate(t) ? 'LETTERHEAD' : 'FULL');
                                        return resolved === groupKey;
                                    })
                                    .sort((a, b) => (b.isDefault ? 1 : 0) - (a.isDefault ? 1 : 0));
                                if (groupTemplates.length === 0) return null;
                                return (
                                    <div key={groupKey} className="py-0.5">
                                        <div className="px-3 pt-1.5 pb-1 text-[9px] font-bold text-[#D99A00] uppercase tracking-wide">{groupLabel}</div>
                                        {groupTemplates.map((t) => (
                                            <button
                                                key={t.id}
                                                type="button"
                                                title={t.name}
                                                onClick={() => { setPrintMenuFor(null); handlePrintClick(invoice, t); }}
                                                className="w-full text-left px-3 py-2 text-xs hover:bg-[#FFF8E7] flex items-center gap-2"
                                            >
                                                {t.isDefault
                                                    ? <span className="text-[#F5C742] shrink-0">★</span>
                                                    : <span className="w-2.5 shrink-0" />}
                                                <span className="truncate text-slate-700">{t.name}</span>
                                            </button>
                                        ))}
                                    </div>
                                );
                            })
                        )}
                    </div>
                </>
            )}
        </div>
    );

    const resolveSourceType = (inv) => resolveInvoiceSourceType(inv);

    const renderTypeBadge = (inv) => {
        const badge = getInvoiceTypeBadge(inv);
        if (!badge) return null;
        return <span className={`${badge.colorClasses} px-2 py-0.5 rounded text-[10px] font-bold shadow-sm flex items-center gap-1 w-fit`}><ShoppingCart size={10} /> {badge.label}</span>;
    };

    const MobileCard = ({ inv }) => (
        <div
            onClick={() => openInvoicePreview(inv)}
            className="bg-white p-4 rounded-lg shadow-sm border border-slate-200 mb-3 active:scale-[0.98] transition-all"
        >
            <div className="flex justify-between items-start mb-2">
                <div>
                    <h4 className="font-bold text-slate-800 text-sm flex flex-col items-start gap-1">
                        <span>{inv.invoiceNumber}</span>
                        {renderTypeBadge(inv)}
                    </h4>
                    <div className="text-xs text-slate-500">{formatDisplayDate(inv.invoiceDate)}</div>
                </div>
                {renderListStatus(inv.status, inv)}
            </div>

            <div className="flex items-center gap-2 mb-3 text-xs text-slate-600">
                <User size={12} className="text-slate-400" />
                <span className="font-medium truncate">{inv.customerName}</span>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs border-t border-slate-100 pt-3">
                <div>
                    <span className="block text-slate-400 text-[10px] uppercase">Net Amount</span>
                    <CurrencyAmount value={inv.invoiceTotal || 0} currency={invoiceCurrency} className="font-bold text-slate-700" />
                </div>
                <div className="text-right">
                    <span className="block text-slate-400 text-[10px] uppercase">Balance</span>
                    <CurrencyAmount value={inv.balance || 0} currency={invoiceCurrency} className="font-bold text-red-500" />
                </div>
            </div>
        </div>
    );

    return (
        <div className="flex min-h-screen bg-[#F7F7FA] font-sans relative" onClick={() => setIsCustomerOpen(false)}>

            {/* ✅ PRODUCT SELECTOR MODAL */}
            <ProductSelector
                isOpen={isProductSelectorOpen}
                onClose={() => { setIsProductSelectorOpen(false); setPendingFastEntryRowId(null); }}
                onSelect={handleAddSingleProduct}
                onInlineAdd={handleFastEntryAdd}
                initialSearch={pendingFastEntrySearch}
                title="Select Items from Products / Services"
                actionLabel="Add to Invoice"
                mode="sales"
                salesItemPricePolicy={salesSettings?.salesItemPricePolicy}
                costDisplay={salesCostDisplay(salesSettings)}
            />

            {/* ✅ STOCK AVAILABILITY MODAL */}
            <StockAvailabilityModal
                isOpen={isItemStockModalOpen}
                onClose={() => setIsItemStockModalOpen(false)}
                selectedStockItem={selectedStockItem}
            />

            <BatchSelectionModal
                isOpen={Boolean(batchSelectionTarget)}
                onClose={() => setBatchSelectionTarget(null)}
                onSaved={handleBatchSelectionSaved}
                sourceType="SALES_INVOICE"
                sourceDocumentId={invoiceId}
                salesInvoiceId={invoiceId}
                itemId={batchSelectionTarget?.item?.invoiceItemId || batchSelectionTarget?.item?.id}
                itemCode={batchSelectionTarget?.item?.code}
                itemName={batchSelectionTarget?.item?.name || batchSelectionTarget?.item?.desc}
                locationCode={batchSelectionTarget?.item?.binCode}
                binId={batchSelectionTarget?.item?.binId}
                requiredQuantity={batchSelectionTarget?.item?.baseRequiredQuantity || batchSelectionTarget?.item?.qty}
                fefoEnabled={batchSelectionTarget?.item?.fefoEnabled}
                minExpiryDaysForSale={batchSelectionTarget?.item?.minExpiryDaysForSale}
                currentSelections={batchSelectionTarget?.item?.batchSelections || []}
                canManualSelect={canManualBatchSelect}
            />

            {/* ✅ ITEM ADD-ONS MODAL (BB-026) */}
            <ItemAddOnsModal
                item={selectedAddonItem}
                onClose={() => setSelectedAddonItem(null)}
                isReadOnly={isReadOnlyInvoice}
                vatMode={vatMode}
                onSave={(updated) => {
                    setItems(prev => prev.map(i => i.id === updated.id ? updated : i));
                    setSelectedAddonItem(null);
                }}
            />

            {/* ✅ UNINVOICED DN MODAL */}
            {isDNModalOpen && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 backdrop-blur-sm animate-in fade-in duration-200">
                    <div className="bg-white rounded-xl shadow-2xl w-[600px] max-w-[95%] animate-in zoom-in-95 duration-200 overflow-hidden font-sans">
                        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
                            <div>
                                <h3 className="text-sm font-black text-slate-800 uppercase tracking-tight">Un-invoiced Delivery Notes</h3>
                                <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-0.5">Found for {selectedCustomer?.name}</p>
                            </div>
                            <button onClick={() => setIsDNModalOpen(false)} className="p-1.5 rounded-full hover:bg-slate-200 text-slate-400 transition-colors">
                                <X size={18} />
                            </button>
                        </div>
                        <div className="p-6 max-h-[60vh] overflow-y-auto">
                            <p className="text-xs text-slate-600 mb-4">Please select the Delivery Notes you want to invoice.</p>
                            <div className="space-y-2">
                                {uninvoicedDNs.map(dn => (
                                    <div key={dn.id} className={`flex items-center gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${selectedDNRows.includes(dn.id) ? 'bg-blue-50 border-blue-200' : 'bg-white border-slate-200 hover:border-blue-200'}`} onClick={() => handleToggleDNRow(dn.id)}>
                                        <input type="checkbox" checked={selectedDNRows.includes(dn.id)} onChange={() => { }} className="w-4 h-4 text-blue-600 rounded focus:ring-blue-500 cursor-pointer" />
                                        <div className="flex-1 flex justify-between">
                                            <div>
                                                <div className="text-xs font-bold text-slate-800">{dn.dnNumber}</div>
                                                <div className="text-[10px] text-slate-500 mt-0.5">{dn.dnDate} | SO: {dn.salesOrderNo || '-'}</div>
                                            </div>
                                            <div className="text-right">
                                                <div className="text-[10px] text-slate-500 uppercase">Items</div>
                                                <div className="text-xs font-bold text-slate-700">{dn.totalLines}</div>
                                            </div>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                        <div className="px-6 py-4 bg-slate-50 border-t border-slate-100 flex justify-between gap-3">
                            <button onClick={handleSelectAllDNs} className="px-4 py-2 text-xs font-bold text-blue-600 uppercase tracking-widest hover:bg-blue-50 rounded transition-colors">
                                {selectedDNRows.length === uninvoicedDNs.length ? 'Deselect All' : 'Select All'}
                            </button>
                            <div className="flex gap-2">
                                <button onClick={handleProceedManually} className="px-4 py-2 text-xs font-bold text-slate-500 uppercase tracking-widest hover:text-slate-700 transition-colors">
                                    Proceed Without Selecting
                                </button>
                                <button onClick={handleProceedWithSelectedDNs} className="px-6 py-2 bg-yellow-400 text-slate-900 text-xs font-black uppercase tracking-widest rounded shadow-md hover:bg-yellow-500 active:scale-95 transition-all">
                                    Combine & Invoice
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            <main className="flex-1 flex flex-col w-full print:hidden">
                {/* TOP DEMO BANNER */}


                <div className="p-4 md:p-6 space-y-6">

                    {/* --- Sticky Header (match Quotation editor style) --- */}
                    <div className="bg-white border-b border-slate-200 px-4 md:px-6 py-5 sticky top-0 z-40 shadow-sm -mx-4 md:-mx-6 mt-[-16px] md:mt-[-24px]">
                        <div className="flex flex-col xl:flex-row xl:items-start justify-between gap-4 mb-5">
                            <div className="space-y-1">
                                <div className="flex items-center gap-2 text-sm text-slate-500">
                                    <span>Customers & Sales</span>
                                    <ChevronRight size={12} />
                                    <span className="font-medium text-slate-900">Sales Invoices</span>
                                </div>
                                <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2"><ShoppingCart className="text-[#F5C742]" size={28} /> Sales Invoices</h1>
                                <p className="text-sm text-slate-500">Final tax invoices for completed sales transactions</p>

                                {activeTab === 'create' && (
                                    <div className="flex flex-wrap items-center gap-2 pt-2">
                                        {renderListStatus(status)}
                                        {renderTypeBadge({ fastSale: salesSettings?.salesMode === 'FAST_SALE' })}
                                        <span className="text-xs text-slate-500 font-medium">
                                            Invoice No: <span className="text-slate-800 font-bold">{invoiceNo || '-'}</span>
                                        </span>
                                    </div>
                                )}
                            </div>

                            <div className="flex flex-wrap items-center gap-2 w-full xl:w-auto">
                                {activeTab !== 'list' && (
                                    <button
                                        onClick={() => setActiveTab('list')}
                                        className="flex-1 sm:flex-none h-8 px-3 border border-slate-300 rounded-md bg-white hover:bg-slate-50 text-slate-700 flex items-center justify-center gap-1.5 text-sm font-medium transition-colors"
                                    >
                                        <ArrowLeft className="h-4 w-4" /> Back
                                    </button>
                                )}

                                {activeTab === 'create' && (
                                    <>
                                        <button
                                            onClick={() => openPreview('Draft')}
                                            className="flex-1 sm:flex-none h-8 px-3 border border-slate-300 rounded-md bg-white hover:bg-slate-50 text-slate-700 flex items-center justify-center gap-1.5 text-sm font-medium transition-colors"
                                        >
                                            <Save className="h-4 w-4" /> Save Draft
                                        </button>
                                        <button
                                            onClick={() => openPreview('Confirmed')}
                                            className="flex-1 sm:flex-none h-8 px-4 rounded-md bg-[#F5C742] hover:bg-[#E5B732] text-slate-900 flex items-center justify-center gap-1.5 text-sm font-bold shadow-sm transition-colors"
                                        >
                                            <CheckCircle2 className="h-4 w-4" /> Confirm
                                        </button>
                                        <div className="flex-1 sm:flex-none flex items-stretch">
                                            <button
                                                onClick={() => handlePrintClick()}
                                                disabled={isPrinting}
                                                className="flex-1 h-8 px-3 border border-slate-300 rounded-l-md bg-white hover:bg-slate-50 text-slate-700 flex items-center justify-center gap-1.5 text-sm font-medium transition-colors disabled:opacity-50"
                                            >
                                                <Printer className="h-4 w-4" /> {isPrinting ? 'Printing...' : 'Print'}
                                            </button>
                                            {renderPrintCaret('editor-header')}
                                        </div>
                                        <button
                                            onClick={() => {
                                                if (!invoiceId) { alert('Please save the Sales Invoice before sending an email.'); return; }
                                                setIsEmailModalOpen(true);
                                            }}
                                            className="flex-1 sm:flex-none h-8 px-3 border border-slate-300 rounded-md bg-white hover:bg-slate-50 text-slate-700 flex items-center justify-center gap-1.5 text-sm font-medium transition-colors">
                                            <Mail className="h-4 w-4" /> Email
                                        </button>
                                    </>
                                )}

                                {activeTab === 'list' && (
                                    <>
                                        <ExportDropdown
                                            onExportExcel={() => exportToExcel(
                                                withPaymentDetails(withListSerialNumbers(filteredInvoices, {
                                                    documentNumberSelector: (inv) => inv.invoiceNumber,
                                                    page: listPageMeta.page,
                                                    size: listPageMeta.size,
                                                    totalElements: listPageMeta.totalElements,
                                                })),
                                                SALES_INVOICE_COLUMNS,
                                                'Sales_Invoices',
                                                { companyProfile: company, branch: activeBranch?.name || '' }
                                            )}
                                            onExportPdf={() => exportToPDF(
                                                withPaymentDetails(withListSerialNumbers(filteredInvoices, {
                                                    documentNumberSelector: (inv) => inv.invoiceNumber,
                                                    page: listPageMeta.page,
                                                    size: listPageMeta.size,
                                                    totalElements: listPageMeta.totalElements,
                                                })),
                                                SALES_INVOICE_COLUMNS,
                                                'Sales Invoices',
                                                'Sales_Invoices',
                                                { companyProfile: company, branch: activeBranch?.name || '' }
                                            )}
                                        />
                                        <button
                                            onClick={() => handleCreateNew('STANDARD_FLOW')}
                                            className="flex-1 sm:flex-none h-8 px-4 rounded-md bg-[#F5C742] hover:bg-[#E5B732] text-slate-900 flex items-center justify-center gap-1.5 text-sm font-bold shadow-sm transition-colors"
                                        >
                                            <Plus className="h-4 w-4" /> Create New
                                        </button>
                                    </>
                                )}
                            </div>
                        </div>

                        <div className="flex overflow-x-auto no-scrollbar gap-2">
                            <button
                                onClick={() => setActiveTab('list')}
                                className={`h-8 px-3 rounded-md border text-sm font-medium flex items-center gap-2 whitespace-nowrap transition-colors ${activeTab === 'list' ? 'bg-[#F5C742] text-slate-900 border-[#F5C742] shadow-sm font-bold' : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'}`}
                            >
                                <FileText size={14} /> Invoice List
                            </button>
                            <button
                                onClick={() => { if (activeTab === 'list') handleCreateNew('STANDARD_FLOW'); }}
                                className={`h-8 px-3 rounded-md border text-sm font-medium flex items-center gap-2 whitespace-nowrap transition-colors ${activeTab === 'create' ? 'bg-[#F5C742] text-slate-900 border-[#F5C742] shadow-sm font-bold' : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'}`}
                            >
                                <ShoppingCart size={14} /> Invoice Editor
                            </button>
                        </div>
                    </div>

                    {/* ================= VIEW: LIST ================= */}
                    {activeTab === 'list' && (
                        <div>
                        <KpiCards
                            loading={isStatsLoading}
                            cards={[
                                {
                                    label: "Today's Revenue",
                                    value: invoiceStats != null ? formatCurrencyDisplay(invoiceStats.todayRevenue, company) : '—',
                                    sub: `${invoiceStats?.todayCount ?? 0} invoices today`,
                                    icon: <TrendingUp size={18} />,
                                    iconBg: 'bg-yellow-100',
                                    iconColor: 'text-yellow-600',
                                    accent: 'border-l-yellow-400',
                                },
                                {
                                    label: 'This Month Revenue',
                                    value: invoiceStats != null ? formatCurrencyDisplay(invoiceStats.thisMonthRevenue, company) : '—',
                                    sub: `${invoiceStats?.thisMonthCount ?? 0} invoices`,
                                    icon: <DollarSign size={18} />,
                                    iconBg: 'bg-emerald-100',
                                    iconColor: 'text-emerald-600',
                                    accent: 'border-l-emerald-400',
                                },
                                {
                                    label: 'Outstanding AR',
                                    value: invoiceStats != null ? formatCurrencyDisplay(invoiceStats.outstandingBalance, company) : '—',
                                    sub: 'Unpaid balances',
                                    icon: <CreditCard size={18} />,
                                    iconBg: 'bg-red-100',
                                    iconColor: 'text-red-500',
                                    accent: 'border-l-red-400',
                                },
                                {
                                    label: 'Invoices This Month',
                                    // Every document in the month, all statuses — matches the
                                    // "This Month" list's pagination total. thisMonthCount counts
                                    // only the revenue-bearing ones and is the revenue sub-label.
                                    value: invoiceStats?.thisMonthInvoiceCount ?? invoiceStats?.thisMonthCount ?? '—',
                                    sub: 'Total issued',
                                    icon: <Receipt size={18} />,
                                    iconBg: 'bg-blue-100',
                                    iconColor: 'text-blue-500',
                                    accent: 'border-l-blue-400',
                                },
                            ]}
                        />
                        <div className="bg-white rounded-lg border border-slate-200 shadow-sm p-4">
                            <OwnershipIndicator className="mb-3" label="invoices you created" />
                            <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-6 gap-4">
                                <h3 className="font-bold text-slate-700 text-sm">All Invoices</h3>
                                <div className="flex flex-col md:flex-row gap-3 items-center w-full md:w-auto">
                                    <DateFilter loading={isListLoading} onChange={(range) => { setDateRange(range); setListPage(0); }} />
                                    <div className="relative w-full md:w-auto">
                                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
                                        <input type="text" placeholder="Search invoices..." value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} className="pl-9 pr-4 py-2 border border-slate-200 rounded-md text-xs w-full md:w-64 focus:outline-none focus:border-[#F5C742]" />
                                    </div>
                                    <div className="relative w-full md:w-auto">
                                        <select value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)} className="pl-3 pr-8 py-2 border border-slate-200 rounded-md text-xs bg-white focus:outline-none appearance-none w-full cursor-pointer">
                                            <option value="All">All Statuses</option>
                                            <option value="Draft">Draft</option>
                                            <option value="Posted">Posted</option>
                                            <option value="Confirmed">Confirmed</option>
                                            <option value="PartiallyPaid">Partially Paid</option>
                                            <option value="Paid">Paid</option>
                                            <option value="Overdue">Overdue</option>
                                            <option value="Cancelled">Cancelled</option>
                                        </select>
                                        <ChevronDown size={12} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                                    </div>
                                    <div className="relative w-full md:w-auto">
                                        <select value={filterPayMode} onChange={(e) => setFilterPayMode(e.target.value)} className="pl-3 pr-8 py-2 border border-slate-200 rounded-md text-xs bg-white focus:outline-none appearance-none w-full cursor-pointer">
                                            {PAYMENT_FILTERS.map(f => (
                                                <option key={f} value={f}>{f === 'All' ? 'All Pay Modes' : f}</option>
                                            ))}
                                        </select>
                                        <ChevronDown size={12} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                                    </div>
                                </div>
                            </div>

                            <div className="overflow-x-auto hidden md:block">
                                <table className="bb-nowrap-table w-full min-w-[1540px] text-xs text-left">
                                    <thead className="bg-[#F7F7FA] text-slate-500 font-semibold border-b border-slate-200">
                                        <tr>
                                            <th className="px-4 py-3 text-center text-slate-500 w-16 select-none whitespace-nowrap">S.No.</th>
                                            <th className="px-4 py-3 cursor-pointer hover:bg-slate-100 select-none whitespace-nowrap" onClick={() => handleSort('invoiceNumber')}>
                                                <div className="flex items-center gap-1">Invoice No {sortConfig.key === 'invoiceNumber' && (sortConfig.direction === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}</div>
                                            </th>
                                            <th className="px-4 py-3 cursor-pointer hover:bg-slate-100 select-none whitespace-nowrap" onClick={() => handleSort('invoiceDate')}>
                                                <div className="flex items-center gap-1">Date {sortConfig.key === 'invoiceDate' && (sortConfig.direction === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}</div>
                                            </th>
                                            <th className="px-4 py-3 cursor-pointer hover:bg-slate-100 select-none whitespace-nowrap" onClick={() => handleSort('customerName')}>
                                                <div className="flex items-center gap-1">Customer {sortConfig.key === 'customerName' && (sortConfig.direction === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}</div>
                                            </th>
                                            <th className="px-4 py-3 whitespace-nowrap">Branch</th>
                                            <th className="px-4 py-3 whitespace-nowrap">Source Type</th>
                                            <th className="px-4 py-3 whitespace-nowrap">Pay Mode</th>
                                            <th className="px-4 py-3 cursor-pointer hover:bg-slate-100 select-none whitespace-nowrap" onClick={() => handleSort('invoiceTotal')}>
                                                <div className="flex items-center gap-1">Net Amount {sortConfig.key === 'invoiceTotal' && (sortConfig.direction === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}</div>
                                            </th>
                                            <th className="px-4 py-3 cursor-pointer hover:bg-slate-100 select-none whitespace-nowrap" onClick={() => handleSort('amountPaid')}>
                                                <div className="flex items-center gap-1">Paid {sortConfig.key === 'amountPaid' && (sortConfig.direction === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}</div>
                                            </th>
                                            <th className="px-4 py-3 cursor-pointer hover:bg-slate-100 select-none whitespace-nowrap" onClick={() => handleSort('balance')}>
                                                <div className="flex items-center gap-1">Balance/Status {sortConfig.key === 'balance' && (sortConfig.direction === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}</div>
                                            </th>
                                            <th className="px-4 py-3 whitespace-nowrap">Sales Mode</th>
                                            <th className="px-4 py-3 text-right whitespace-nowrap">Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                        {isListLoading && invoicesList.length === 0 && Array.from({ length: 10 }).map((_, i) => (
                                            <tr key={`sk-${i}`} className="animate-pulse">
                                                <td className="px-4 py-3"><div className="h-3 w-6 bg-slate-200 rounded mx-auto" /></td>
                                                <td className="px-4 py-3"><div className="h-3 w-28 bg-slate-200 rounded" /></td>
                                                <td className="px-4 py-3"><div className="h-3 w-20 bg-slate-200 rounded" /></td>
                                                <td className="px-4 py-3">
                                                    <div className="h-3 w-32 bg-slate-200 rounded mb-1" />
                                                    <div className="h-2 w-16 bg-slate-100 rounded" />
                                                </td>
                                                <td className="px-4 py-3"><div className="h-3 w-20 bg-slate-200 rounded" /></td>
                                                <td className="px-4 py-3"><div className="h-5 w-20 bg-slate-200 rounded-full" /></td>
                                                <td className="px-4 py-3"><div className="h-5 w-14 bg-slate-200 rounded" /></td>
                                                <td className="px-4 py-3"><div className="h-3 w-16 bg-slate-200 rounded ml-auto" /></td>
                                                <td className="px-4 py-3"><div className="h-3 w-14 bg-slate-200 rounded ml-auto" /></td>
                                                <td className="px-4 py-3"><div className="h-3 w-14 bg-slate-200 rounded" /></td>
                                                <td className="px-4 py-3"><div className="h-3 w-12 bg-slate-200 rounded" /></td>
                                                <td className="px-4 py-3"><div className="flex justify-end gap-2">{Array.from({length:4}).map((_,j)=><div key={j} className="h-6 w-6 bg-slate-200 rounded" />)}</div></td>
                                            </tr>
                                        ))}
                                        {filteredInvoices.map((inv, index) => (
                                            <tr key={inv.id} className={`hover:bg-slate-50 cursor-pointer group ${inv.id === previewInvoiceId ? 'bg-[#FFF8E7]' : ''}`} onClick={() => openInvoicePreview(inv)}>
                                                <td className="px-4 py-3 text-center text-slate-400 font-mono font-medium whitespace-nowrap">
                                                    {getListSerialNumber(index, {
                                                        documentNumber: inv.invoiceNumber,
                                                        page: listPageMeta.page,
                                                        size: listPageMeta.size,
                                                        totalElements: listPageMeta.totalElements,
                                                    })}
                                                </td>
                                                <td className="px-4 py-3 font-medium text-slate-700 whitespace-nowrap">
                                                    <div className="flex flex-col items-start gap-1 whitespace-nowrap">
                                                        <span>{inv.invoiceNumber}</span>
                                                        {renderTypeBadge(inv)}
                                                    </div>
                                                </td>
                                                <td className="px-4 py-3 text-slate-500 whitespace-nowrap">{formatDisplayDate(inv.invoiceDate)}</td>
                                                <td className="px-4 py-3">
                                                    <div className="font-medium text-slate-700">{inv.customerName}</div>
                                                    {inv.customerCode && <div className="text-[10px] text-slate-400">{inv.customerCode}</div>}
                                                </td>
                                                <td className="px-4 py-3 text-[11px] text-slate-600">
                                                    {inv.branchCode ? inv.branchCode : <span className="text-slate-300">—</span>}
                                                </td>
                                                <td className="px-4 py-3">
                                                    {(() => {
                                                        const src = resolveSourceType(inv);
                                                        return (
                                                            <div>
                                                                <span className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold border w-fit ${src.color}`}>
                                                                    {src.label}
                                                                </span>
                                                                {src.ref && <div className="text-[10px] text-slate-400 mt-0.5">{src.ref}</div>}
                                                            </div>
                                                        );
                                                    })()}
                                                </td>
                                                <td className="px-4 py-3 whitespace-nowrap">
                                                    <span className="border border-slate-200 px-2 py-0.5 rounded text-[10px] bg-white text-slate-600 whitespace-nowrap">{inv.paymentMode || '—'}</span>
                                                </td>
                                                <td className="px-4 py-3 font-medium text-slate-800 whitespace-nowrap"><CurrencyAmount value={inv.invoiceTotal || 0} currency={invoiceCurrency} /></td>
                                                <td className="px-4 py-3 text-emerald-600 whitespace-nowrap"><CurrencyAmount value={inv.amountPaid || 0} currency={invoiceCurrency} /></td>
                                                <td className="px-4 py-3 whitespace-nowrap">
                                                    <CurrencyAmount value={inv.balance || 0} currency={invoiceCurrency} className="text-red-500 font-medium mr-2" />
                                                    {renderListStatus(inv.status, inv)}
                                                </td>
                                                <td className="px-4 py-3 whitespace-nowrap">
                                                    {(() => {
                                                        const ch = inv.salesChannel || 'Retail';
                                                        const color = (ch === 'POS' || ch === 'Retail_POS') ? 'bg-purple-50 text-purple-700 border-purple-200'
                                                                    : ch === 'Retail_Delivery' ? 'bg-orange-50 text-orange-700 border-orange-200'
                                                                    : ch === 'Wholesale' ? 'bg-blue-50 text-blue-700 border-blue-200'
                                                                    : ch === 'Online'    ? 'bg-cyan-50 text-cyan-700 border-cyan-200'
                                                                    :                      'bg-amber-50 text-amber-700 border-amber-200';
                                                        const label = ch === 'Retail_POS' ? 'Retail POS'
                                                                    : ch === 'Retail_Delivery' ? 'Retail Delivery'
                                                                    : ch;
                                                        return <span className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold border ${color}`}>{label}</span>;
                                                    })()}
                                                </td>
                                                <td className="px-4 py-3 text-right whitespace-nowrap">
                                                    <div className="flex justify-end gap-2 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                                                        <button onClick={() => openInvoicePreview(inv)} className="p-1 hover:bg-slate-200 rounded text-slate-500" title="View"><Edit size={14} /></button>
                                                        <button onClick={() => handlePrintClick(inv)} disabled={isPrinting} className="p-1 hover:bg-slate-200 rounded text-slate-500 disabled:opacity-50" title="Print"><Printer size={14} /></button>
                                                        <button onClick={() => handleDownloadClick(inv)} disabled={isPrinting} className="p-1 hover:bg-slate-200 rounded text-slate-500 disabled:opacity-50" title="Download PDF"><Download size={14} /></button>
                                                        <button
                                                            onClick={() => handleViewReceipts(inv)}
                                                            className="p-1 hover:bg-indigo-100 rounded text-indigo-600"
                                                            title="Receipts"
                                                        ><Receipt size={14} /></button>
                                                        {!['PAID', 'CANCELLED'].includes(inv.status?.toUpperCase()) && (
                                                        <button
                                                            onClick={() => setSettlementInvoice(inv)}
                                                            className="p-1 hover:bg-green-100 rounded text-green-600"
                                                            title="Record Payment"
                                                        ><DollarSign size={14} /></button>
                                                        )}
                                                        <button
                                                            onClick={() => { handleLoadInvoice(inv); setIsEmailModalOpen(true); }}
                                                            className="p-1 hover:bg-sky-100 rounded text-sky-500"
                                                            title="Send Email"
                                                        ><Mail size={14} /></button>
                                                        <button
                                                            onClick={() => handleWhatsAppClick(inv)}
                                                            className="p-1 hover:bg-emerald-50 rounded text-emerald-600"
                                                            title="WhatsApp"
                                                        ><MessageCircle size={14} /></button>
                                                    </div>
                                                </td>
                                            </tr>
                                        ))}
                                        {!isListLoading && filteredInvoices.length === 0 && (
                                            <tr>
                                                <td colSpan="11" className="text-center py-8 text-slate-400">No Invoices found.</td>
                                            </tr>
                                        )}
                                    </tbody>
                                </table>
                            </div>

                            {/* MOBILE LIST */}
                            <div className="md:hidden">
                                {filteredInvoices.map(inv => (
                                    <MobileCard key={inv.id} inv={inv} />
                                ))}
                                {filteredInvoices.length === 0 && (
                                    <div className="text-center py-8 text-slate-400 italic">No Invoices found.</div>
                                )}
                            </div>
                            <PaginationFooter
                                page={listPageMeta.page}
                                size={listPageMeta.size}
                                totalElements={listPageMeta.totalElements}
                                totalPages={listPageMeta.totalPages}
                                loading={isListLoading}
                                onPageChange={setListPage}
                            />
                        </div>
                        </div>
                    )}

                    {/* ================= VIEW: TRANSACTION PREVIEW ================= */}
                    {activeTab === 'preview' && (
                        <InvoicePreviewSplitView
                            invoices={filteredInvoices}
                            previewInvoiceId={previewInvoiceId}
                            onSelectInvoice={(inv) => setPreviewInvoiceId(inv.id)}
                            listLoading={isListLoading}
                            searchTerm={searchTerm}
                            onSearchChange={setSearchTerm}
                            paymentBlocks={paymentBlocks}
                            customersList={customersList}
                            invoiceCurrency={invoiceCurrency}
                            isPrinting={isPrinting}
                            onBack={() => setActiveTab('list')}
                            onEdit={(inv) => handleLoadInvoice(inv)}
                            onPrint={(inv, template) => handlePrintClick(inv, template)}
                            onDownload={(inv) => handleDownloadClick(inv)}
                            onOpenEmailModal={(inv) => { handleLoadInvoice(inv); setIsEmailModalOpen(true); }}
                            onWhatsApp={(inv) => handleWhatsAppClick(inv)}
                            onRecordPayment={(inv) => setSettlementInvoice(inv)}
                            onPrintVoucher={(receipt, inv) => handlePrintReceipt(receipt, inv)}
                            onChanged={() => fetchInvoices()}
                        />
                    )}

                    {/* ================= VIEW: CREATE ================= */}
                    {activeTab === 'create' && (
                        <div className="space-y-6 flex-1 flex flex-col pb-24 animate-in fade-in duration-300">

                            {/* FAST SALE MODE INDICATOR */}
                            {salesSettings?.salesMode === 'FAST_SALE' && (
                                <div className="flex items-center gap-2.5 px-4 py-3 rounded-xl bg-amber-50 border border-amber-200">
                                    <Zap size={14} className="text-amber-500 shrink-0" />
                                    <p className="text-xs text-amber-700">
                                        <strong>Fast Sale Mode is active.</strong> Saving this invoice will automatically create a Picking delivery note, mark it delivered, deduct stock, and recognise revenue in one step. Ensure every line item has a warehouse assigned.
                                    </p>
                                </div>
                            )}

                            {/* BATCH GUIDE BANNER */}
                            {batchGuideStep && (
                                <div className="bg-amber-50 border border-amber-300 rounded-lg px-5 py-4 flex items-start gap-4 shadow-sm">
                                    <div className="flex-shrink-0 mt-0.5">
                                        <div className="w-8 h-8 rounded-full bg-amber-100 flex items-center justify-center">
                                            <AlertTriangle size={16} className="text-amber-600" />
                                        </div>
                                    </div>
                                    <div className="flex-1 min-w-0">
                                        <p className="text-sm font-bold text-amber-800 mb-2">Batch selection required to confirm this invoice</p>
                                        <div className="flex flex-wrap items-center gap-2 text-xs">
                                            <div className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full font-semibold border ${batchGuideStep === 'need-draft' ? 'bg-amber-500 text-white border-amber-500 shadow' : 'bg-white text-emerald-700 border-emerald-300 line-through opacity-60'}`}>
                                                <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-bold ${batchGuideStep === 'need-draft' ? 'bg-white text-amber-600' : 'bg-emerald-500 text-white'}`}>
                                                    {batchGuideStep === 'need-draft' ? '1' : '✓'}
                                                </span>
                                                Save as Draft
                                            </div>
                                            <ChevronRight size={12} className="text-slate-400 flex-shrink-0" />
                                            <div className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full font-semibold border ${batchGuideStep === 'need-batches' ? 'bg-amber-500 text-white border-amber-500 shadow' : 'bg-slate-100 text-slate-400 border-slate-200'}`}>
                                                <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-bold ${batchGuideStep === 'need-batches' ? 'bg-white text-amber-600' : 'bg-slate-300 text-slate-500'}`}>2</span>
                                                Select batches for each item
                                            </div>
                                            <ChevronRight size={12} className="text-slate-400 flex-shrink-0" />
                                            <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-full font-semibold border bg-slate-100 text-slate-400 border-slate-200">
                                                <span className="w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-bold bg-slate-300 text-slate-500">3</span>
                                                Confirm Invoice
                                            </div>
                                        </div>
                                        <p className="text-xs text-amber-700 mt-2">
                                            {batchGuideStep === 'need-draft'
                                                ? 'Click "Save Draft" first, then use the batch selector on each line to assign stock batches before confirming.'
                                                : 'Click the batch selector button on each highlighted item row to assign stock batches, then click "Confirm".'}
                                        </p>
                                    </div>
                                    <button onClick={() => setBatchGuideStep(null)} className="flex-shrink-0 text-amber-400 hover:text-amber-600 transition-colors">
                                        <X size={16} />
                                    </button>
                                </div>
                            )}

                            {pickingNoteVerification && (
                                <div className={`flex items-center gap-2.5 px-4 py-3 rounded-xl border ${pickingNoteVerification.kind === 'success'
                                        ? 'bg-emerald-50 border-emerald-200'
                                        : 'bg-red-50 border-red-200'
                                    }`}>
                                    {pickingNoteVerification.kind === 'success' ? (
                                        <CheckCircle2 size={14} className="text-emerald-500 shrink-0" />
                                    ) : (
                                        <AlertCircle size={14} className="text-red-500 shrink-0" />
                                    )}
                                    <p className={`text-xs ${pickingNoteVerification.kind === 'success'
                                            ? 'text-emerald-700'
                                            : 'text-red-700'
                                        }`}>
                                        <strong>Picking verification:</strong> {pickingNoteVerification.message}
                                    </p>
                                </div>
                            )}

                            {/* Invoice Details — responsive grid (Status · No. · Date · Due Date ·
                                Reference · Payment Terms · Sales Mode · Invoice Type · [linked doc] ·
                                Branch · Salesperson). Each field is a label-over-control cell so every
                                column lines up on its own baseline at any viewport width, instead of
                                the old inline flex-wrap which ragged-wrapped on narrower screens.
                                Fields/handlers unchanged; only the layout/containers were restyled. */}
                            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8 gap-x-4 gap-y-4 items-end bg-white rounded-lg border border-slate-200 p-4">
                                <div className="flex flex-col gap-1 min-w-0">
                                    <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wide truncate">Status</label>
                                    <div>{renderListStatus(status)}</div>
                                </div>
                                {isReadOnlyInvoice && (
                                    <div className="flex flex-col gap-1 min-w-0">
                                        <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wide truncate invisible">View</label>
                                        <span className="text-[10px] font-bold px-2 py-1 rounded border border-slate-200 bg-slate-50 text-slate-600 self-start">
                                            View Only
                                        </span>
                                    </div>
                                )}
                                <div className="flex flex-col gap-1 min-w-0">
                                    <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wide truncate">Invoice No.</label>
                                    <input
                                        type="text"
                                        value={invoiceNo}
                                        onChange={e => setInvoiceNo(e.target.value)}
                                        readOnly={isReadOnlyInvoice || invoiceAutoNumbering}
                                        placeholder={invoiceAutoNumbering ? 'Auto generated' : 'Enter invoice number'}
                                        title="Invoice Number"
                                        className="w-full text-sm p-1.5 border border-slate-200 rounded text-slate-700 font-bold read-only:bg-slate-50 read-only:text-slate-500 focus:border-[#F5C742] outline-none"
                                    />
                                </div>

                                <div className="flex flex-col gap-1 min-w-0">
                                    <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wide truncate">Date</label>
                                    <input type="date" value={invoiceDate} onChange={e => setInvoiceDate(e.target.value)} disabled={isReadOnlyInvoice} className="w-full text-sm p-1.5 border border-slate-200 rounded text-slate-700 disabled:bg-slate-50 disabled:text-slate-500 disabled:cursor-not-allowed" />
                                </div>

                                <div className="flex flex-col gap-1 min-w-0">
                                    <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wide truncate">Due Date</label>
                                    <input type="date" value={deliveryDate} onChange={e => setDeliveryDate(e.target.value)} disabled={isReadOnlyInvoice} className="w-full text-sm p-1.5 border border-slate-200 rounded text-slate-700 disabled:bg-slate-50 disabled:text-slate-500 disabled:cursor-not-allowed" />
                                </div>

                                <div className="flex flex-col gap-1 min-w-0">
                                    <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wide truncate">Reference</label>
                                    <input type="text" value={reference} onChange={e => setReference(e.target.value)} readOnly={isReadOnlyInvoice} placeholder="e.g. PO Number" className="w-full text-sm p-1.5 border border-slate-200 rounded text-slate-700 focus:border-[#F5C742] outline-none read-only:bg-slate-50 read-only:text-slate-500" />
                                </div>

                                <div className="flex flex-col gap-1 min-w-0">
                                    <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wide truncate">Payment Terms</label>
                                    <div className="relative">
                                        <select value={paymentTerms} onChange={e => setPaymentTerms(e.target.value)} disabled={isReadOnlyInvoice} className="w-full text-sm p-1.5 pr-6 border border-slate-200 rounded bg-white appearance-none text-slate-700 focus:outline-none focus:border-[#F5C742] disabled:bg-slate-50 disabled:text-slate-500">
                                            <option>Immediate</option>
                                            <option>Net 15</option>
                                            <option>Net 30</option>
                                            <option>Net 45</option>
                                            <option>Net 60</option>
                                        </select>
                                        <ChevronDown className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" size={14} />
                                    </div>
                                </div>

                                <div className="flex flex-col gap-1 min-w-0">
                                    <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wide truncate">Sales Mode</label>
                                    <div className="relative">
                                        <select value={salesChannel} onChange={e => setSalesChannel(e.target.value)} disabled={isReadOnlyInvoice} className="w-full text-sm p-1.5 pr-6 border border-slate-200 rounded bg-white appearance-none text-slate-700 focus:outline-none focus:border-[#F5C742] disabled:bg-slate-50 disabled:text-slate-500">
                                            <option value="Retail">Retail</option>
                                            <option value="Wholesale">Wholesale</option>
                                            <option value="POS">POS</option>
                                            <option value="Retail_POS">Retail POS</option>
                                            <option value="Retail_Delivery">Retail Delivery</option>
                                            <option value="Online">Online</option>
                                        </select>
                                        <ChevronDown className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" size={14} />
                                    </div>
                                </div>

                                <div className="flex flex-col gap-1 min-w-0">
                                    <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wide truncate">Invoice Type</label>
                                    <div className="relative">
                                        <select
                                            value={invoiceTypeUI}
                                            disabled={isReadOnlyInvoice}
                                            onChange={e => {
                                                setInvoiceTypeUI(e.target.value);
                                                setSalesType(e.target.value === 'Direct Sale' ? 'DIRECT_SALE' : 'STANDARD_FLOW');
                                                // Reset links when switching type
                                                setLinkedSO(''); setLinkedDN(''); setLinkedPI('');
                                                setBillDiscount(0);
                                            }}
                                            className="w-full text-sm p-1.5 pr-6 border border-slate-200 rounded bg-white appearance-none text-slate-700 focus:outline-none focus:border-[#F5C742] disabled:bg-slate-50 disabled:text-slate-500">
                                            <option>Direct Sale</option>
                                            <option>Against Sales Order</option>
                                            <option>Against Delivery Note</option>
                                            <option>Against Proforma Invoice</option>
                                        </select>
                                        <ChevronDown size={14} className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                                    </div>
                                </div>

                                {/* CONDITIONAL SOURCE DOCUMENT SELECTOR */}
                                {invoiceTypeUI === 'Against Sales Order' && (
                                    <div className="flex flex-col gap-1 min-w-0">
                                        <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wide truncate">Sales Order</label>
                                        <div className="relative">
                                            <select value={linkedSO} onChange={e => handleSOChange(e.target.value)} disabled={isReadOnlyInvoice} className="w-full text-sm p-1.5 pr-6 border border-slate-200 rounded bg-white appearance-none text-slate-700 focus:outline-none focus:border-[#F5C742] disabled:bg-slate-50 disabled:text-slate-500">
                                                <option value="">Select SO...</option>
                                                {salesOrdersList.filter(s => s.status !== 'CANCELLED').map(s => <option key={s.id} value={s.soNumber}>{s.soNumber} - {s.customerName}</option>)}
                                            </select>
                                            <ChevronDown size={14} className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                                        </div>
                                    </div>
                                )}

                                {invoiceTypeUI === 'Against Delivery Note' && (
                                    <div className="flex flex-col gap-1 min-w-0">
                                        <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wide truncate">Delivery Note</label>
                                        <div className="relative">
                                            <select value={linkedDN} onChange={e => handleDNChange(e.target.value)} disabled={isReadOnlyInvoice} className="w-full text-sm p-1.5 pr-6 border border-slate-200 rounded bg-white appearance-none text-slate-700 focus:outline-none focus:border-[#F5C742] disabled:bg-slate-50 disabled:text-slate-500">
                                                <option value="">Select DN...</option>
                                                {deliveryNotesList.filter(d => d.status !== 'CANCELLED').map(d => <option key={d.id} value={d.dnNumber}>{d.dnNumber} - {d.customerName}</option>)}
                                            </select>
                                            <ChevronDown size={14} className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                                        </div>
                                    </div>
                                )}

                                {invoiceTypeUI === 'Against Proforma Invoice' && (
                                    <div className="flex flex-col gap-1 min-w-0">
                                        <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wide truncate">Proforma Invoice</label>
                                        <div className="relative">
                                            <select value={linkedPI} onChange={e => handlePIChange(e.target.value)} disabled={isReadOnlyInvoice} className="w-full text-sm p-1.5 pr-6 border border-slate-200 rounded bg-white appearance-none text-slate-700 focus:outline-none focus:border-[#F5C742] disabled:bg-slate-50 disabled:text-slate-500">
                                                <option value="">Select PI...</option>
                                                {proformaList.filter(p => p.status !== 'CANCELLED').map(p => <option key={p.id} value={p.proformaNo}>{p.proformaNo} - {p.customerName}</option>)}
                                            </select>
                                            <ChevronDown size={14} className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                                        </div>
                                    </div>
                                )}

                                <div className="flex flex-col gap-1 min-w-0">
                                    <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wide truncate">Branch</label>
                                    <input
                                        value={branch || defaultBranch?.name || ''}
                                        readOnly
                                        title={branch || defaultBranch?.name || ''}
                                        className="w-full text-sm p-1.5 border border-slate-200 rounded bg-slate-50 text-slate-600 truncate focus:outline-none"
                                    />
                                </div>

                                {/* Salesperson — present ONLY while back-office attribution is on.
                                    With the setting off the field is absent entirely rather than
                                    falling back to the old free-text employee picker: that picker
                                    accepted any employee, which is exactly what the eligibility
                                    rule exists to stop, and a tenant that has not enabled the
                                    feature should not be collecting an attribution at all. The
                                    legacy `salesperson` STRING is untouched on existing invoices
                                    and still saved with whatever the invoice already carries — no
                                    report or printed document changes. */}
                                {salespersonEnabled && (
                                <div className="flex flex-col gap-1 min-w-0">
                                    <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wide truncate">Salesperson</label>
                                    <div className="relative">
                                        {/* Restricted to ACTIVE, salesperson-eligible employees and
                                            bound by employee ID; the name is display only, and the
                                            server re-resolves and re-validates the employee
                                            regardless of what the client sends. */}
                                        <select
                                            value={salespersonEmployeeId}
                                            onChange={e => {
                                                const id = e.target.value;
                                                setSalespersonEmployeeId(id);
                                                // Keep the legacy string in step so existing
                                                // reports and printed documents are unaffected.
                                                const picked = salespersonOptions.find(o => String(o.id) === String(id));
                                                setSalesperson(picked ? picked.name : '');
                                            }}
                                            disabled={isReadOnlyInvoice}
                                            className="w-full text-sm p-1.5 pr-6 border border-slate-200 rounded bg-white appearance-none text-slate-700 focus:outline-none focus:border-[#F5C742] disabled:bg-slate-50 disabled:text-slate-500"
                                        >
                                            <option value="">Select salesperson...</option>
                                            {salespersonOptions.map(emp => (
                                                <option key={emp.id} value={emp.id}>
                                                    {emp.name}{emp.employeeCode ? ` · ${emp.employeeCode}` : ''}
                                                </option>
                                            ))}
                                        </select>
                                        <ChevronDown size={14} className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                                    </div>
                                </div>
                                )}
                            </div>

                            <div className="grid grid-cols-1 xl:grid-cols-4 gap-6 flex-1">
                                {/* MAIN COLUMN */}
                                <div className="xl:col-span-3 space-y-4 min-w-0">
                                    {/* CUSTOMER + SHIPPING — unified panel, side-by-side in a wide card */}
                                    <div className="bg-white rounded-lg border border-slate-200">
                                    <CustomerShippingPanel
                                        layout="horizontal"
                                        selectedCustomer={selectedCustomer}
                                        onOpenCustomerSearch={() => { if (!isGeneratedFromDN && !isReadOnlyInvoice) setIsCustomerSearchOpen(true); }}
                                        onCustomerUpdated={setSelectedCustomer}
                                        shippingAddress={shippingAddress}
                                        onShippingChange={setShippingAddress}
                                        expectedDispatch={deliveryDate}
                                        onExpectedDispatchChange={setDeliveryDate}
                                        isReadOnly={isReadOnlyInvoice}
                                        currency={invoiceCurrency}
                                        creditAlert={
                                            selectedCustomer && selectedCustomer.creditLimitAmount > 0 &&
                                            (customerOutstanding + netTotal) > selectedCustomer.creditLimitAmount
                                                ? salesSettings?.creditLimitPolicy === 'BLOCK'
                                                    ? (
                                                        <div className="mt-2 p-2.5 bg-red-50 border border-red-300 rounded-lg text-red-800 text-[11px] leading-relaxed flex items-start gap-2">
                                                            <AlertCircle size={14} className="mt-0.5 shrink-0 text-red-600" />
                                                            <p>
                                                                <strong>Credit Limit Blocked:</strong> The projected outstanding balance
                                                                (<CurrencyAmount value={customerOutstanding + netTotal} currency={invoiceCurrency} />) exceeds this customer's
                                                                credit limit of <CurrencyAmount value={selectedCustomer.creditLimitAmount} currency={invoiceCurrency} />.
                                                                Saving is blocked until the balance is within limit.
                                                            </p>
                                                        </div>
                                                    )
                                                    : salesSettings?.creditLimitPolicy === 'WARNING'
                                                        ? (
                                                            <div className="mt-2 p-2.5 bg-yellow-50 border border-yellow-200 rounded-lg text-yellow-800 text-[11px] leading-relaxed flex items-start gap-2">
                                                                <AlertCircle size={14} className="mt-0.5 shrink-0 text-yellow-600" />
                                                                <p>
                                                                    <strong>Credit Warning:</strong> The projected outstanding balance
                                                                    (<CurrencyAmount value={customerOutstanding + netTotal} currency={invoiceCurrency} />) exceeds this customer's
                                                                    credit limit of <CurrencyAmount value={selectedCustomer.creditLimitAmount} currency={invoiceCurrency} />.
                                                                </p>
                                                            </div>
                                                        )
                                                        : null
                                                : null
                                        }
                                    />
                                    </div>

                                    {/* CUSTOMER SELECTOR MODAL */}
                                    <CustomerSelector
                                        isOpen={isCustomerSearchOpen}
                                        onClose={() => setIsCustomerSearchOpen(false)}
                                        onSelect={(cust) => { handleSelectCustomer(cust); setIsCustomerSearchOpen(false); }}
                                        customers={customersList}
                                        selectedCode={selectedCustomer?.code || ''}
                                        onCustomerCreated={async () => {
                                            const data = await getAllCustomers();
                                            setCustomersList(Array.isArray(data) ? data : []);
                                        }}
                                    />

                                    {/* PRICE LEVEL */}
                                    {(hasCustomLevels || (priceLevelEffective.level && !priceLevelEffective.level.systemDefault) || customerPricingStatus?.liveMappings > 0) && (
                                        <div className="flex items-center justify-between gap-3 bg-white px-5 py-2 rounded-lg border border-slate-200 shadow-sm">
                                            <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Price level</span>
                                            <PriceLevelSelect
                                                levels={activePriceLevels}
                                                value={explicitPriceLevelId}
                                                onChange={setExplicitPriceLevelId}
                                                effective={priceLevelEffective}
                                                customerLevelName={customerPriceLevel && customerPriceLevel.active !== false ? customerPriceLevel.name : null}
                                                pending={priceLevelPending}
                                                error={priceLevelError}
                                                customerPricing={customerPricing}
                                                disabled={isReadOnlyInvoice}
                                            />
                                        </div>
                                    )}

                                    {/* INVOICE ITEMS */}
                                    <div className="bg-white p-5 rounded-lg border border-slate-200 shadow-sm">
                                        <div className="flex justify-between items-center mb-2">
                                            <h3 className="text-[13px] font-bold text-slate-700 flex items-center gap-2">Invoice Items {isGeneratedFromDN && <span className="ml-2 text-[10px] bg-purple-100 text-purple-700 px-2 py-0.5 rounded font-medium border border-purple-200">Generated from DNs</span>}
                                                <span className="inline-flex items-center gap-1 text-[10px] bg-blue-50 text-blue-700 px-2 py-0.5 rounded-full font-medium border border-blue-200"><Zap size={10} /> Fast Entry</span>
                                            </h3>
                                            <div className="flex items-center gap-2">
                                                {/* VAT mode toggle — drives line tax math. */}
                                                <div className="inline-flex rounded-md border border-slate-200 overflow-hidden text-[11px] font-semibold">
                                                    <button
                                                        type="button"
                                                        disabled={isReadOnlyInvoice}
                                                        onClick={() => setVatMode('EXCLUSIVE')}
                                                        className={`px-2.5 py-1 transition-colors ${vatMode === 'EXCLUSIVE' ? 'bg-yellow-400 text-slate-900' : 'bg-white text-slate-500 hover:bg-slate-50'}`}
                                                        title="Prices entered exclude VAT — tax added on top"
                                                    >VAT Excl.</button>
                                                    <button
                                                        type="button"
                                                        disabled={isReadOnlyInvoice}
                                                        onClick={() => setVatMode('INCLUSIVE')}
                                                        className={`px-2.5 py-1 border-l border-slate-200 transition-colors ${vatMode === 'INCLUSIVE' ? 'bg-yellow-400 text-slate-900' : 'bg-white text-slate-500 hover:bg-slate-50'}`}
                                                        title="Prices entered already include VAT — tax extracted out"
                                                    >VAT Incl.</button>
                                                </div>
                                                {/* ✅ SELECT FROM CATALOG BUTTON */}
                                                {!isGeneratedFromDN && !isReadOnlyInvoice && (
                                                    <>
                                                        <button
                                                            onClick={() => setIsProductSelectorOpen(true)}
                                                            className="flex items-center gap-1 px-2.5 py-1 bg-yellow-400 text-slate-900 text-[11px] font-semibold rounded hover:bg-yellow-500"
                                                        >
                                                            <Plus size={14} /> Select from Catalog
                                                        </button>
                                                    </>
                                                )}
                                            </div>
                                        </div>
                                        <div className="border border-slate-100 rounded-lg overflow-hidden">
                                            {/* Show more rows (closer to the left column height), then scroll inside for long invoices */}
                                            <div ref={entryTableRef} className="min-h-[320px] md:min-h-[420px] xl:min-h-[520px] max-h-[380px] md:max-h-[520px] xl:max-h-[680px] overflow-auto">
                                                <table className="bb-nowrap-table w-full text-[11px] text-left min-w-[860px]">
                                                    <thead className="sticky top-0 z-10 bg-[#FBFBFD] border-b border-slate-200 text-[10px] font-semibold text-slate-600">
                                                        <tr>
                                                            <th className="px-3 py-2 w-8 text-center text-slate-400">#</th>
                                                            <th className="px-3 py-2 min-w-[320px]">
                                                                <ItemDescriptionHeader
                                                                    itemCount={items.length}
                                                                    expandedRowsCount={Object.keys(expandedRows).length}
                                                                    onToggleAll={toggleAllDescriptions}
                                                                />
                                                            </th>
                                                            <th className="px-3 py-2 w-16 text-center">Unit</th>
                                                            <th className="px-3 py-2 w-24 text-center">Qty</th>
                                                            <th className="px-3 py-2 w-32 text-right">Price</th>
                                                            <th className="px-3 py-2 w-24 text-right">Line total</th>
                                                            {salesType === 'DIRECT_SALE' && (
                                                                <th className="px-3 py-2 w-32 text-left">Warehouse</th>
                                                            )}
                                                            <th className="px-3 py-2 w-16 text-center">Remarks</th>
                                                        </tr>
                                                    </thead>
                                                    <tbody className="divide-y divide-slate-100/50">
                                                        {orderRowsForEntryDisplay(items).map(({ item, rowNo, blank }) => {
                                                            const isVoided = Boolean(item.voided ?? item.isVoided ?? false);
                                                            return (
                                                            <React.Fragment key={item.id}>
                                                                <tr {...entryRowAttrs({ item, blank })} className={`group transition-colors align-middle ${isVoided ? 'bg-red-50/50' : 'hover:bg-slate-50/50 bg-white'}`}>
                                                                    {/* Index */}
                                                                    <td className="px-3 py-2 text-center text-slate-400 text-[11px] font-medium">{rowNo}</td>

                                                                    {/* Item / Description */}
                                                                    <td className="px-3 py-2">
                                                                        {isVoided && (
                                                                            <span className="inline-block mb-1 px-1.5 py-0.5 rounded text-[9px] font-bold bg-red-100 text-red-600 border border-red-200">VOID</span>
                                                                        )}
                                                                        {/* QA-FAST-ENTRY: empty rows show inline product-search input */}
                                                                        {isBlankInvoiceRow(item) ? (
                                                                            <InlineProductSearchCell
                                                                                value={pendingFastEntryRowId === item.id ? pendingFastEntrySearch : ''}
                                                                                inputRef={(el) => {
                                                                                    if (el) inlineSearchRefs.current[item.id] = el;
                                                                                    else delete inlineSearchRefs.current[item.id];
                                                                                }}
                                                                                isReadOnly={isReadOnlyInvoice || isGeneratedFromDN}
                                                                                onChange={(text) => {
                                                                                    setPendingFastEntryRowId(item.id);
                                                                                    setPendingFastEntrySearch(text);
                                                                                }}
                                                                                onOpenSelector={(text) => {
                                                                                    setPendingFastEntryRowId(item.id);
                                                                                    setPendingFastEntrySearch(text);
                                                                                    setIsProductSelectorOpen(true);
                                                                                }}
                                                                            />
                                                                        ) : (
                                                                        <ItemDescriptionCell
                                                                            item={item}
                                                                            isExpanded={expandedRows[item.id]}
                                                                            onToggleExpand={toggleRowDescription}
                                                                            onItemChange={handleItemChange}
                                                                            onFocusCode={() => {
                                                                                fetchItemContext(item.code || item.itemCode);
                                                                            }}
                                                                            onOpenProductSelection={() => setIsProductSelectorOpen(true)}
                                                                            onCheckStock={() => { setSelectedStockItem(item); setIsItemStockModalOpen(true); }}
                                                                            onOpenSettings={() => setSelectedAddonItem({ ...item })}
                                                                            showSettings={true}
                                                                            isReadOnly={isReadOnlyInvoice}
                                                                            footerAllocation={footerLineById.get(item.id)}
                                                                            showFooterBreakdown={showFooterBreakdown}
                                                                            page="salesInvoice"
                                                                        />
                                                                        )}
                                                                        {item.batchControlled && (
                                                                            <button
                                                                                type="button"
                                                                                onClick={(e) => {
                                                                                    e.stopPropagation();
                                                                                    if (salesType !== 'DIRECT_SALE' || isReadOnlyInvoice) {
                                                                                        return;
                                                                                    }
                                                                                    if (!invoiceId || !item.invoiceItemId) {
                                                                                        alert('Save this invoice as Draft before selecting batches.');
                                                                                        return;
                                                                                    }
                                                                                    setBatchSelectionTarget({ item });
                                                                                }}
                                                                                disabled={salesType !== 'DIRECT_SALE' || isReadOnlyInvoice}
                                                                                className={`mt-2 inline-flex items-center gap-1 rounded border px-2 py-1 text-[10px] font-bold disabled:cursor-not-allowed disabled:opacity-70 ${
                                                                                    Number(item.batchSelectedQuantity || 0) >= Number(item.baseRequiredQuantity || item.qty || 0)
                                                                                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                                                                        : 'border-amber-200 bg-amber-50 text-amber-700'
                                                                                }`}
                                                                                title={salesType === 'DIRECT_SALE'
                                                                                    ? 'Select batches for this direct invoice line'
                                                                                    : 'Batch details are inherited from the source Delivery Note'}
                                                                            >
                                                                                Batches {Number(item.batchSelectedQuantity || 0)}/{Number(item.baseRequiredQuantity || item.qty || 0)}
                                                                            </button>
                                                                        )}
                                                                        {Array.isArray(item.batchSelections) && item.batchSelections.length > 0 && (
                                                                            <div className="mt-1 flex flex-wrap gap-1">
                                                                                {item.batchSelections.map((batch, batchIndex) => (
                                                                                    <span
                                                                                        key={batch.allocationId || batch.batchMasterId || `${batch.batchNumber}-${batchIndex}`}
                                                                                        className="inline-flex rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600"
                                                                                    >
                                                                                        {batch.batchNumber}
                                                                                    </span>
                                                                                ))}
                                                                            </div>
                                                                        )}

                                                                    </td>

                                                                    {/* Unit */}
                                                                    <td className="px-3 py-2 text-center">

                                                                        <select
                                                                            disabled={isReadOnlyInvoice || isGeneratedFromDN}
                                                                            className="w-full bg-transparent outline-none text-center text-xs text-slate-600 appearance-none font-medium cursor-pointer disabled:text-slate-400 disabled:cursor-not-allowed"
                                                                            value={item.unit}
                                                                            onChange={(e) => handleItemChange(item.id, 'unit', e.target.value)}
                                                                        >
                                                                            {(item.availableUnits || ['PCS']).map(u => <option key={u} value={u}>{u}</option>)}
                                                                        </select>

                                                                    </td>

                                                                    {/* Qty */}
                                                                    <td className="px-3 py-2 text-center">

                                                                        <input
                                                                            disabled={isGeneratedFromDN || isReadOnlyInvoice}
                                                                            id={`qty-${item.id}`}
                                                                            type="number"
                                                                            min="1"
                                                                            className={`w-full bg-transparent border-b border-transparent hover:border-slate-200 focus:border-yellow-400/50 text-center outline-none font-semibold text-xs transition-colors py-1 ${(isGeneratedFromDN || isReadOnlyInvoice) ? 'text-slate-400 cursor-not-allowed' : 'text-slate-700'}`}
                                                                            value={item.qty === 0 ? '' : item.qty}
                                                                            onChange={(e) => handleItemChange(item.id, 'qty', e.target.value)}
                                                                            onKeyDown={(e) => {
                                                                                if (e.key === 'Tab' && !e.shiftKey) {
                                                                                    const priceEl = document.getElementById(`price-${item.id}`);
                                                                                    if (priceEl) { e.preventDefault(); priceEl.focus(); priceEl.select?.(); }
                                                                                }
                                                                            }}
                                                                            placeholder="0"
                                                                        />

                                                                    </td>



                                                                    {/* FOC */}
                                                                    <td className="hidden px-3 py-2 text-center align-top">

                                                                        <div className="flex flex-col gap-1">
                                                                            <input
                                                                                type="number"
                                                                                className="w-full bg-transparent border-b border-transparent hover:border-slate-200 focus:border-yellow-400/50 text-center outline-none font-semibold text-xs text-slate-700 transition-colors py-1"
                                                                                value={item.foc === 0 ? '' : item.foc || ''}
                                                                                onChange={(e) => handleItemChange(item.id, 'foc', e.target.value)}
                                                                                placeholder="—"
                                                                            />
                                                                            <select
                                                                                className="w-full bg-transparent outline-none text-center text-[10px] text-slate-500 appearance-none font-medium cursor-pointer opacity-70 hover:opacity-100 transition-opacity"
                                                                                value={item.focUnit || 'PCS'}
                                                                                onChange={(e) => handleItemChange(item.id, 'focUnit', e.target.value)}
                                                                            >
                                                                                {(item.availableUnits || ['PCS']).map(u => <option key={u} value={u}>{u}</option>)}
                                                                            </select>
                                                                        </div>

                                                                    </td>

                                                                    {/* Price */}
                                                                    <td className="px-3 py-2 text-right">

                                                                        <input
                                                                            disabled={isGeneratedFromDN || isReadOnlyInvoice}
                                                                            id={`price-${item.id}`}
                                                                            type="number"
                                                                            className={`w-full text-right bg-transparent border-b border-transparent hover:border-slate-200 focus:border-yellow-400/50 outline-none font-semibold text-xs transition-colors py-1 ${(isGeneratedFromDN || isReadOnlyInvoice) ? 'text-slate-400 cursor-not-allowed' : 'text-slate-700'}`}
                                                                            value={item.price === 0 ? '' : item.price}
                                                                            onChange={(e) => handleItemChange(item.id, 'price', e.target.value)}
                                                                            onKeyDown={(e) => {
                                                                                if (e.key === 'Tab' && !e.shiftKey && !isReadOnlyInvoice && !isGeneratedFromDN) {
                                                                                    e.preventDefault();
                                                                                    const newRow = createBlankInvoiceItem();
                                                                                    const openRow = findOpenEntryRow(items, isBlankInvoiceRow);
                                                                                    if (openRow) { inlineSearchRefs.current[openRow.id]?.focus({ preventScroll: true }); return; }
                                                                                    focusNextInlineSearchRef.current = newRow.id;
                                                                                    setItems(prev => [...prev, newRow]);
                                                                                }
                                                                            }}
                                                                            placeholder="0.00"
                                                                        />
                                                                        <PriceSourceTag line={item} />
                                                                        {/* Cost Code: the line cost in the shop's letter code, so the
                                                                            seller can price against it with the customer watching. */}
                                                                        {salesCostDisplay(salesSettings).mode === 'COST_CODE' && Number(item.cost) > 0 && !isBlankInvoiceRow(item) && (
                                                                            <div className="mt-0.5 text-[9px] text-slate-400" data-testid="invoice-line-cost-code">
                                                                                C: <CostValue value={item.cost} display={salesCostDisplay(salesSettings)} className="text-slate-500" />
                                                                            </div>
                                                                        )}

                                                                    </td>

                                                                    {/* Disc % */}
                                                                    <td className="hidden px-3 py-2 text-right">

                                                                        <input
                                                                            disabled={isGeneratedFromDN || isReadOnlyInvoice}
                                                                            type="number"
                                                                            className={`w-full text-right bg-transparent border-b border-transparent hover:border-slate-200 focus:border-yellow-400/50 outline-none font-semibold text-xs transition-colors py-1 ${(isGeneratedFromDN || isReadOnlyInvoice) ? 'text-slate-400 cursor-not-allowed' : 'text-slate-700'}`}
                                                                            value={item.disc === 0 ? '' : item.disc}
                                                                            onChange={(e) => handleItemChange(item.id, 'disc', e.target.value)}
                                                                            placeholder="0"
                                                                        />

                                                                    </td>

                                                                    {/* Line Total — voided lines show the real net as negative (no
                                                                        strike-through); excluded from the total, disclosed below. */}
                                                                    <td className="px-3 py-2 text-right">

                                                                        <div className={`font-bold text-[13px] flex flex-col items-end ${isVoided ? 'text-red-500' : 'text-slate-800'}`}>
                                                                            {isVoided
                                                                                ? `- ${((item.net) || (item.total) || 0).toFixed(2)}`
                                                                                : (showFooterBreakdown && footerLineById.get(item.id)
                                                                                    ? Number(footerLineById.get(item.id).total).toFixed(2)
                                                                                    : ((item.net) || (item.total) || 0).toFixed(2))}
                                                                        </div>

                                                                    </td>

                                                                    {/* Warehouse (Direct Sale Only) */}
                                                                    {salesType === 'DIRECT_SALE' && (
                                                                        <td className="px-3 py-2">

                                                                            <select
                                                                                disabled={isReadOnlyInvoice}
                                                                                className="w-full bg-transparent border-b border-transparent hover:border-slate-200 focus:border-yellow-400/50 outline-none text-xs font-semibold text-slate-700 transition-colors py-1 appearance-none cursor-pointer disabled:text-slate-400 disabled:cursor-not-allowed"
                                                                                value={item.warehouseId || ''}
                                                                                onChange={(e) => handleItemChange(item.id, 'warehouseId', e.target.value)}
                                                                            >
                                                                                <option value="" className="text-slate-400">Select...</option>
                                                                                {warehousesList.map(w => (
                                                                                    <option key={w.id} value={w.id}>{w.name}</option>
                                                                                ))}
                                                                            </select>

                                                                        </td>
                                                                    )}

                                                                    {/* Remarks / Action */}
                                                                    <td className="px-3 py-2 text-center">
                                                                        <div className="flex items-center justify-center">
                                                                            {!isGeneratedFromDN && !isReadOnlyInvoice && (
                                                                                <button onClick={() => handleDeleteItem(item.id)} className="text-slate-300 hover:text-red-500 transition-colors">
                                                                                    <Trash2 size={16} />
                                                                                </button>
                                                                            )}
                                                                        </div>
                                                                    </td>
                                                                </tr>

                                                                {/* Expanded Description Row */}
                                                                {expandedRows[item.id] && (
                                                                    <tr className="bg-white">
                                                                        <td></td>
                                                                        <td colSpan={salesType === 'DIRECT_SALE' ? 7 : 6} className="px-0 pb-4 pt-1">
                                                                            <div className="ml-[60px] mr-4 p-3 rounded-r-[10px] border-l-[3px] border-[#FFD700] bg-[#FFFDE7]/60 shadow-[inset_0_1px_4px_rgba(0,0,0,0.02)]">
                                                                                <div className="flex justify-between items-center mb-1.5">
                                                                                    <div className="flex items-center gap-1.5 text-[9px] font-bold text-[#B8860B] tracking-widest uppercase">
                                                                                        <Menu size={10} strokeWidth={3} className="opacity-80" /> PRODUCT DESCRIPTION
                                                                                    </div>
                                                                                    <span className="text-[9px] text-yellow-700/50 font-medium">
                                                                                        {(item.remarks || '').length} chars
                                                                                    </span>
                                                                                </div>
                                                                                <textarea
                                                                                    rows="1"
                                                                                    readOnly={isReadOnlyInvoice}
                                                                                    className="w-full bg-transparent text-[11px] text-slate-600 outline-none placeholder:text-yellow-700/30 resize-none font-medium leading-relaxed read-only:text-slate-500"
                                                                                    value={item.remarks || ''}
                                                                                    onChange={(e) => handleItemChange(item.id, 'remarks', e.target.value)}
                                                                                    placeholder="Enter product description — auto-loaded from product master, fully editable..."
                                                                                    onInput={(e) => {
                                                                                        e.target.style.height = 'auto';
                                                                                        e.target.style.height = (e.target.scrollHeight) + 'px';
                                                                                    }}
                                                                                />
                                                                            </div>
                                                                        </td>
                                                                    </tr>
                                                                )}
                                                            </React.Fragment>
                                                        );})}
                                                    </tbody>
                                                </table>
                                            </div>
                                            {/* QA-FAST-ENTRY: Quick Entry hint bar */}
                                            <div className="mt-2 px-3 py-2 bg-blue-50/30 border border-blue-100/60 rounded-md flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                                                <span className="inline-flex items-center gap-1 text-blue-600 font-semibold"><Zap size={11} /> Quick Entry:</span>
                                                <span>Type name →</span>
                                                <kbd className="px-1.5 py-0.5 bg-white border border-slate-200 rounded text-[10px] font-mono text-slate-600">Enter</kbd>
                                                <span>Select →</span>
                                                <kbd className="px-1.5 py-0.5 bg-white border border-slate-200 rounded text-[10px] font-mono text-slate-600">Tab</kbd>
                                                <span>Qty →</span>
                                                <kbd className="px-1.5 py-0.5 bg-white border border-slate-200 rounded text-[10px] font-mono text-slate-600">Tab</kbd>
                                                <span>Price →</span>
                                                <kbd className="px-1.5 py-0.5 bg-white border border-slate-200 rounded text-[10px] font-mono text-slate-600">Tab</kbd>
                                                <span>New row</span>
                                                <span className="ml-auto text-slate-400">Tip: Use ↑↓ arrows to navigate items</span>
                                            </div>
                                        </div>
                                    </div>

                                    {/* NOTES — Customer Notes | Internal Notes, side by side, matching
                                        the Quotations reference layout. Fields/handlers unchanged. */}
                                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                                        <div className="bg-white rounded-lg border border-slate-200 p-4 h-full">
                                            <h3 className="text-xs font-bold text-slate-700 mb-2 flex items-center gap-2">
                                                <FileText size={14} className="text-slate-400" /> Customer Notes
                                            </h3>
                                            <div className="flex flex-col">
                                                <label className="text-[10px] font-semibold text-slate-500 mb-1">Notes to Customer (prints on invoice)</label>
                                                <textarea
                                                    rows="3"
                                                    readOnly={isReadOnlyInvoice}
                                                    value={invoiceNotes}
                                                    onChange={(e) => setInvoiceNotes(e.target.value)}
                                                    className="w-full text-xs p-2 border border-slate-200 rounded resize-none focus:outline-none focus:border-[#F5C742] read-only:bg-slate-50 read-only:text-slate-500"
                                                    placeholder="Thank you for your business!"
                                                />
                                            </div>
                                        </div>
                                        <div className="bg-white rounded-lg border border-slate-200 p-4 h-full">
                                            <h3 className="text-xs font-bold text-slate-700 mb-2 flex items-center gap-2">
                                                <FileText size={14} className="text-slate-400" /> Internal Notes
                                            </h3>
                                            <div className="flex flex-col">
                                                <label className="text-[10px] font-semibold text-slate-500 mb-1">Internal Notes (only visible to staff)</label>
                                                <textarea rows="3" readOnly={isReadOnlyInvoice} className="w-full text-xs p-2 border border-slate-200 rounded resize-none focus:outline-none focus:border-[#F5C742] read-only:bg-slate-50 read-only:text-slate-500" placeholder="e.g., Special discount approved by manager"></textarea>
                                            </div>
                                        </div>
                                    </div>

                                    {/* TERMS & CONDITIONS — this invoice's own terms, pre-filled from the
                                        default Sales Invoice print template; printed instead of it. */}
                                    <DocumentTermsCard
                                        category="Sales Invoice"
                                        branchId={activeBranch?.id}
                                        value={termsConditions}
                                        onChange={setTermsConditions}
                                        readOnly={isReadOnlyInvoice}
                                        documentLabel="invoice"
                                    />
                                </div> {/* End Main Column */}

                                {/* ======================= RIGHT COLUMN (SUMMARY & SIDEBAR) =======================
                                    Sticky rail: keeps Totals & Payment Summary, Item Availability and
                                    Price History visible while the main column scrolls. */}
                                <div className="xl:col-span-1 space-y-4 xl:sticky xl:top-4 xl:self-start">
                                    {/* 5. TOTALS & PAYMENT SECTION */}
                                    <div className="bg-white p-5 rounded-lg border border-slate-200 shadow-sm">
                                        <h3 className="text-sm font-bold text-slate-700 mb-4">Totals & Payment Summary</h3>
                                        <div className="flex flex-col gap-6">

                                            {/* LEFT: Invoice Totals */}
                                            <div className="flex-1 space-y-2" data-bb-skip-aed-symbol="true">
                                                <div className="flex justify-between text-xs text-slate-600">
                                                    <span>Subtotal</span>
                                                    <CurrencyAmount value={subTotal} currency={invoiceCurrency} />
                                                </div>
                                                <div className="flex justify-between text-xs text-red-500">
                                                    <span>Total Discount</span>
                                                    <span>- <CurrencyAmount value={totalDiscount} currency={invoiceCurrency} /></span>
                                                </div>
                                                <div className="flex justify-between text-xs text-slate-600 items-center">
                                                    <span className="flex items-center gap-1.5">
                                                        <span title={FOOTER_DISCOUNT_HELP} className="cursor-help border-b border-dotted border-slate-400">Footer Discount</span>
                                                        <button
                                                            type="button"
                                                            disabled={isReadOnlyInvoice}
                                                            onClick={() => { setBillDiscountType(t => t === 'percent' ? 'amount' : 'percent'); setBillDiscount(0); }}
                                                            className="text-[10px] px-1.5 py-0.5 rounded border border-slate-300 bg-slate-50 hover:bg-yellow-50 hover:border-yellow-400 disabled:cursor-not-allowed transition-colors"
                                                            title="Toggle between percentage and fixed amount"
                                                        >{billDiscountType === 'percent' ? '%' : 'AED'}</button>
                                                        <input
                                                            type="number"
                                                            min="0"
                                                            max={billDiscountType === 'percent' ? 100 : undefined}
                                                            step={billDiscountType === 'percent' ? 1 : 0.01}
                                                            disabled={isReadOnlyInvoice}
                                                            value={billDiscount}
                                                            onChange={(e) => setBillDiscount(Number(e.target.value))}
                                                            className="w-16 border border-slate-300/50 rounded px-1 text-center focus:outline-none focus:border-yellow-400 disabled:bg-slate-50 disabled:text-slate-500 disabled:cursor-not-allowed"
                                                        />
                                                    </span>
                                                    <span className="font-medium text-red-500">- <CurrencyAmount value={billDiscountAmount} currency={invoiceCurrency} /></span>
                                                </div>
                                                {showFooterBreakdown && (
                                                    <p className="text-[10px] leading-snug text-slate-400 -mt-1" data-testid="footer-discount-help">
                                                        {FOOTER_DISCOUNT_HELP}
                                                    </p>
                                                )}
                                                <div className="flex justify-between text-xs text-slate-600">
                                                    <span>Taxable Amount</span>
                                                    <CurrencyAmount value={invoiceSummary.taxableTotal} currency={invoiceCurrency} />
                                                </div>
                                                <div className="flex justify-between text-xs text-slate-600">
                                                    <span>Total Tax (VAT)</span>
                                                    <CurrencyAmount value={totalTax} currency={invoiceCurrency} />
                                                </div>
                                                <div className="flex justify-between text-xs text-slate-600 items-center">
                                                    <span>Delivery Charge</span>
                                                    <span className="flex items-center gap-1">
                                                        <CurrencySymbol currency={invoiceCurrency} />
                                                        <input
                                                            type="number"
                                                            min="0"
                                                            step="0.01"
                                                            disabled={isReadOnlyInvoice}
                                                            value={deliveryCharge}
                                                            onChange={(e) => setDeliveryCharge(Number(e.target.value))}
                                                            className="w-20 text-right border-b border-slate-300 focus:border-yellow-400 outline-none bg-transparent disabled:bg-slate-50 disabled:text-slate-500 disabled:cursor-not-allowed"
                                                        />
                                                    </span>
                                                </div>
                                                <div className="flex justify-between text-xs text-slate-600 items-center">
                                                    <span className="flex items-center gap-2">
                                                        Round Off
                                                        {!isReadOnlyInvoice && (
                                                            <button
                                                                type="button"
                                                                onClick={() => setRoundOffManual(v => !v)}
                                                                className="text-[10px] text-slate-400 hover:text-yellow-600 underline decoration-dotted"
                                                                title={roundOffManual ? 'Switch back to automatic rounding' : 'Enter a manual round-off'}
                                                            >
                                                                {roundOffManual ? 'Auto' : 'Edit'}
                                                            </button>
                                                        )}
                                                    </span>
                                                    <span className="flex items-center gap-1">
                                                        <CurrencySymbol currency={invoiceCurrency} />
                                                        {roundOffManual ? (
                                                            <input
                                                                type="number"
                                                                step="0.01"
                                                                disabled={isReadOnlyInvoice}
                                                                value={roundOff}
                                                                onChange={(e) => setRoundOff(Number(e.target.value))}
                                                                className="w-20 text-right border-b border-slate-300 focus:border-yellow-400 outline-none bg-transparent disabled:bg-slate-50 disabled:text-slate-500 disabled:cursor-not-allowed"
                                                            />
                                                        ) : (
                                                            <span className="w-20 text-right tabular-nums">{effectiveRoundOff.toFixed(2)}</span>
                                                        )}
                                                    </span>
                                                </div>
                                                {/* Informational: voided lines are excluded from Net Invoice
                                                    Amount; this row just discloses what was voided. Shown
                                                    only when at least one line was voided. */}
                                                {invoiceSummary.voidedCount > 0 && (
                                                    <div className="flex justify-between text-xs text-red-500">
                                                        <span>Voided Items ({invoiceSummary.voidedCount})</span>
                                                        <span className="font-medium">- <CurrencyAmount value={invoiceSummary.voidedTotal} currency={invoiceCurrency} /></span>
                                                    </div>
                                                )}
                                                <div className="flex justify-between text-base font-bold text-slate-800 border-t border-slate-200 pt-2 my-2">
                                                    <span>Net Invoice Amount</span>
                                                    <CurrencyAmount value={netTotal} currency={invoiceCurrency} />
                                                </div>
                                            </div>

                                            {/* RIGHT: Payment */}
                                            <div className="flex-1 space-y-2" data-bb-skip-aed-symbol="true">
                                                {!isWalkInCustomer && (
                                                <div className="flex justify-between text-xs text-slate-600">
                                                    <span>Previous Outstanding</span>
                                                    <CurrencyAmount value={previousOutstanding} currency={invoiceCurrency} />
                                                </div>
                                                )}
                                                <div className="flex justify-between text-xs text-slate-600">
                                                    <span>This Invoice Amount</span>
                                                    <CurrencyAmount value={netTotal} currency={invoiceCurrency} />
                                                </div>

                                                {/* QA-032: show the SO advance brought into this invoice so it's
                                                    obvious where the pre-filled payment came from. */}
                                                {carriedSoAdvance > 0 && (
                                                    <div className="flex justify-between text-xs text-emerald-700 bg-emerald-50 border border-emerald-100 rounded px-2 py-1">
                                                        <span title="Advance already received against the linked Sales Order">
                                                            Advance from SO {linkedSO ? `(${linkedSO})` : ''}
                                                        </span>
                                                        <CurrencyAmount value={carriedSoAdvance} currency={invoiceCurrency} />
                                                    </div>
                                                )}

                                                {(() => {
                                                    const invoicePayments = Math.max(0, Number(amountCollected) - carriedSoAdvance);
                                                    return isReadOnlyInvoice && invoicePayments > 0.004 ? (
                                                        <div className="flex justify-between text-xs text-blue-700 bg-blue-50 border border-blue-100 rounded px-2 py-1">
                                                            <span title="Partial payments recorded against this invoice">
                                                                Payments on Invoice
                                                            </span>
                                                            <CurrencyAmount value={invoicePayments} currency={invoiceCurrency} />
                                                        </div>
                                                    ) : null;
                                                })()}

                                                <div className="flex items-center gap-1 text-xs text-emerald-600 font-medium">
                                                    <span>- <CurrencySymbol currency={invoiceCurrency} /></span>
                                                    <input
                                                        type="number"
                                                        value={amountCollected}
                                                        disabled={isReadOnlyInvoice}
                                                        onChange={e => setAmountCollected(Number(e.target.value))}
                                                        className="w-20 text-right border-b border-slate-300 focus:border-emerald-500 outline-none text-emerald-600 bg-transparent disabled:text-slate-400 disabled:cursor-not-allowed"
                                                    />
                                                </div>

                                                {!isWalkInCustomer && (
                                                <div className="flex justify-between text-base font-bold text-red-600 border-t border-slate-200 pt-2 my-2">
                                                    <span>New Total Outstanding</span>
                                                    <CurrencyAmount value={newTotalOutstanding} currency={invoiceCurrency} />
                                                </div>
                                                )}
                                                {paymentMode && (
                                                <div>
                                                    <span className={`text-[10px] font-bold px-2 py-1 rounded text-white ${paymentMode === 'Cash' ? 'bg-emerald-500' : 'bg-blue-500'}`}>
                                                        {paymentMode} Invoice
                                                    </span>
                                                </div>
                                                )}
                                            </div>
                                        </div>
                                    </div>

                                    {/* SIDEBAR - INTELLIGENCE PANELS */}
                                    <div className="space-y-4">
                                        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
                                            <div className="flex items-center gap-2 mb-3 text-slate-700 font-bold text-[11px] uppercase tracking-wider">
                                                <Package size={14} className="text-[#F5C742]" /> Item Availability
                                                {isContextLoading && <div className="ml-auto animate-spin h-3 w-3 border-2 border-[#F5C742] border-t-transparent rounded-full" />}
                                            </div>
                                            <div className="space-y-2 overflow-y-auto max-h-[260px]">
                                                {items.some(i => i.code) ? items.filter(i => i.code).filter((item, idx, arr) => arr.findIndex(x => x.code === item.code) === idx).map(item => {
                                                    if ((item.productType || '').toUpperCase() === 'SERVICE') {
                                                        return (
                                                            <div key={item.id} className="border rounded p-2 border-blue-200 bg-blue-50">
                                                                <div className="font-semibold text-[10px] text-slate-800 truncate">{item.desc || item.productDesc || item.code}</div>
                                                                <div className="text-[9px] text-slate-500">{item.code}</div>
                                                                <div className="mt-1 text-[10px] font-bold text-blue-700">Service — no stock tracking</div>
                                                            </div>
                                                        );
                                                    }
                                                    const available = liveStockMap[item.code]?.available ?? (item.stock || item.currentStock || 0);
                                                    const reserved = liveStockMap[item.code]?.reserved ?? 0;
                                                    const requested = Number(item.qty) || 0;
                                                    const sufficient = available >= requested;
                                                    return (
                                                        <div key={item.id} className={`border rounded p-2 ${sufficient ? 'border-emerald-200 bg-emerald-50' : 'border-red-200 bg-red-50'}`}>
                                                            <div className="font-semibold text-[10px] text-slate-800 truncate">{item.desc || item.productDesc || item.code}</div>
                                                            <div className="text-[9px] text-slate-500 mb-1">{item.code}</div>
                                                            <div className="flex justify-between text-[10px] text-slate-600">
                                                                <span>Req: {requested}</span>
                                                                <span>Avail: <span className="font-bold">{available}</span></span>
                                                            </div>
                                                            {reserved > 0 && <div className="text-[9px] text-orange-500 mt-0.5">Reserved: {reserved}</div>}
                                                            <div className={`mt-1 text-[10px] font-bold ${sufficient ? 'text-emerald-600' : 'text-red-600'}`}>
                                                                {sufficient ? '✅ In Stock' : '❌ Insufficient'}
                                                            </div>
                                                        </div>
                                                    );
                                                }) : (
                                                    <div className="text-[10px] text-slate-400 text-center py-4 italic">Add items to check stock.</div>
                                                )}
                                            </div>
                                        </div>
                                        <PriceHistorySidebarPanel history={focusedItemPriceHistory} isLoading={isContextLoading} itemCode={focusedItemCode} />
                                    </div>
                                </div>
                            </div>

                            {/* Desktop bottom action bar (match Quotation editor pattern) */}
                            <div className="hidden md:flex fixed bottom-0 md:left-64 left-0 right-0 bg-white border-t border-slate-200 px-6 py-3 shadow-[0_-4px_10px_rgba(0,0,0,0.05)] justify-between items-center z-30">
                                <div className="flex items-center gap-3">
                                    <div className="px-2 py-1 bg-slate-100 border border-slate-200/50 rounded-md text-[11px] font-bold text-slate-600 shadow-sm flex items-center gap-2">
                                        Status: {renderListStatus(status)}
                                    </div>
                                    <span className="text-[11px] font-medium text-slate-500 hidden lg:inline">
                                        Invoice No: <span className="text-slate-700 font-bold">{invoiceNo || '-'}</span>
                                    </span>
                                    <span className="text-[11px] font-medium text-slate-500 hidden xl:inline">
                                        Net: <CurrencyAmount value={netTotal} currency={invoiceCurrency} className="text-slate-700 font-bold" />
                                    </span>
                                </div>

                                <div className="flex gap-2">
                                    {!isReadOnlyInvoice && (
                                        <button onClick={() => openPreview('Draft')} className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-300 text-slate-700 rounded text-xs font-bold hover:bg-slate-50 transition-colors shadow-sm">
                                            <Save size={14} /> Save Draft
                                        </button>
                                    )}
                                    {!isReadOnlyInvoice && (
                                        <button onClick={() => openPreview('Confirmed')} className="flex items-center gap-1.5 px-3 py-1.5 bg-[#F5C742] text-slate-900 rounded text-xs font-bold hover:bg-yellow-500 transition-colors shadow-sm">
                                            <CheckCircle2 size={14} /> Confirm
                                        </button>
                                    )}
                                    <div className="flex items-stretch">
                                        <button onClick={() => handlePrintClick()} disabled={isPrinting} className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-300 rounded-l text-xs font-bold hover:bg-slate-50 transition-colors shadow-sm disabled:opacity-50 text-slate-700">
                                            <Printer size={14} /> {isPrinting ? 'Printing...' : 'Print'}
                                        </button>
                                        {renderPrintCaret('editor-footer')}
                                    </div>
                                    <button
                                        onClick={() => {
                                            if (!invoiceId) { alert('Please save the Sales Invoice before sending an email.'); return; }
                                            setIsEmailModalOpen(true);
                                        }}
                                        className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-300 text-slate-700 rounded text-xs font-bold hover:bg-slate-50 transition-colors shadow-sm">
                                        <Mail size={14} /> Email
                                    </button>
                                </div>
                            </div>
                        </div>
                    )}
                </div>
            </main >

            {/* QA-038: RECEIPTS HISTORY MODAL */}
            {isReceiptsModalOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-[1px]">
                    <div className="bg-white w-[820px] max-w-[95vw] max-h-[90vh] rounded-lg shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200 flex flex-col">
                        <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-start">
                            <div>
                                <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2">
                                    <Receipt size={18} className="text-indigo-600" /> Receipts History
                                </h3>
                                <p className="text-xs text-slate-500 mt-1">
                                    All receipts recorded against invoice{' '}
                                    <span className="font-bold text-slate-700">{receiptsInvoiceContext?.invoiceNumber}</span>
                                    {receiptsInvoiceContext?.customerName ? ` — ${receiptsInvoiceContext.customerName}` : ''}
                                </p>
                            </div>
                            <button onClick={() => setIsReceiptsModalOpen(false)} className="text-slate-400 hover:text-slate-600">
                                <X size={20} />
                            </button>
                        </div>

                        <div className="px-6 py-3 grid grid-cols-3 gap-4 bg-slate-50 border-b border-slate-100">
                            <div className="text-xs">
                                <p className="text-[10px] font-bold uppercase text-slate-400">Invoice Total</p>
                                <p className="font-bold text-slate-700">
                                    <CurrencyAmount value={receiptsInvoiceContext?.invoiceTotal || 0} currency={invoiceCurrency} />
                                </p>
                            </div>
                            <div className="text-xs">
                                <p className="text-[10px] font-bold uppercase text-slate-400">Receipts Total</p>
                                <p className="font-bold text-emerald-600">
                                    <CurrencyAmount
                                        value={receiptsForInvoice.reduce((s, r) => s + Number(r.amount || 0), 0)}
                                        currency={invoiceCurrency}
                                    />
                                </p>
                            </div>
                            <div className="text-xs">
                                <p className="text-[10px] font-bold uppercase text-slate-400">Balance</p>
                                <p className="font-bold text-red-500">
                                    <CurrencyAmount
                                        value={Math.max(
                                            Number(receiptsInvoiceContext?.invoiceTotal || 0) -
                                                receiptsForInvoice.reduce((s, r) => s + Number(r.amount || 0), 0),
                                            0
                                        )}
                                        currency={invoiceCurrency}
                                    />
                                </p>
                            </div>
                        </div>

                        <div className="flex-1 overflow-y-auto">
                            <table className="bb-nowrap-table w-full text-left text-xs">
                                <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200 sticky top-0">
                                    <tr>
                                        <th className="px-4 py-3">Receipt No</th>
                                        <th className="px-4 py-3">Date</th>
                                        <th className="px-4 py-3">Source</th>
                                        <th className="px-4 py-3 text-right">Amount</th>
                                        <th className="px-4 py-3">Mode</th>
                                        <th className="px-4 py-3">Reference</th>
                                        <th className="px-4 py-3">Status</th>
                                        <th className="px-4 py-3 text-center">Actions</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                    {receiptsLoading ? (
                                        <tr>
                                            <td colSpan="8" className="px-4 py-10 text-center text-slate-400 italic">
                                                Loading receipts…
                                            </td>
                                        </tr>
                                    ) : receiptsForInvoice.length === 0 ? (
                                        <tr>
                                            <td colSpan="8" className="px-4 py-10 text-center text-slate-400 italic">
                                                No receipts recorded for this invoice yet.
                                            </td>
                                        </tr>
                                    ) : (
                                        receiptsForInvoice.map((r) => (
                                            <tr key={r.key} className="hover:bg-slate-50">
                                                <td className="px-4 py-3">
                                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-indigo-50 text-indigo-700 rounded border border-indigo-100 font-mono font-medium text-[10px]">
                                                        <FileText size={10} /> {r.receiptNumber}
                                                    </span>
                                                </td>
                                                <td className="px-4 py-3 text-slate-500">{r.date ? formatDisplayDate(r.date) : '—'}</td>
                                                <td className="px-4 py-3">
                                                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold border w-fit ${
                                                        r.source === 'SALES_PAYMENT'
                                                            ? 'bg-emerald-50 text-emerald-700 border-emerald-100'
                                                            : 'bg-indigo-50 text-indigo-700 border-indigo-100'
                                                    }`}>
                                                        {r.sourceLabel}
                                                    </span>
                                                </td>
                                                <td className="px-4 py-3 text-right font-bold text-emerald-600">
                                                    <CurrencyAmount value={r.amount} currency={invoiceCurrency} />
                                                </td>
                                                <td className="px-4 py-3 text-slate-600">{r.mode}</td>
                                                <td className="px-4 py-3 text-slate-500">{r.reference || '—'}</td>
                                                <td className="px-4 py-3">
                                                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold border bg-emerald-50 text-emerald-700 border-emerald-100">
                                                        {r.status}
                                                    </span>
                                                </td>
                                                <td className="px-4 py-3 text-center">
                                                    <div className="flex justify-center gap-1">
                                                        <button
                                                            onClick={() => handlePrintReceipt(r)}
                                                            className="p-1.5 border border-slate-200 rounded hover:bg-slate-100 text-slate-500"
                                                            title="Print Receipt Voucher"
                                                        >
                                                            <Printer size={14} />
                                                        </button>
                                                        <button
                                                            onClick={() => handlePrintReceipt(r)}
                                                            className="p-1.5 border border-slate-200 rounded hover:bg-slate-100 text-slate-500"
                                                            title="Download (Save as PDF)"
                                                        >
                                                            <Download size={14} />
                                                        </button>
                                                    </div>
                                                </td>
                                            </tr>
                                        ))
                                    )}
                                </tbody>
                            </table>
                        </div>

                        <div className="px-6 py-3 bg-slate-50 border-t border-slate-100 flex justify-end">
                            <button
                                onClick={() => setIsReceiptsModalOpen(false)}
                                className="px-4 py-2 bg-white border border-slate-200 rounded-md text-xs font-bold text-slate-600 hover:bg-slate-100"
                            >
                                Close
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* ✅ ADDED PAYMENT MODAL */}
            {
                isPaymentModalOpen && (
                    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-[1px]">
                        <div className="bg-white w-[500px] rounded-lg shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200">
                            {/* Modal Header */}
                            <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-start">
                                <div>
                                    <h3 className="text-lg font-bold text-slate-800">Receive Payment</h3>
                                    <p className="text-xs text-slate-500 mt-1">Record a payment received from the customer for this invoice</p>
                                </div>
                                <button onClick={() => setIsPaymentModalOpen(false)} className="text-slate-400 hover:text-slate-600">
                                    <X size={20} />
                                </button>
                            </div>

                            {/* Modal Body */}
                            <div className="p-6 space-y-4">

                                {/* Balance Display */}
                                <div className="flex justify-between items-center text-sm mb-2">
                                    <span className="text-slate-500 font-medium">Balance Due</span>
                                    <CurrencyAmount
                                        value={netTotal - amountCollected}
                                        currency={invoiceCurrency}
                                        className="text-red-600 font-bold text-lg"
                                    />
                                </div>

                                {/* Date */}
                                <div>
                                    <label className="block text-xs font-bold text-slate-700 mb-1">Payment Date</label>
                                    <input
                                        type="date"
                                        value={modalPaymentDate}
                                        onChange={(e) => setModalPaymentDate(e.target.value)}
                                        className="w-full text-sm p-2 border border-slate-300 rounded focus:border-[#F5C742] focus:ring-1 focus:ring-[#F5C742] outline-none"
                                    />
                                </div>

                                {/* Payment Mode */}
                                <div>
                                    <label className="block text-xs font-bold text-slate-700 mb-1">Payment Mode</label>
                                    <select
                                        value={modalPaymentMode}
                                        onChange={(e) => { setModalPaymentMode(e.target.value); setModalBankAccount(''); setModalChequeDate(new Date().toISOString().split('T')[0]); }}
                                        className="w-full text-sm p-2 border border-slate-300 rounded focus:border-[#F5C742] focus:ring-1 focus:ring-[#F5C742] outline-none bg-white"
                                    >
                                        <option>Cash</option>
                                        <option>Bank Transfer</option>
                                        <option>Cheque</option>
                                        <option>Credit Card</option>
                                    </select>
                                </div>

                                {/* Bank Account — shown for non-Cash modes */}
                                {modalPaymentMode !== 'Cash' && (
                                    <div>
                                        <label className="block text-xs font-bold text-slate-700 mb-1">Bank Account</label>
                                        <select
                                            value={modalBankAccount}
                                            onChange={(e) => setModalBankAccount(e.target.value)}
                                            className="w-full text-sm p-2 border border-slate-300 rounded focus:border-[#F5C742] focus:ring-1 focus:ring-[#F5C742] outline-none bg-white"
                                        >
                                            <option value="">Select bank account...</option>
                                            {bankAccountOptions.map(acc => (
                                                <option key={acc.id} value={acc.name}>{acc.code} — {acc.name}</option>
                                            ))}
                                        </select>
                                    </div>
                                )}

                                {/* Cheque Date — shown only when mode is Cheque */}
                                {modalPaymentMode === 'Cheque' && (
                                    <div>
                                        <label className="block text-xs font-bold text-slate-700 mb-1">Cheque Date</label>
                                        <input
                                            type="date"
                                            value={modalChequeDate}
                                            onChange={(e) => setModalChequeDate(e.target.value)}
                                            className="w-full text-sm p-2 border border-slate-300 rounded focus:border-[#F5C742] focus:ring-1 focus:ring-[#F5C742] outline-none"
                                        />
                                    </div>
                                )}

                                {/* Amount */}
                                <div>
                                    <label className="block text-xs font-bold text-slate-700 mb-1">Amount</label>
                                    <input
                                        type="number"
                                        value={modalPaymentAmount}
                                        onChange={(e) => setModalPaymentAmount(e.target.value)}
                                        className="w-full text-sm p-2 border border-slate-300 rounded focus:border-[#F5C742] focus:ring-1 focus:ring-[#F5C742] outline-none"
                                    />
                                </div>

                                {/* Reference */}
                                <div>
                                    <label className="block text-xs font-bold text-slate-700 mb-1">Reference / Instrument No</label>
                                    <input
                                        type="text"
                                        placeholder="Cheque no, Transaction ID, etc."
                                        value={modalPaymentRef}
                                        onChange={(e) => setModalPaymentRef(e.target.value)}
                                        className="w-full text-sm p-2 border border-slate-300 rounded focus:border-[#F5C742] focus:ring-1 focus:ring-[#F5C742] outline-none"
                                    />
                                </div>

                                {/* Notes */}
                                <div>
                                    <label className="block text-xs font-bold text-slate-700 mb-1">Notes</label>
                                    <textarea
                                        rows={2}
                                        placeholder="Additional notes..."
                                        value={modalNotes}
                                        onChange={(e) => setModalNotes(e.target.value)}
                                        className="w-full text-sm p-2 border border-slate-300 rounded focus:border-[#F5C742] focus:ring-1 focus:ring-[#F5C742] outline-none resize-none"
                                    ></textarea>
                                </div>
                            </div>

                            {/* Modal Footer */}
                            <div className="px-6 py-4 bg-slate-50 flex justify-end gap-3 border-t border-slate-100">
                                <button
                                    onClick={() => setIsPaymentModalOpen(false)}
                                    className="px-4 py-2 bg-white border border-slate-300 text-slate-700 text-xs font-bold rounded hover:bg-slate-50"
                                >
                                    Cancel
                                </button>
                                <button
                                    onClick={handleAddPaymentFromModal}
                                    className="px-6 py-2 bg-[#F5C742] text-slate-900 text-xs font-bold rounded hover:bg-yellow-500 shadow-sm flex items-center gap-2"
                                >
                                    <DollarSign size={14} /> Add Payment
                                </button>
                            </div>
                        </div>
                    </div>
                )
            }

            {/* QA-040: Send Sales Invoice Email */}
            <SendDocumentEmailModal
                isOpen={isEmailModalOpen}
                onClose={() => setIsEmailModalOpen(false)}
                category="Sales Invoice"
                docId={invoiceId}
                docNumber={invoiceNo}
                customerEmail={(customersList.find(c => c.code === selectedCustomer?.code)?.email) || selectedCustomer?.email || ''}
                docLabel="Sales Invoice"
                companyProfile={buildDocumentHeaderProfile({ company, branches: availableBranches || [], branchId: activeBranch?.id })}
                apiFn={sendSalesInvoiceEmail}
                buildPayload={buildCurrentInvoicePrintData}
                // The attachment is the Print document rendered with the template the
                // email preview shows — not the last template picked in the Print menu.
                buildPdfHtml={(template) => {
                    const source = buildCurrentFormPrintSource();
                    return buildInvoiceHtml(source, { chosenTemplate: template, rememberChoice: false, titleOverride: getInvoiceDocumentTitle(source), forPdf: false, storedValues: isReadOnlyInvoice });
                }}
            />

            {/* Review-before-commit preview (Save Draft / Confirm) */}
            {previewMode && (
                <InvoicePreviewModal
                    mode={previewMode}
                    invoiceNo={invoiceNo}
                    documentTitle={getInvoiceDocumentTitle(invoiceSummary)}
                    getHtml={getPreviewHtml}
                    payMode={paymentMode}
                    onPayModeChange={setPaymentMode}
                    hideCredit={isWalkInCustomer}
                    onClose={() => setPreviewMode(null)}
                    onConfirm={handlePreviewConfirm}
                    onPrint={() => handlePrintClick()}
                    onDownload={() => handlePrintClick()}
                    onEmail={() => {
                        if (!invoiceId) { alert('Please save the Sales Invoice before sending an email.'); return; }
                        setIsEmailModalOpen(true);
                    }}
                    onWhatsApp={() => handleWhatsAppClick()}
                />
            )}

            {/* Blocking progress while a confirm saves, before settlement opens */}
            {confirmProgress && !settlementInvoice && (
                <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 backdrop-blur-[1px] p-4" role="status" aria-live="polite">
                    <div className="bg-white w-[380px] max-w-[92vw] rounded-xl shadow-2xl px-6 py-6 flex flex-col items-center text-center animate-in zoom-in-95 duration-200">
                        <div className="relative w-14 h-14 mb-4">
                            <div className="absolute inset-0 rounded-full border-4 border-[#FDE6A9]" />
                            <div className="absolute inset-0 rounded-full border-4 border-transparent border-t-[#F5C742] animate-spin" />
                            <div className="absolute inset-0 flex items-center justify-center">
                                <Receipt size={20} className="text-slate-700" />
                            </div>
                        </div>
                        <p className="text-base font-bold text-slate-800">Confirming invoice</p>
                        <p className="mt-1 text-sm text-slate-500 flex items-center gap-1.5">
                            <Loader2 size={14} className="animate-spin" /> {confirmProgress}
                        </p>
                        <p className="mt-3 text-[11px] text-slate-400">Payment settlement opens as soon as this finishes.</p>
                    </div>
                </div>
            )}

            {/* Post-confirm AR Payment settlement */}
            {settlementInvoice && (
                <InvoiceSettlementModal
                    invoice={settlementInvoice}
                    customer={selectedCustomer || {}}
                    invoiceTotal={settlementInvoice.invoiceTotal != null ? settlementInvoice.invoiceTotal : netTotal}
                    netTotal={settlementInvoice.balance != null ? settlementInvoice.balance : netTotal}
                    currency={invoiceCurrency}
                    bankAccountOptions={bankAccountOptions}
                    isSaving={isSettlementSaving}
                    hideCredit={isWalkInCustomer}
                    initialPayMode={settlementInvoice.paymentMode || ''}
                    onSkip={handleSettlementSkip}
                    onConfirm={handleSettlementConfirm}
                    onDone={handleSettlementDone}
                    onPrintVoucher={handlePrintAllSettlementVouchers}
                    onDownloadVoucher={handlePrintAllSettlementVouchers}
                    onEmailVoucher={handleSettlementVoucherEmail}
                    onWhatsAppVoucher={handleSettlementVoucherWhatsApp}
                />
            )}

            {whatsAppElement}

        </div >
    );
};

export default SalesInvoice;
