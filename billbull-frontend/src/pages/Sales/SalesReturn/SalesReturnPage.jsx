import React, { useState, useEffect } from 'react';
import { generatePrintHtmlAsync, generatePdfHtmlAsync, printHtml, downloadPdf, downloadPdfViaServer } from '@billbull/shared/utils/printGenerator';
import { computeLineTaxTotals } from '@billbull/shared/utils/vatMath';
import { buildDocumentHeaderProfile } from '../../../utils/branchPrintProfile';
import { getTemplatesByCategory } from '@billbull/shared/api/printTemplateApi';
import { buildSalesReturnThermalHtml } from '@billbull/shared/pages/Sales/POS/posPrintUtils';
import { useCompany } from '@billbull/shared/context/CompanyContext';
import { useBranch } from '@billbull/shared/context/BranchContext';
import billBullLogo from '@billbull/shared/assets/billBullLogo.png';
import {
   RotateCcw,
   Undo2,
   Search,
   Plus,
   ChevronDown,
   User,
   Calendar,
   Save,
   Printer,
   CheckCircle2,
   AlertCircle,
   FileText,
   CreditCard,
   TrendingUp,
   Clock,
   Filter,
   Eye,
   Edit,
   X,
   Building,
   Receipt,
   ArrowUpRight,
   ArrowDownRight,
   Trash2,
   Box,
   RefreshCw,
   Mail,
   Download,
   Gift,
   Loader2,
   ShieldCheck,
   Ban,
   Link2
} from 'lucide-react';
import { toast } from 'sonner';
import CreditVoucherModal from '@billbull/shared/pages/Sales/SalesReturn/components/CreditVoucherModal';
import { getCreditVoucherByReturn } from '@billbull/shared/api/creditVoucherApi';
import { getPosPrinters } from '@billbull/shared/api/posPrinterApi';
import { printCreditVoucher } from '@billbull/shared/utils/salesReturnPrint';
import ExportDropdown from '../../../components/common/ExportDropdown';
import PaginationFooter from '../../../components/common/PaginationFooter';
import DateFilter from '../../../components/common/DateFilter';
import ReversalModal from './components/ReversalModal';
import SalesReturnWorkflowDialog from './components/SalesReturnWorkflowDialog';
import { getSalesReturnLifecycle, SalesLifecycleCard, LifecycleStrip } from '../components/SalesDocumentLifecycle';
import { usePermissions } from '@billbull/shared/context/PermissionContext';
import { exportToExcel, exportToPDF } from '@billbull/shared/utils/exportUtils';
import { generateDocFilename } from '@billbull/shared/utils/filenameUtils';
import { usePrintDocument } from '../../../hooks/usePrintDocument';
import CurrencyAmount from '@billbull/shared/components/CurrencyAmount';
import { formatDisplayDate } from '@billbull/shared/utils/dateUtils';

// ✅ DYNAMIC UI COMPONENTS


// API Imports
import {
   getSalesReturnsPage,
   getSalesReturnById,
   saveSalesReturn,
   getNextSalesReturnNumber,
   getSalesReturnStats,
   deleteSalesReturn,
   updateSalesReturnStatus,
   reverseSalesReturn,
   cancelSalesReturn,
   reopenSalesReturn,
   getReturnableBatches
} from '@billbull/shared/api/salesReturnApi';
import { getAllSalesInvoices } from '@billbull/shared/api/salesInvoiceApi';
import { getSalesSettings } from '@billbull/shared/api/salesSettingsApi';
import { isAutoNumberingEnabled } from '../../../utils/salesNumbering';
import TableSkeleton from '../../../components/common/TableSkeleton';

// §24/§26 — the shared Sales Return workflow. This page hosts it for the
// Customer & Sales entry point; POS → Actions → Return renders the very same component.
import SalesReturnScreen from '@billbull/shared/pages/Sales/SalesReturn/SalesReturnScreen';
import { ENTRY_POINT, FALLBACK_CONDITIONS, FALLBACK_REASONS, FALLBACK_REFUND_METHODS } from '@billbull/shared/pages/Sales/SalesReturn/constants';

/** Enum code → display label, falling back to the raw value for codes that predate the vocabulary. */
const labelFor = (options, code) =>
   options.find(o => o.value === String(code || '').toUpperCase())?.label || code || '—';

const formatDateTime = (value) => {
   if (!value) return '—';
   const d = new Date(value);
   return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleString();
};

const VOUCHER_STATUS_STYLE = {
   ACTIVE: 'bg-emerald-50 text-emerald-700 border-emerald-200',
   PARTIALLY_REDEEMED: 'bg-amber-50 text-amber-700 border-amber-200',
   FULLY_REDEEMED:'bg-slate-100 text-slate-600 border-slate-200',
   EXPIRED: 'bg-red-50 text-red-700 border-red-200',
   CANCELLED: 'bg-red-50 text-red-700 border-red-200',
};

// ==========================================
// 1. CONFIGURATION
// ==========================================

const SALES_RETURN_COLUMNS = [
   { header: 'Return No', key: 'returnNumber', width: 15 },
   { header: 'Date', key: 'returnDate', width: 12 },
   { header: 'Customer', key: 'customerName', width: 25 },
   { header: 'Invoice Ref', key: 'linkedInvoice', width: 15 },
   { header: 'Reason', key: 'reason', width: 20 },
   { header: 'Credit Amount', key: 'totalAmount', width: 15 },
   { header: 'Status', key: 'status', width: 12 }
];

// ==========================================
// SALES RETURN MODULE COMPONENT
// ==========================================

const SalesReturn = () => {
   const { print } = usePrintDocument();
   const { company } = useCompany();
   const { branches: availableBranches, activeBranch } = useBranch();
   const [loadedReturnBranchId, setLoadedReturnBranchId] = useState(null);
   const currency = company?.currency || 'AED';
   const [activeTab, setActiveTab] = useState('list');
   const [isLoading, setIsLoading] = useState(false);

   // --- DATA LIST STATES ---
   const [returnsList, setReturnsList] = useState([]);
   const [invoicesList, setInvoicesList] = useState([]);
   const [searchQuery, setSearchQuery] = useState('');
   const [statusFilter, setStatusFilter] = useState('All Status');
   const [returnsPage, setReturnsPage] = useState(0);
   const _todayRet = new Date().toISOString().slice(0, 10);
   const [dateRange, setDateRange] = useState({ fromDate: _todayRet, toDate: _todayRet });
   const [returnsPageMeta, setReturnsPageMeta] = useState({ page: 0, size: 30, totalElements: 0, totalPages: 0 });
   const [salesSettings, setSalesSettings] = useState(null);
   const returnAutoNumbering = isAutoNumberingEnabled(salesSettings, 'SALES_RETURN');

   // --- FORM STATES ---
   const [returnId, setReturnId] = useState(null);
   const [returnNo, setReturnNo] = useState('');
   const [returnDate, setReturnDate] = useState(new Date().toISOString().split('T')[0]);
   const [returnStatus, setReturnStatus] = useState('DRAFT');

   // Linking & Customer
   const [linkedInvoice, setLinkedInvoice] = useState('');
   // VAT mode of the linked invoice — a return must match the original sale's
   // Inclusive/Exclusive treatment, not be chosen independently.
   const [linkedInvoiceVatMode, setLinkedInvoiceVatMode] = useState('EXCLUSIVE');
   const [customerCode, setCustomerCode] = useState('');
   const [customerName, setCustomerName] = useState('');
   const [isInvoiceOpen, setIsInvoiceOpen] = useState(false);

   // Details
   const [reason, setReason] = useState('Damaged Goods');
   const [returnAction, setReturnAction] = useState('Credit Note');
   const [internalNotes, setInternalNotes] = useState('');

   // Items
   const [items, setItems] = useState([]);

   // Returnable batches indexed by itemCode
   const [returnableByItem, setReturnableByItem] = useState({});
   const [batchModalIdx, setBatchModalIdx] = useState(null); // index into items
   const [batchModalDraft, setBatchModalDraft] = useState([]);

   // Drawer State
   const [isDrawerOpen, setIsDrawerOpen] = useState(false);
   const [selectedReturn, setSelectedReturn] = useState(null);

   // The voucher a CREDIT_VOUCHER return issued. Read back by return number — the return
   // record itself only embeds it on the approval response, never on later reads.
   const [drawerVoucher, setDrawerVoucher] = useState(null);
   const [drawerVoucherLoading, setDrawerVoucherLoading] = useState(false);
   const [drawerVoucherError, setDrawerVoucherError] = useState(null);
   const [isVoucherModalOpen, setIsVoucherModalOpen] = useState(false);
   const [voucherPrinting, setVoucherPrinting] = useState(false);

   // Reversal of an approved return. Held here rather than in the row so the dialog survives a
   // list refresh, and so the detail drawer and the row action drive the same one.
   const [reversalTarget, setReversalTarget] = useState(null);
   const [reversing, setReversing] = useState(false);
   const [reversalError, setReversalError] = useState('');

   // Approve / Cancel / Reopen from the details drawer (SalesReturnWorkflowDialog).
   const [workflowStep, setWorkflowStep] = useState(null);
   const [workflowBusy, setWorkflowBusy] = useState(false);
   const [workflowError, setWorkflowError] = useState('');
   const [workflowAuthNeeded, setWorkflowAuthNeeded] = useState(false);
   const { canEdit: canEditModule } = usePermissions();
   const canEditReturns = canEditModule('sales.return');

   // The unposted return currently open for editing, or null for a brand-new one.
   const [editingDraft, setEditingDraft] = useState(null);

   // Stats state
   const [stats, setStats] = useState({
      todayReturns: 0,
      thisMonthReturns: 0,
      totalApprovedReturns: 0,
      totalTransactions: 0
   });

   // ==========================================
   // LOAD DATA
   // ==========================================
   useEffect(() => {
      fetchReturns();
      fetchInvoices();
      fetchStats();
      getSalesSettings().then(setSalesSettings).catch(() => {});
   }, []);

   // Refetch when the global Branch Selector changes the active branch.
   useEffect(() => {
      const handler = () => {
         fetchStats();
         fetchReturns();
      };
      window.addEventListener('billbull:branch-changed', handler);
      return () => window.removeEventListener('billbull:branch-changed', handler);
      // eslint-disable-next-line react-hooks/exhaustive-deps
   }, []);

   useEffect(() => {
      if (activeTab === 'list') {
         fetchReturns();
      }
   }, [activeTab, returnsPage, searchQuery, statusFilter, dateRange]);

   const fetchReturns = async () => {
      setIsLoading(true);
      try {
         const data = await getSalesReturnsPage({
            page: returnsPage,
            size: 30,
            search: searchQuery,
            status: statusFilter === 'All Status' ? '' : statusFilter.toUpperCase(),
            fromDate: dateRange?.fromDate,
            toDate: dateRange?.toDate,
         });
         setReturnsList(Array.isArray(data?.content) ? data.content : []);
         setReturnsPageMeta({
            page: data?.page ?? returnsPage,
            size: data?.size ?? 30,
            totalElements: data?.totalElements ?? 0,
            totalPages: data?.totalPages ?? 0
         });
      } catch (err) {
         console.error('Error fetching returns:', err);
      } finally {
         setIsLoading(false);
      }
   };

   const fetchInvoices = async () => {
      try {
         const data = await getAllSalesInvoices();
         setInvoicesList(data);
      } catch (err) {
         console.error('Error fetching invoices:', err);
      }
   };

   const fetchStats = async () => {
      try {
         const data = await getSalesReturnStats();
         setStats(data);
      } catch (err) {
         console.error('Error fetching stats:', err);
      }
   };

   // ==========================================
   // HANDLERS
   // ==========================================
   const handleCreateNew = async () => {
      setReturnId(null);
      setEditingDraft(null);
      if (returnAutoNumbering) {
         try {
            const nextNum = await getNextSalesReturnNumber();
            setReturnNo(nextNum);
         } catch (err) {
            setReturnNo('');
         }
      } else {
         setReturnNo('');
      }
      setReturnDate(new Date().toISOString().split('T')[0]);
      setReturnStatus('DRAFT');
      setLinkedInvoice('');
      setCustomerCode('');
      setCustomerName('');
      setReason('Damaged Goods');
      setReturnAction('Credit Note');
      setInternalNotes('');
      setItems([]);
      setReturnableByItem({});
      setActiveTab('create');
   };

   const handleSelectInvoice = async (inv) => {
      setLinkedInvoice(inv.invoiceNumber);
      setCustomerCode(inv.customerCode);
      setCustomerName(inv.customerName);
      setLinkedInvoiceVatMode(inv.taxInclusive ? 'INCLUSIVE' : 'EXCLUSIVE');
      setIsInvoiceOpen(false);

      // Auto-populate items with return qty 0
      if (inv.items) {
         const mapped = inv.items.map(i => ({
            id: null,
            itemCode: i.itemCode,
            itemName: i.itemName,
            unit: i.unit,
            soldQty: i.quantity,
            returnQty: 0,
            price: i.price,
            discountPercent: i.discount || 0,
            discountAmount: 0,
            taxRate: i.taxRate,
            taxAmount: 0,
            total: 0,
            itemStatus: 'Good',
            batches: []
         }));
         setItems(mapped);
      }

      try {
         const batches = await getReturnableBatches(inv.invoiceNumber);
         const pastReturnsPage = await getSalesReturnsPage({ search: inv.invoiceNumber, size: 100 });
         const pastReturns = pastReturnsPage?.content || [];
         
         const alreadyReturnedMap = {};
         pastReturns.forEach(ret => {
            if (ret.status === 'DRAFT' || ret.status === 'REJECTED') return;
            (ret.items || []).forEach(ri => {
               if (ri.itemCode) {
                  alreadyReturnedMap[ri.itemCode] = (alreadyReturnedMap[ri.itemCode] || 0) + (Number(ri.returnQty) || 0);
               }
            });
         });

         const grouped = (batches || []).reduce((acc, r) => {
            const code = r.itemCode || '';
            if (!acc[code]) acc[code] = [];
            acc[code].push(r);
            return acc;
         }, {});
         
         // Add non-batch items to grouped if they don't exist
         (inv.items || []).forEach(invItem => {
            if (!grouped[invItem.itemCode] && !invItem.voided) {
               grouped[invItem.itemCode] = [{
                  itemCode: invItem.itemCode,
                  itemName: invItem.itemName,
                  unit: invItem.unit || 'Each',
                  originalQty: parseFloat(invItem.quantity || 0)
               }];
            }
         });

         // Calculate returnable qty for each group
         Object.keys(grouped).forEach(code => {
            const totalSold = grouped[code].reduce((sum, b) => sum + (Number(b.originalQty) || 0), 0);
            const alreadyRet = alreadyReturnedMap[code] || 0;
            const returnable = Math.max(0, totalSold - alreadyRet);
            
            // Assign returnable to the first batch element for UI caps
            if (grouped[code].length > 0) {
               grouped[code][0].returnableQty = returnable;
            }
         });

         setReturnableByItem(grouped);
      } catch (err) {
         console.warn('Could not load returnable batches:', err);
         setReturnableByItem({});
      }
   };

   const handleItemChange = (index, field, value) => {
      const updatedItems = [...items];
      const item = { ...updatedItems[index], [field]: value };

      if (field === 'returnQty') {
         const batchesForCode = returnableByItem[item.itemCode] || [];
         const maxReturnable = batchesForCode.reduce((sum, b) => sum + (Number(b.returnableQty) || 0), 0);
         const requested = Number(value) || 0;
         if (requested > maxReturnable) {
            alert(`Cannot return more than available quantity (${maxReturnable})`);
            item.returnQty = maxReturnable;
         } else {
            item.returnQty = requested;
         }
      }

      // Calculations — must match the linked invoice's VAT mode, or a return
      // against a VAT-inclusive sale double-counts VAT on top of the
      // already-inclusive price.
      const qty = Number(item.returnQty) || 0;
      const price = Number(item.price) || 0;
      const taxR = Number(item.taxRate) || 0;
      const discP = Number(item.discountPercent) || 0;

      const gross = qty * price;
      const discA = gross * (discP / 100);
      const { taxableAmount, taxAmount: taxA, total } = computeLineTaxTotals({
         netAfterDiscount: gross - discA,
         taxPercent: taxR,
         vatMode: linkedInvoiceVatMode,
      });

      item.discountAmount = discA;
      item.taxableAmount = taxableAmount;
      item.total = total;
      item.taxAmount = taxA;

      updatedItems[index] = item;
      setItems(updatedItems);
   };

   const calculateTotals = () => {
      const sub = items.reduce((acc, i) => acc + (Number(i.taxableAmount) || 0), 0);
      const discount = items.reduce((acc, i) => acc + (Number(i.discountAmount) || 0), 0);
      const tax = items.reduce((acc, i) => acc + (Number(i.taxAmount) || 0), 0);
      // sub is already post-item-discount (taxableAmount), so total = sub + tax.
      return { sub, discount, tax, total: sub + tax };
   };

   const { sub: subTotal, tax: taxAmtTotal, total: grandTotal } = calculateTotals();

   const loadDrawerVoucher = async (ret) => {
      setDrawerVoucher(null);
      setDrawerVoucherError(null);
      if (!ret?.returnNumber || String(ret.refundMethod || '').toUpperCase() !== 'CREDIT_VOUCHER') return;
      setDrawerVoucherLoading(true);
      try {
         setDrawerVoucher(await getCreditVoucherByReturn(ret.returnNumber));
      } catch (err) {
         setDrawerVoucherError({
            returnNumber: ret.returnNumber,
            message: err?.response?.data?.message || err?.message || 'The voucher details could not be loaded.',
         });
      } finally {
         setDrawerVoucherLoading(false);
      }
   };

   const handleViewReturn = (ret) => {
      setSelectedReturn(ret);
      setIsDrawerOpen(true);
      loadDrawerVoucher(ret);
   };

   const handleCloseDrawer = () => {
      setIsDrawerOpen(false);
      setIsVoucherModalOpen(false);
      setWorkflowStep(null);
      setTimeout(() => {
         setSelectedReturn(null);
         setDrawerVoucher(null);
         setDrawerVoucherError(null);
      }, 300);
   };

   /**
    * Reprints the voucher from the register, on the return's branch receipt printer — the same
    * thermal path the POS uses, so the copy carries the scannable barcode.
    */
   const handlePrintVoucher = async (voucher, { reprint = false } = {}) => {
      if (!voucher) return;
      const branchId = selectedReturn?.branch?.id ?? voucher.branchId ?? activeBranch?.id;
      const label = `Voucher ${voucher.voucherNumber}`;
      setVoucherPrinting(true);
      try {
         const printers = await getPosPrinters({ branchId: branchId ?? undefined, deviceType: 'RECEIPT_PRINTER' });
         const result = await printCreditVoucher(voucher, {
            printers: printers || [],
            branchId: branchId ?? null,
            header: {
               companyName: company?.companyName || '',
               header: selectedReturn?.branch?.name || voucher.branchName || '',
               trn: company?.trn || '',
               showTrn: Boolean(company?.trn),
               outletAddress: company?.address || '',
               outletPhone: company?.phone || '',
               logoDataUrl: company?.logoUrl || null,
               showLogo: Boolean(company?.logoUrl),
            },
            isReprint: reprint,
         });
         toast.success(`${label} sent to ${result?.printer?.deviceName || 'printer'}.`);
         if (result?.fallbackUsed && result.barcodePrinted === false) {
            toast.warning(`${label} printed in text compatibility mode — the barcode is NOT on this copy.`);
         }
      } catch (err) {
         toast.error(`${label} could not be printed: ${err?.message || 'printer error'}.`);
      } finally {
         setVoucherPrinting(false);
      }
   };

   /**
    * Opens an existing return for editing in the shared workflow screen.
    *
    * <p>Approved returns are immutable — the backend rejects any modification of one
    * (SalesReturnService.saveReturn) — so they are turned away here with the reason rather
    * than opened into a screen whose Confirm can only fail.
    *
    * <p>The full record is re-fetched by id: the list page carries enough to render a row,
    * but editing needs the per-line conditions, reasons and batch selections.
    */
   const handleLoadReturn = async (ret) => {
      if (['APPROVED', 'REVERSED'].includes(String(ret.status || '').toUpperCase())) {
         alert(String(ret.status || '').toUpperCase() === 'REVERSED' ? 'This return has been reversed and cannot be modified. Create a new return instead.' : 'This return has already been approved and cannot be modified. Create a reversal instead.');
         return;
      }
      try {
         setIsLoading(true);
         const full = await getSalesReturnById(ret.id);
         setLoadedReturnBranchId(full?.branch?.id ?? ret.branch?.id ?? null);
         setEditingDraft(full || ret);
         setActiveTab('create');
      } catch (err) {
         console.error('Could not open return for editing', err);
         alert(err?.response?.data?.message || 'Could not open this return for editing.');
      } finally {
         setIsLoading(false);
      }
   };

   // ---------- BATCH MODAL ----------
   const openBatchModal = (idx) => {
      const item = items[idx];
      if (!item) return;
      const options = returnableByItem[item.itemCode] || [];
      // Pre-fill draft from current item.batches, ensuring all options appear
      const draft = options.map(opt => {
         const existing = (item.batches || []).find(b => b.originalAllocationId === opt.allocationId);
         return {
            ...opt,
            qtyToReturn: existing ? Number(existing.quantity) || 0 : 0
         };
      });
      setBatchModalDraft(draft);
      setBatchModalIdx(idx);
   };

   const closeBatchModal = () => {
      setBatchModalIdx(null);
      setBatchModalDraft([]);
   };

   const saveBatchModal = () => {
      if (batchModalIdx === null) return;
      const selected = batchModalDraft
         .filter(d => Number(d.qtyToReturn) > 0)
         .map(d => ({
            originalAllocationId: d.allocationId,
            batchMasterId: d.batchMasterId,
            batchNumber: d.batchNumber,
            binCode: d.binCode,
            expiryDate: d.expiryDate,
            quantity: Number(d.qtyToReturn)
         }));
      const totalSel = selected.reduce((s, b) => s + (b.quantity || 0), 0);
      const updated = [...items];
      updated[batchModalIdx] = {
         ...updated[batchModalIdx],
         batches: selected,
         returnQty: totalSel
      };
      // Recalculate totals for this line
      const it = updated[batchModalIdx];
      const price = Number(it.price) || 0;
      const taxR = Number(it.taxRate) || 0;
      const base = totalSel * price;
      const { taxableAmount, taxAmount: taxA, total } = computeLineTaxTotals({
         netAfterDiscount: base,
         taxPercent: taxR,
         vatMode: linkedInvoiceVatMode,
      });
      it.taxableAmount = taxableAmount;
      it.total = total;
      it.taxAmount = taxA;
      setItems(updated);
      closeBatchModal();
   };

   const handleBatchDraftChange = (allocId, value) => {
      // Hard caps:
      //  1) Per-row — can't return more from a lot than what's still returnable.
      //  2) Aggregate — if the line already has a Return Qty set, the sum
      //     across batches must not exceed it (backend rejects mismatches
      //     anyway at approve time; this prevents the bad state in the UI).
      const lineReturnQty = Number(items[batchModalIdx]?.returnQty) || 0;
      setBatchModalDraft(prev => {
         const target = prev.find(d => d.allocationId === allocId);
         if (!target) return prev;
         const sumOfOthers = prev.reduce(
            (s, d) => s + (d.allocationId === allocId ? 0 : (Number(d.qtyToReturn) || 0)),
            0
         );
         const perRowCap = Number(target.returnableQty) || 0;
         const aggCap = lineReturnQty > 0
            ? Math.max(0, lineReturnQty - sumOfOthers)
            : Infinity;
         const cap = Math.min(perRowCap, aggCap);
         const v = Math.max(0, Math.min(Number(value) || 0, cap));
         return prev.map(d => d.allocationId === allocId ? { ...d, qtyToReturn: v } : d);
      });
   };

   // Approved returns are immutable on the backend
   // (SalesReturnService.saveReturn — line 103). Locking the form here keeps
   // the UI in sync and avoids the generic "Please try again" toast when the
   // user clicks Save Draft on a record that can never be saved.
   const isLocked = String(returnStatus || '').toUpperCase() === 'APPROVED';

   const handleSave = async () => {
      if (isLocked) {
         alert('This return has already been approved and cannot be modified. Create a reversal instead.');
         return;
      }
      if (!returnAutoNumbering && !returnNo.trim()) {
         alert('Please enter a return number');
         return;
      }
      if (!linkedInvoice) {
         alert('Please select a source invoice');
         return;
      }
      if (items.filter(i => i.returnQty > 0).length === 0) {
         alert('Please specify return quantity for at least one item');
         return;
      }

      // Batch validation: any line that has returnable batch options must have batches selected
      // and sum(batches.quantity) must equal returnQty.
      for (const it of items) {
         const qty = Number(it.returnQty) || 0;
         if (qty <= 0) continue;
         const hasBatchOptions = (returnableByItem[it.itemCode] || []).length > 0;
         if (!hasBatchOptions) continue; // non-batch product
         const sel = it.batches || [];
         const selSum = sel.reduce((s, b) => s + (Number(b.quantity) || 0), 0);
         if (sel.length === 0) {
            alert(`Select returning batches for ${it.itemCode || it.itemName} (qty ${qty}).`);
            return;
         }
         if (selSum !== qty) {
            alert(`Batch quantities (${selSum}) must equal return quantity (${qty}) for ${it.itemCode || it.itemName}.`);
            return;
         }
      }

      const payload = {
         id: returnId,
         returnNumber: returnNo,
         // No returnDate and no status: the server stamps the branch's business day as the
         // return's accounting date, and refuses an APPROVED status on this endpoint. Approval
         // runs through updateSalesReturnStatus, which is the only path that moves stock, posts
         // to the ledger and settles the refund.
         customerCode,
         customerName,
         linkedInvoice,
         taxInclusive: linkedInvoiceVatMode === 'INCLUSIVE',
         subTotal,
         taxAmount: taxAmtTotal,
         totalAmount: grandTotal,
         reason,
         returnAction,
         internalNotes,
         items: items.filter(i => i.returnQty > 0)
      };

      try {
         setIsLoading(true);
         const savedReturn = await saveSalesReturn(payload);
         setReturnNo(savedReturn?.returnNumber || returnNo);
         alert('Sales Return saved successfully!');
         await fetchReturns();
         await fetchStats();
         setActiveTab('list');
      } catch (err) {
         console.error('Error saving return:', err);
         const serverMsg =
            err?.response?.data?.message ||
            (typeof err?.response?.data === 'string' ? err.response.data : null) ||
            err?.message;
         alert(serverMsg ? `Error saving return: ${serverMsg}` : 'Error saving return. Please try again.');
      } finally {
         setIsLoading(false);
      }
   };

   const DEFAULT_RETURN_TEMPLATE = {
      category: 'Sales Return',
      paperSize: 'A4',
      orientation: 'Portrait',
      headerContent: '',
      footerContent: '',
      termsContent: '',
      displayOptions: { showLogo: true, showCompanyDetails: true, showCustomerDetails: true, showTerms: false, showItemImage: false },
      columns: { qty: true, unitPrice: true, taxableAmount: true, tax: true, discount: true, total: true },
   };

   const buildReturnPrintData = (ret) => {
      const grossSubTotal = (ret.items || []).reduce((s, i) => s + Number(i.price) * Number(i.returnQty), 0);
      const itemDiscountAmount = (ret.items || []).reduce((s, i) => s + (Number(i.discountAmount) || 0), 0);
      const subTotal = Number(ret.subTotal) || grossSubTotal;
      const taxAmt = Number(ret.taxAmount) || (ret.items || []).reduce((s, i) => s + (Number(i.taxAmount) || 0), 0);
      const grandTotal = Number(ret.totalAmount) || (subTotal - itemDiscountAmount + taxAmt);

      const returnBranchId = loadedReturnBranchId ?? ret.branch?.id ?? activeBranch?.id;
      const printBranch = availableBranches?.find(b => b.id === returnBranchId) || ret.branch || activeBranch || {};

      return {
         title: 'CREDIT NOTE',
         docNo: ret.returnNumber,
         date: ret.returnDate,
         customer: {
            name: ret.customerName || '',
            address: '',
            shippingAddress: '',
            phone: '',
            email: '',
            trn: '',
         },
         items: (ret.items || []).map(item => {
            const qty = Number(item.returnQty);
            const price = Number(item.price);
            const discountAmount = Number(item.discountAmount) || 0;
            const taxAmt = Number(item.taxAmount) || 0;
            const total = Number(item.total);
            return {
               name: item.itemName || item.itemCode || '',
               description: { title: item.itemName || item.itemCode || '', details: item.itemCode ? [`Code: ${item.itemCode}`] : [] },
               code: item.itemCode || '',
               unit: item.unit || 'PCS',
               qty,
               price,
               discountPercent: Number(item.discountPercent) || 0,
               discountAmount,
               // total - tax is always the true ex-VAT base, regardless of the
               // original sale's VAT mode (see computeLineTaxTotals).
               taxableAmount: total - taxAmt,
               taxAmt,
               taxPercent: Number(item.taxRate) || 0,
               total,
            };
         }),
         totals: {
            subTotal,
            tax: taxAmt,
            grandTotal,
            currency: company?.currencySymbol || company?.currency || 'AED',
            billDiscount: 0,
            billDiscountAmount: 0,
            itemDiscountAmount,
            footerDiscountAmount: 0,
         },
         meta: {
            status: ret.status || '',
            paymentTerm: '',
            validTill: '',
            validTillLabel: 'Original Invoice',
            notes: `Original Invoice: ${ret.linkedInvoice || '-'}${ret.reason ? `\nReason: ${ret.reason}` : ''}`,
            location: printBranch.name || '',
            locationStore: printBranch.name || printBranch.code || '',
            warehouse: printBranch.defaultWarehouseName || '',
            deliveryTerms: '',
            salesPerson: '',
         },
      };
   };

   const isThermalPaperSize = (paperSize) => paperSize === '80mm' || paperSize === '58mm';

   const buildReturnThermalHtml = (ret, paperSize) => {
      const returnBranchId = loadedReturnBranchId ?? ret.branch?.id ?? activeBranch?.id;
      const headerProfile = buildDocumentHeaderProfile({
         company,
         branches: availableBranches || [],
         branchId: returnBranchId,
      });
      return buildSalesReturnThermalHtml(paperSize, ret, {
         companyName: headerProfile.companyName || headerProfile.name || '',
         trn: headerProfile.trn || '',
         outletAddress: headerProfile.address || '',
         outletPhone: headerProfile.phone || '',
         logoDataUrl: headerProfile.logoUrl || billBullLogo,
         stampDataUrl: headerProfile.stampUrl || null,
         currency: company?.currencySymbol || company?.currency || 'AED',
      });
   };

   const handlePrint = async (ret) => {
      if (!ret) return;
      try {
         const templates = await getTemplatesByCategory('Sales Return');
         const defaultTemplate = (templates && templates.find(t => t.isDefault)) || DEFAULT_RETURN_TEMPLATE;

         if (isThermalPaperSize(defaultTemplate.paperSize)) {
            printHtml(buildReturnThermalHtml(ret, defaultTemplate.paperSize));
            return;
         }

         const printData = buildReturnPrintData(ret);
         const html = await generatePrintHtmlAsync(defaultTemplate, printData, {
            companyProfile: buildDocumentHeaderProfile({
               company,
               branches: availableBranches || [],
               branchId: loadedReturnBranchId ?? selectedReturn?.branch?.id ?? activeBranch?.id,
            }),
            billBullLogo
         });
         printHtml(html);
      } catch (err) {
         console.error('Failed to print credit note', err);
      }
   };

   const handleDownload = async (ret) => {
      if (!ret) return;
      try {
         const templates = await getTemplatesByCategory('Sales Return');
         const defaultTemplate = (templates && templates.find(t => t.isDefault)) || DEFAULT_RETURN_TEMPLATE;

         if (isThermalPaperSize(defaultTemplate.paperSize)) {
            await downloadPdfViaServer(buildReturnThermalHtml(ret, defaultTemplate.paperSize), ret.returnNumber || 'Credit-Note');
            return;
         }

         const printData = buildReturnPrintData(ret);
         const html = await generatePrintHtmlAsync(defaultTemplate, printData, { companyProfile: buildDocumentHeaderProfile({ company, branches: availableBranches || [], branchId: loadedReturnBranchId ?? selectedReturn?.branch?.id ?? activeBranch?.id }), billBullLogo });
         await downloadPdfViaServer(html, ret.returnNumber || 'Credit-Note');
      } catch (err) { console.error('Download error', err); }
   };

   // ==========================================
   // REVERSAL
   // ==========================================
   /**
    * Unwinds an approved return. The backend does the work and enforces every rule — status,
    * mandatory reason, supervisor credentials, and the refusals for a batch-tracked return or a
    * voucher the customer has already spent. Its message is surfaced verbatim rather than
    * reworded here, because those refusals explain a business situation the operator has to act
    * on, not a validation slip.
    */
   const handleReverse = async ({ reason, supervisorUsername, supervisorPassword }) => {
      if (!reversalTarget?.id) return;
      setReversing(true);
      setReversalError('');
      try {
         const updated = await reverseSalesReturn(reversalTarget.id, {
            reason, supervisorUsername, supervisorPassword,
         });
         setReversalTarget(null);
         // The drawer may be showing the very return that was just reversed.
         setSelectedReturn((current) =>
            current && current.id === updated.id ? { ...current, ...updated } : current);
         await fetchReturns();
      } catch (err) {
         setReversalError(
            err?.response?.data?.message
            || err?.response?.data?.error
            || err?.message
            || 'Could not reverse this return.');
      } finally {
         setReversing(false);
      }
   };

   // ==========================================
   // WORKFLOW (drawer): approve / cancel / reopen
   // ==========================================
   const openWorkflowStep = (step) => {
      setWorkflowError('');
      // Ask for supervisor credentials up front only when the return already carries a policy
      // hint; otherwise the server says so (403) and the same dialog grows the fields.
      setWorkflowAuthNeeded(step === 'approve' && Boolean(selectedReturn?.authorizationReason));
      setWorkflowStep(step);
   };

   const closeWorkflowStep = () => {
      if (workflowBusy) return;
      setWorkflowStep(null);
      setWorkflowError('');
   };

   /** Re-reads the return the drawer shows (full graph) and refreshes the list behind it. */
   const refreshSelectedReturn = async (id, fallback) => {
      let fresh = fallback;
      try { fresh = await getSalesReturnById(id); } catch { /* keep the step's response */ }
      if (fresh) {
         setSelectedReturn((current) => (current && current.id === id ? { ...current, ...fresh } : current));
         loadDrawerVoucher(fresh);
      }
      fetchReturns();
      fetchStats();
      return fresh;
   };

   const runWorkflowStep = async ({ remarks, supervisorUsername, supervisorPassword }) => {
      const target = selectedReturn;
      if (!target?.id || !workflowStep) return;
      setWorkflowBusy(true);
      setWorkflowError('');
      try {
         let result;
         if (workflowStep === 'approve') {
            result = await updateSalesReturnStatus(target.id, 'APPROVED', {
               supervisorUsername, supervisorPassword, remarks: remarks || null,
            });
         } else if (workflowStep === 'cancel') {
            result = await cancelSalesReturn(target.id, remarks);
         } else {
            result = await reopenSalesReturn(target.id);
         }
         const fresh = await refreshSelectedReturn(target.id, result);
         setWorkflowStep(null);
         const no = target.returnNumber;
         if (workflowStep === 'approve') {
            const voucherNo = result?.issuedVoucher?.voucherNumber;
            toast.success(voucherNo ? `Return ${no} posted · voucher ${voucherNo} issued.` : `Return ${no} approved and posted.`);
         } else if (workflowStep === 'cancel') {
            toast.success(`Return ${no} cancelled.`);
         } else {
            toast.success(`Return ${no} reopened as a draft.`);
         }
         return fresh;
      } catch (err) {
         const status = err?.response?.status;
         const msg = err?.response?.data?.message || err?.response?.data?.error || err?.message || 'The step could not be completed.';
         if (workflowStep === 'approve' && (status === 403 || status === 401)) {
            // 403 = sign-off required (or the account lacks supervisor rights); 401 = wrong
            // credentials. Either way the dialog stays open with the fields to retry.
            setWorkflowAuthNeeded(true);
            setWorkflowError(supervisorUsername ? msg : '');
         } else if (status === 409) {
            // Someone else moved it first: show where it is now.
            setWorkflowStep(null);
            toast.error(msg);
            refreshSelectedReturn(target.id, null);
         } else {
            setWorkflowError(workflowStep === 'approve'
               ? `${msg} Nothing was posted — no stock or refund has moved.`
               : msg);
         }
      } finally {
         setWorkflowBusy(false);
      }
   };

   const drawerLifecycle = selectedReturn
      ? getSalesReturnLifecycle(selectedReturn, {
         voucher: drawerVoucher,
         formatMoney: (v) => `${currency || ''} ${Number(v ?? 0).toFixed(2)}`.trim(),
      })
      : { next: null, rows: [] };
   const drawerStatus = String(selectedReturn?.status || '').toUpperCase();
   const drawerActions = {
      approve: canEditReturns && drawerStatus === 'DRAFT' ? { label: 'Approve & post', icon: ShieldCheck, onClick: () => openWorkflowStep('approve') } : null,
      reopen: canEditReturns && drawerStatus === 'CANCELLED' ? { label: 'Reopen', icon: RotateCcw, onClick: () => openWorkflowStep('reopen') } : null,
      voucher: drawerVoucher ? { label: 'View voucher', icon: Gift, onClick: () => setIsVoucherModalOpen(true) } : null,
   };

   // ==========================================
   // RENDER HELPERS
   // ==========================================
   const renderStatusBadge = (status) => {
      const styles = {
         'APPROVED': 'bg-emerald-50 text-emerald-700 border-emerald-200',
         'DRAFT': 'bg-slate-50 text-slate-700 border-slate-200',
         'CANCELLED': 'bg-red-50 text-red-700 border-red-200',
         // Distinct from CANCELLED on purpose: that one never posted anything, this one posted
         // and was unwound. Amber rather than red so the two are not read as the same outcome.
         'REVERSED': 'bg-amber-50 text-amber-800 border-amber-200',
      };
      return (
         <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${styles[status] || styles['DRAFT']}`}>
            {status}
         </span>
      );
   };

   // ==========================================
   // FILTER LOGIC
   // ==========================================
   const filteredReturns = returnsList;

   // ==========================================
   // RENDER
   // ==========================================
   // The create tab hosts a full two-pane workflow screen that must fit the viewport exactly
   // — it manages its own internal scrolling, so the page around it must not add height of its
   // own. On the list tab the page scrolls normally.
   const isCreating = activeTab === 'create';

   return (
      <div
         className={`flex bg-[#F7F7FA] font-sans relative ${isCreating ? 'h-screen overflow-hidden' : 'min-h-screen'}`}
         onClick={() => setIsInvoiceOpen(false)}
      >

         <main className="flex-1 flex flex-col w-full min-h-0 print:hidden">

            <div className={`p-4 md:p-6 ${isCreating ? 'flex-1 min-h-0 flex flex-col gap-3' : 'space-y-6'}`}>

               {/* HEADER */}
               <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4 shrink-0">
                  <div>
                     <div className="text-xs text-slate-500 mb-1">Sales &gt; Sales Returns</div>
                     <h1 className={`font-bold text-slate-800 flex items-center gap-2 ${isCreating ? 'text-lg' : 'text-2xl'}`}>
                        <RotateCcw className="text-[#F5C742]" size={isCreating ? 20 : 28} />
                        Sales Returns
                     </h1>
                     {!isCreating && (
                        <p className="text-sm text-slate-500 mt-1">Manage customer returns and generate credit notes</p>
                     )}
                  </div>
               </div>

               {/* STATS CARDS — hidden while creating: the workflow screen needs the height. */}
               {!isCreating && (
               <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                  <div className="bg-white p-4 rounded-lg border border-slate-200 shadow-sm">
                     <div className="flex justify-between items-start">
                        <div>
                           <p className="text-xs text-slate-500 font-semibold">Today's Returns</p>
                           <CurrencyAmount value={stats.todayReturns} currency={currency} className="text-2xl font-bold text-slate-800 mt-1" />
                           <p className="text-[10px] text-slate-400 mt-1">Returned goods today</p>
                        </div>
                        <div className="p-2 bg-[#F5C742] rounded text-slate-900">
                           <RefreshCw size={20} />
                        </div>
                     </div>
                  </div>

                  <div className="bg-white p-4 rounded-lg border border-slate-200 shadow-sm">
                     <div className="flex justify-between items-start">
                        <div>
                           <p className="text-xs text-slate-500 font-semibold">This Month</p>
                           <CurrencyAmount value={stats.thisMonthReturns} currency={currency} className="text-2xl font-bold text-slate-800 mt-1" />
                           <p className="text-[10px] text-slate-400 mt-1">{new Date().toLocaleString('default', { month: 'long' })} {new Date().getFullYear()}</p>
                        </div>
                        <div className="p-2 bg-red-50 rounded text-red-600">
                           <TrendingUp size={20} />
                        </div>
                     </div>
                  </div>

                  <div className="bg-white p-4 rounded-lg border border-slate-200 shadow-sm">
                     <div className="flex justify-between items-start">
                        <div>
                           <p className="text-xs text-slate-500 font-semibold">Approved Refunds</p>
                           <CurrencyAmount value={stats.totalApprovedReturns} currency={currency} className="text-2xl font-bold text-slate-800 mt-1" />
                           <p className="text-[10px] text-slate-400 mt-1">Total credited amount</p>
                        </div>
                        <div className="p-2 bg-emerald-50 rounded text-emerald-600">
                           <CheckCircle2 size={20} />
                        </div>
                     </div>
                  </div>

                  <div className="bg-white p-4 rounded-lg border border-slate-200 shadow-sm">
                     <div className="flex justify-between items-start">
                        <div>
                           <p className="text-xs text-slate-500 font-semibold">Total Returns</p>
                           <h3 className="text-2xl font-bold text-slate-800 mt-1">{stats.totalTransactions}</h3>
                           <p className="text-[10px] text-slate-400 mt-1">All time records</p>
                        </div>
                        <div className="p-2 bg-indigo-50 rounded text-indigo-600">
                           <FileText size={20} />
                        </div>
                     </div>
                  </div>
               </div>
               )}

               {/* TABS */}
               <div className="bg-white border border-slate-200 rounded-lg p-1 inline-flex shadow-sm w-fit shrink-0">
                  {[
                     { id: 'list', label: 'Returns List' },
                     { id: 'create', label: 'New Sales Return' }
                  ].map(tab => (
                     <button
                        key={tab.id}
                        // Reaching for "New Sales Return" means a new one — never a silent
                        // continuation of the draft that happened to be open.
                        onClick={() => {
                           if (tab.id === 'create') setEditingDraft(null);
                           setActiveTab(tab.id);
                        }}
                        className={`px-4 py-2 rounded-md text-xs font-bold transition-all ${activeTab === tab.id ? 'bg-[#F5C742] text-slate-900 shadow-sm' : 'text-slate-500 hover:bg-slate-50'}`}
                     >
                        {tab.label}
                     </button>
                  ))}
               </div>

               {/* ================= TAB: LIST ================= */}
               {activeTab === 'list' && (
                  <div className="bg-white rounded-lg border border-slate-200 shadow-sm p-5">

                     {/* FILTERS */}
                     <div className="mb-6">
                        <h3 className="text-sm font-bold text-slate-700 mb-4 flex items-center gap-2"><Filter size={16} /> Filters</h3>
                        <div className="flex items-center gap-3 mb-3">
                           <DateFilter loading={isLoading} onChange={(range) => { setDateRange(range); setReturnsPage(0); }} />
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-6 gap-4 items-end">
                           <div className="md:col-span-2 relative">
                              <label className="block text-[10px] font-bold text-slate-500 mb-1">Search</label>
                              <Search className="absolute left-3 top-[26px] text-slate-400" size={14} />
                              <input 
                                 type="text" 
                                 placeholder="Search by return no or customer..." 
                                 className="w-full pl-9 pr-3 py-2 text-xs border border-slate-200 rounded-md focus:outline-none focus:border-[#F5C742]"
                                 value={searchQuery}
                                 onChange={(e) => { setSearchQuery(e.target.value); setReturnsPage(0); }}
                              />
                           </div>
                           <div>
                              <label className="block text-[10px] font-bold text-slate-500 mb-1">Status</label>
                              <select 
                                 className="w-full px-3 py-2 text-xs border border-slate-200 rounded-md bg-white text-slate-600 font-medium"
                                 value={statusFilter}
                                 onChange={(e) => { setStatusFilter(e.target.value); setReturnsPage(0); }}
                              >
                                 <option>All Status</option>
                                 <option>Draft</option>
                                 <option>Approved</option>
                                 <option>Cancelled</option>
                              </select>
                           </div>
                            <div className="md:col-span-2 flex gap-2">
                               <ExportDropdown
                                   onExportExcel={() => exportToExcel(filteredReturns, SALES_RETURN_COLUMNS, 'Sales_Returns', { companyProfile: company, branch: activeBranch?.name || '' })}
                                   onExportPdf={() => exportToPDF(filteredReturns, SALES_RETURN_COLUMNS, 'Sales Returns List', 'Sales_Returns', { companyProfile: company, branch: activeBranch?.name || '' })}
                               />
                               <button
                                  onClick={handleCreateNew}
                                  className="w-full flex items-center justify-center gap-2 px-4 py-2 bg-[#F5C742] rounded-md text-xs font-bold text-slate-900 hover:bg-yellow-400 shadow-sm transition-colors"
                               >
                                  <Plus size={14} /> New Sales Return
                               </button>
                            </div>
                        </div>
                     </div>

                     {/* TABLE */}
                     <div className="overflow-x-auto">
                        <table className="bb-nowrap-table w-full text-left text-xs">
                           <thead className="bg-[#F8FAFC] text-slate-600 font-semibold border-b border-slate-200">
                              <tr>
                                 <th className="px-4 py-3">Return No</th>
                                 <th className="px-4 py-3">Date</th>
                                 <th className="px-4 py-3">Customer</th>
                                 <th className="px-4 py-3">Branch</th>
                                 <th className="px-4 py-3">Invoice Ref</th>
                                 <th className="px-4 py-3">Reason</th>
                                 <th className="px-4 py-3 text-right">Credit Amount</th>
                                 <th className="px-4 py-3">Status</th>
                                 <th className="px-4 py-3 text-center">Actions</th>
                              </tr>
                           </thead>
                           <tbody className="divide-y divide-slate-100">
                              {isLoading && <TableSkeleton cols={9} rows={8} />}
                              {filteredReturns.map((ret) => (
                                 <tr key={ret.id} className="hover:bg-slate-50 cursor-pointer group" onClick={() => handleViewReturn(ret)}>
                                    <td className="px-4 py-3 font-bold text-slate-700">{ret.returnNumber}</td>
                                    <td className="px-4 py-3 text-slate-500">{formatDisplayDate(ret.returnDate)}</td>
                                    <td className="px-4 py-3">
                                       <div className="font-medium text-slate-700">{ret.customerName}</div>
                                       {ret.customerCode && <div className="text-[10px] text-slate-400">{ret.customerCode}</div>}
                                    </td>
                                    <td className="px-4 py-3 text-[11px] text-slate-600">
                                       {ret.branch?.code ? ret.branch.code : <span className="text-slate-300">—</span>}
                                    </td>
                                    <td className="px-4 py-3">
                                       <span className="px-2 py-0.5 bg-blue-50 text-blue-600 rounded-md font-medium border border-blue-100">
                                          {ret.linkedInvoice}
                                       </span>
                                    </td>
                                    <td className="px-4 py-3 text-slate-600 italic">"{ret.reason}"</td>
                                    <td className="px-4 py-3 text-right font-bold text-red-600"><CurrencyAmount value={ret.totalAmount} currency={currency} /></td>
                                    <td className="px-4 py-3">{renderStatusBadge(ret.status)}</td>
                                    <td className="px-4 py-3 text-center">
                                       <div className="flex justify-center gap-1" onClick={(e) => e.stopPropagation()}>
                                          <button onClick={() => handleViewReturn(ret)} className="p-1 hover:bg-slate-200 rounded text-slate-500"><Eye size={14} /></button>
                                          {/* Approved returns are immutable server-side, so the
                                              affordance is removed rather than left to fail. */}
                                          <button
                                             onClick={() => handleLoadReturn(ret)}
                                             disabled={['APPROVED', 'REVERSED'].includes(String(ret.status || '').toUpperCase())}
                                             title={['APPROVED', 'REVERSED'].includes(String(ret.status || '').toUpperCase())
                                                ? 'Approved or reversed returns cannot be edited'
                                                : 'Edit return'}
                                             className="p-1 hover:bg-slate-200 rounded text-slate-500 disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-transparent"
                                          >
                                             <Edit size={14} />
                                          </button>
                                          <button onClick={() => handlePrint(ret)} className="p-1 hover:bg-slate-200 rounded text-slate-500" title="Print"><Printer size={14} /></button>
                                          <button onClick={() => handleDownload(ret)} className="p-1 hover:bg-slate-200 rounded text-slate-500" title="Download PDF"><Download size={14} /></button>
                                          {/* Reversal is the only way to undo an approved
                                              return, so it is offered exactly where the edit
                                              affordance is refused. */}
                                          {String(ret.status || '').toUpperCase() === 'APPROVED' && (
                                             <button
                                                onClick={() => { setReversalError(''); setReversalTarget(ret); }}
                                                title="Reverse this return"
                                                className="p-1 hover:bg-amber-50 rounded text-slate-500 hover:text-amber-700"
                                             >
                                                <Undo2 size={14} />
                                             </button>
                                          )}
                                          <button onClick={() => { if (window.confirm('Delete this record?')) deleteSalesReturn(ret.id).then(fetchReturns); }} className="p-1 hover:bg-red-50 rounded text-slate-400 hover:text-red-500"><Trash2 size={14} /></button>
                                       </div>
                                    </td>
                                 </tr>
                              ))}
                              {filteredReturns.length === 0 && (
                                 <tr>
                                    <td colSpan="8" className="text-center py-20">
                                       <div className="flex flex-col items-center justify-center text-slate-400">
                                          <RotateCcw size={48} className="opacity-10 mb-2" />
                                          <p>No return records found</p>
                                       </div>
                                    </td>
                                 </tr>
                              )}
                           </tbody>
                            </table>
                        <PaginationFooter
                           page={returnsPageMeta.page}
                           size={returnsPageMeta.size}
                           totalElements={returnsPageMeta.totalElements}
                           totalPages={returnsPageMeta.totalPages}
                           loading={isLoading}
                           onPageChange={setReturnsPage}
                        />
                     </div>
                  </div>
               )}

               {/* ================= TAB: CREATE / EDIT ================= */}
               {/* ================= TAB: CREATE / EDIT =================
                   §24 — the legacy inline create form has been replaced by the shared
                   SalesReturnScreen, the same component POS → Actions → Return renders.
                   Both entry points now run one UI, one validation flow, and one API. */}
               {isCreating && (
                  <div className="rounded-lg border border-slate-200 shadow-sm overflow-hidden bg-white flex-1 min-h-0">
                     <SalesReturnScreen
                        // Remount when the draft changes: the workflow holds its own state, and
                        // switching records under it would leave the previous one's lines in place.
                        key={editingDraft?.id ?? 'new'}
                        entryPoint={ENTRY_POINT.SALES_RETURN}
                        embedded
                        draft={editingDraft}
                        onClose={() => { setActiveTab('list'); setReturnsPage(0); setEditingDraft(null); }}
                        onComplete={() => {
                           // Refresh the register in the background, but STAY on the screen.
                           // Switching tabs here would unmount SalesReturnScreen the instant a
                           // return posted, destroying the credit-voucher card and the receipt
                           // print buttons before the cashier could use them. The user leaves
                           // via Cancel/close, which is what routes back to the list.
                           setReturnsPage(0);
                           fetchReturns();
                        }}
                     />
                  </div>
               )}

            </div>
         </main>

         {/* ================= SLIDE-IN DRAWER ================= */}
         {isDrawerOpen && (
            <div
               className="fixed inset-0 z-50 bg-black/20 backdrop-blur-sm transition-opacity duration-300"
               onClick={handleCloseDrawer}
            ></div>
         )}

         <div className={`fixed inset-y-0 right-0 z-50 w-[550px] bg-white shadow-2xl transform transition-transform duration-300 ease-in-out ${isDrawerOpen ? 'translate-x-0' : 'translate-x-full'}`}>
            {selectedReturn && (
               <div className="h-full flex flex-col">
                  {/* Drawer Header */}
                  <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-center bg-white">
                     <div className="flex items-center gap-3">
                        <div className="p-2 bg-red-50 rounded text-red-600"><RotateCcw size={20} /></div>
                        <div className="flex flex-col">
                           <h3 className="text-lg font-bold text-slate-800 leading-tight">Sales Return Details</h3>
                           <p className="text-xs text-slate-500">{selectedReturn.returnNumber}</p>
                        </div>
                     </div>
                     <button onClick={handleCloseDrawer} className="text-slate-400 hover:text-slate-600 p-2 rounded-full hover:bg-slate-100 transition-colors">
                        <X size={20} />
                     </button>
                  </div>

                  {/* Drawer Body */}
                  <div className="p-6 overflow-y-auto flex-1 space-y-6">

                     {/* What happens next, with its one-click action */}
                     <div className="-mt-3">
                        <LifecycleStrip next={drawerLifecycle.next} actions={drawerActions} />
                        {(() => {
                           const chips = [
                              selectedReturn.linkedInvoice && { label: 'Invoice', ref: selectedReturn.linkedInvoice },
                              selectedReturn.linkedReceiptNumber && { label: 'Receipt', ref: selectedReturn.linkedReceiptNumber },
                              drawerVoucher?.voucherNumber && { label: 'Voucher', ref: drawerVoucher.voucherNumber, onClick: () => setIsVoucherModalOpen(true) },
                              selectedReturn.posSessionId && { label: 'POS session', ref: `#${selectedReturn.posSessionId}` },
                           ].filter(Boolean);
                           if (chips.length === 0) return null;
                           return (
                              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                                 <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1 mr-1"><Link2 size={11} /> Related</span>
                                 {chips.map((c) => {
                                    const body = <><span className="text-slate-400 font-semibold">{c.label}</span> <span className="font-bold text-slate-700">{c.ref}</span></>;
                                    return c.onClick ? (
                                       <button key={c.label} type="button" onClick={c.onClick}
                                          className="px-2 py-0.5 rounded-full border border-[#FDE6A9] bg-[#FFF8E7] text-[11px] hover:bg-[#FDE6A9]/60 transition-colors">{body}</button>
                                    ) : (
                                       <span key={c.label} className="px-2 py-0.5 rounded-full border border-slate-200 bg-slate-50 text-[11px]">{body}</span>
                                    );
                                 })}
                              </div>
                           );
                        })()}
                     </div>

                     {/* Summary Quick Stats */}
                     <div className="grid grid-cols-2 gap-4">
                        <div className="p-4 bg-slate-50 rounded-xl border border-slate-100">
                           <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1 text-center">Amount Credited</p>
                           <CurrencyAmount value={selectedReturn.totalAmount} currency={currency} className="text-2xl font-bold text-red-600 text-center" />
                        </div>
                        <div className="p-4 bg-slate-50 rounded-xl border border-slate-100 flex flex-col items-center justify-center">
                           <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">Status</p>
                           {renderStatusBadge(selectedReturn.status)}
                        </div>
                     </div>

                     {/* Draft → sign-off → approved & posted → refund → (reversed) */}
                     <SalesLifecycleCard rows={drawerLifecycle.rows} />

                     {/* Header Info */}
                     <div className="bg-white rounded-lg border border-slate-100 p-4 space-y-4">
                        <h4 className="text-xs font-bold text-slate-700 flex items-center gap-2 border-b border-slate-50 pb-2 mb-3 uppercase tracking-wider">
                           <FileText size={14} className="text-slate-400" /> General Information
                        </h4>
                        <div className="grid grid-cols-2 gap-y-4 text-xs">
                           <div>
                              <p className="text-slate-400 mb-0.5">Customer</p>
                              <p className="font-bold text-slate-800">{selectedReturn.customerName}</p>
                              <p className="text-slate-500 italic">{selectedReturn.customerCode}</p>
                           </div>
                           <div>
                              <p className="text-slate-400 mb-0.5">Return Date</p>
                              <p className="font-bold text-slate-800">{formatDisplayDate(selectedReturn.returnDate)}</p>
                           </div>
                           <div>
                              <p className="text-slate-400 mb-0.5">Source Invoice</p>
                              <p className="font-bold text-blue-600">{selectedReturn.linkedInvoice}</p>
                           </div>
                           <div>
                              <p className="text-slate-400 mb-0.5">Reason</p>
                              <p className="font-bold text-slate-800">{labelFor(FALLBACK_REASONS, selectedReturn.reason)}</p>
                           </div>
                           {selectedReturn.linkedReceiptNumber && (
                              <div>
                                 <p className="text-slate-400 mb-0.5">Source Receipt</p>
                                 <p className="font-bold text-slate-800">{selectedReturn.linkedReceiptNumber}</p>
                              </div>
                           )}
                           {selectedReturn.customerMobile && (
                              <div>
                                 <p className="text-slate-400 mb-0.5">Customer Mobile</p>
                                 <p className="font-bold text-slate-800">{selectedReturn.customerMobile}</p>
                              </div>
                           )}
                        </div>
                     </div>

                     {/* Refund & Settlement */}
                     <div className="bg-white rounded-lg border border-slate-100 p-4 space-y-4">
                        <h4 className="text-xs font-bold text-slate-700 flex items-center gap-2 border-b border-slate-50 pb-2 mb-3 uppercase tracking-wider">
                           <CreditCard size={14} className="text-slate-400" /> Refund &amp; Settlement
                        </h4>
                        <div className="grid grid-cols-2 gap-y-4 text-xs">
                           <div>
                              <p className="text-slate-400 mb-0.5">Refund Mode</p>
                              <p className="font-bold text-slate-800">
                                 {selectedReturn.refundMethod
                                    ? labelFor(FALLBACK_REFUND_METHODS, selectedReturn.refundMethod)
                                    : (selectedReturn.returnAction || '—')}
                              </p>
                           </div>
                           <div>
                              <p className="text-slate-400 mb-0.5">Refund Amount</p>
                              <CurrencyAmount value={selectedReturn.refundAmount ?? selectedReturn.totalAmount} currency={currency} className="font-bold text-slate-800" />
                           </div>
                           <div>
                              <p className="text-slate-400 mb-0.5">Entry Point</p>
                              <p className="font-bold text-slate-800">
                                 {String(selectedReturn.entryPoint || '').toUpperCase() === 'POS' ? 'POS' : 'Back Office'}
                              </p>
                           </div>
                           {selectedReturn.branch?.name && (
                              <div>
                                 <p className="text-slate-400 mb-0.5">Branch</p>
                                 <p className="font-bold text-slate-800">{selectedReturn.branch.name}</p>
                              </div>
                           )}
                           {(selectedReturn.posCounterName || selectedReturn.posSessionId) && (
                              <div>
                                 <p className="text-slate-400 mb-0.5">POS Counter / Session</p>
                                 <p className="font-bold text-slate-800">
                                    {[selectedReturn.posCounterName, selectedReturn.posSessionId && `Session ${selectedReturn.posSessionId}`].filter(Boolean).join(' · ')}
                                 </p>
                              </div>
                           )}
                           {selectedReturn.tradingDate && (
                              <div>
                                 <p className="text-slate-400 mb-0.5">Trading Date</p>
                                 <p className="font-bold text-slate-800">{formatDisplayDate(selectedReturn.tradingDate)}</p>
                              </div>
                           )}
                           {selectedReturn.authorizedByUsername && (
                              <div className="col-span-2">
                                 <p className="text-slate-400 mb-0.5">Authorized By</p>
                                 <p className="font-bold text-slate-800">
                                    {selectedReturn.authorizedByUsername}
                                    <span className="font-normal text-slate-500"> · {formatDateTime(selectedReturn.authorizedAt)}</span>
                                 </p>
                                 {selectedReturn.authorizationReason && (
                                    <p className="text-slate-500 italic">{selectedReturn.authorizationReason}</p>
                                 )}
                              </div>
                           )}
                           {selectedReturn.reversedAt && (
                              <div className="col-span-2">
                                 <p className="text-slate-400 mb-0.5">Reversed</p>
                                 <p className="font-bold text-red-700">
                                    {selectedReturn.reversedBy || '—'}
                                    <span className="font-normal text-slate-500"> · {formatDateTime(selectedReturn.reversedAt)}</span>
                                 </p>
                                 {selectedReturn.reversalReason && (
                                    <p className="text-slate-500 italic">{selectedReturn.reversalReason}</p>
                                 )}
                              </div>
                           )}
                        </div>
                     </div>

                     {/* Credit Voucher issued by this return */}
                     {String(selectedReturn.refundMethod || '').toUpperCase() === 'CREDIT_VOUCHER' && (
                        <div className="rounded-lg border border-[#FDE6A9] bg-[#FFF8E7] p-4 space-y-3">
                           <h4 className="text-xs font-bold text-slate-700 flex items-center gap-2 uppercase tracking-wider">
                              <Gift size={14} className="text-amber-600" /> Credit Voucher
                           </h4>
                           {drawerVoucherLoading && (
                              <p className="text-xs text-slate-500 flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> Loading voucher…</p>
                           )}
                           {drawerVoucherError && !drawerVoucherLoading && (
                              <div className="text-xs">
                                 <p className="text-red-600 font-semibold">{drawerVoucherError.message}</p>
                                 <button onClick={() => loadDrawerVoucher(selectedReturn)} className="mt-2 text-amber-700 font-bold hover:underline">Retry</button>
                              </div>
                           )}
                           {drawerVoucher && (
                              <>
                                 <div className="grid grid-cols-2 gap-y-3 text-xs">
                                    <div>
                                       <p className="text-slate-500 mb-0.5">Voucher No.</p>
                                       <p className="font-bold text-slate-800">{drawerVoucher.voucherNumber}</p>
                                    </div>
                                    <div>
                                       <p className="text-slate-500 mb-0.5">Code</p>
                                       <p className="font-bold font-mono tracking-wider text-slate-800">{drawerVoucher.voucherCode}</p>
                                    </div>
                                    <div>
                                       <p className="text-slate-500 mb-0.5">Status</p>
                                       <span className={`inline-block px-2 py-0.5 rounded border text-[10px] font-bold ${VOUCHER_STATUS_STYLE[drawerVoucher.status] || 'bg-slate-100 text-slate-600 border-slate-200'}`}>
                                          {String(drawerVoucher.status || '').replace(/_/g, ' ')}
                                       </span>
                                    </div>
                                    <div>
                                       <p className="text-slate-500 mb-0.5">Issue / Expiry</p>
                                       <p className="font-bold text-slate-800">
                                          {formatDisplayDate(drawerVoucher.issueDate)} → {drawerVoucher.expiryDate ? formatDisplayDate(drawerVoucher.expiryDate) : 'No expiry'}
                                       </p>
                                    </div>
                                    <div>
                                       <p className="text-slate-500 mb-0.5">Issued</p>
                                       <CurrencyAmount value={drawerVoucher.originalAmount} currency={currency} className="font-bold text-slate-800" />
                                    </div>
                                    <div>
                                       <p className="text-slate-500 mb-0.5">Used / Remaining</p>
                                       <p className="font-bold text-slate-800 flex items-center gap-1">
                                          <CurrencyAmount value={drawerVoucher.usedAmount} currency={currency} />
                                          <span className="text-slate-400">/</span>
                                          <CurrencyAmount value={drawerVoucher.remainingAmount} currency={currency} className="text-emerald-700" />
                                       </p>
                                    </div>
                                 </div>
                                 {drawerVoucher.notRedeemableReason && (
                                    <p className="text-[11px] text-red-600">{drawerVoucher.notRedeemableReason}</p>
                                 )}
                                 <button
                                    onClick={() => setIsVoucherModalOpen(true)}
                                    className="w-full px-4 py-2 bg-[#F5C742] rounded-md text-xs font-bold text-slate-900 hover:bg-yellow-400 shadow-sm flex items-center justify-center gap-2 transition-colors"
                                 >
                                    <Printer size={14} /> View / Reprint Voucher
                                 </button>
                              </>
                           )}
                        </div>
                     )}

                     {/* Item Table */}
                     <div className="bg-white rounded-lg border border-slate-100 overflow-hidden">
                        <h4 className="px-4 py-3 text-xs font-bold text-slate-700 bg-slate-50 border-b border-slate-100 uppercase tracking-wider">Returned Items</h4>
                        <table className="bb-nowrap-table w-full text-[11px] text-left">
                           <thead className="bg-[#fcfdfe] text-slate-500 font-semibold border-b border-slate-100">
                              <tr>
                                 <th className="px-4 py-2">Item</th>
                                 <th className="px-4 py-2 text-center">Qty</th>
                                 <th className="px-4 py-2 text-right">Credit</th>
                              </tr>
                           </thead>
                           <tbody className="divide-y divide-slate-50">
                              {selectedReturn.items.map((item, idx) => (
                                 <tr key={idx}>
                                    <td className="px-4 py-3">
                                       <div className="font-bold text-slate-700">{item.itemName}</div>
                                       <div className="text-[10px] text-slate-400 flex flex-wrap gap-x-2">
                                          {item.itemCode && <span>{item.itemCode}</span>}
                                          <span>
                                             Condition: <span className="font-semibold text-slate-600">
                                                {labelFor(FALLBACK_CONDITIONS, item.effectiveCondition || item.condition || item.itemStatus)}
                                             </span>
                                          </span>
                                          {item.returnReason && (
                                             <span>
                                                Reason: <span className="font-semibold text-slate-600">{labelFor(FALLBACK_REASONS, item.returnReason)}</span>
                                             </span>
                                          )}
                                       </div>
                                       {item.returnReasonNotes && (
                                          <div className="text-[10px] text-slate-500 italic">{item.returnReasonNotes}</div>
                                       )}
                                    </td>
                                    <td className="px-4 py-3 text-center">{item.returnQty}</td>
                                    <td className="px-4 py-3 text-right font-bold"><CurrencyAmount value={item.total} currency={currency} /></td>
                                 </tr>
                              ))}
                           </tbody>
                        </table>
                        <div className="p-4 bg-slate-50/50 flex justify-between items-center text-xs">
                           <span className="font-bold text-slate-500">Total Credits</span>
                           <CurrencyAmount value={selectedReturn.totalAmount} currency={currency} className="font-bold text-lg text-red-600" />
                        </div>
                     </div>

                     {/* Notes */}
                     {selectedReturn.internalNotes && (
                        <div className="bg-yellow-50/30 rounded-lg p-4 border border-yellow-100/50">
                           <h4 className="text-[10px] font-bold text-yellow-700 uppercase mb-2 flex items-center gap-1"><AlertCircle size={12} /> Internal Notes</h4>
                           <p className="text-xs text-slate-600 italic leading-relaxed">{selectedReturn.internalNotes}</p>
                        </div>
                     )}
                  </div>

                  {/* Drawer Footer — the primary button is the return's next step. */}
                  <div className="px-6 py-4 bg-slate-50 border-t border-slate-100 flex justify-between gap-2 sticky bottom-0">
                     {drawerStatus === 'DRAFT' && canEditReturns && (
                        <button
                           onClick={() => openWorkflowStep('approve')}
                           className="flex-1 px-4 py-2 bg-[#F5C742] rounded-md text-xs font-bold text-slate-900 hover:bg-yellow-400 shadow-sm flex items-center justify-center gap-2 transition-colors"
                        >
                           <ShieldCheck size={14} /> Approve &amp; Post
                        </button>
                     )}
                     {drawerStatus === 'DRAFT' && canEditReturns && (
                        <button
                           onClick={() => { handleCloseDrawer(); handleLoadReturn(selectedReturn); }}
                           className="px-3 py-2 bg-white border border-slate-200 rounded-md text-xs font-bold text-slate-600 hover:bg-slate-100 flex items-center gap-1.5 transition-colors"
                        >
                           <Edit size={14} /> Edit
                        </button>
                     )}
                     {drawerStatus === 'DRAFT' && canEditReturns && (
                        <button
                           onClick={() => openWorkflowStep('cancel')}
                           className="px-3 py-2 bg-white border border-red-200 rounded-md text-xs font-bold text-red-600 hover:bg-red-50 flex items-center gap-1.5 transition-colors"
                           title="Abandon this draft — nothing has been posted"
                        >
                           <Ban size={14} /> Cancel
                        </button>
                     )}
                     {drawerStatus === 'CANCELLED' && canEditReturns && (
                        <button
                           onClick={() => openWorkflowStep('reopen')}
                           className="flex-1 px-4 py-2 bg-[#F5C742] rounded-md text-xs font-bold text-slate-900 hover:bg-yellow-400 shadow-sm flex items-center justify-center gap-2 transition-colors"
                        >
                           <RotateCcw size={14} /> Reopen as Draft
                        </button>
                     )}
                     {(drawerStatus === 'APPROVED' || drawerStatus === 'REVERSED') && (
                        <button
                           onClick={() => handlePrint(selectedReturn)}
                           className="flex-1 px-4 py-2 bg-[#F5C742] rounded-md text-xs font-bold text-slate-900 hover:bg-yellow-400 shadow-sm flex items-center justify-center gap-2 transition-colors"
                        >
                           <Printer size={14} /> Print Credit Note
                        </button>
                     )}
                     {drawerStatus === 'APPROVED' && canEditReturns && (
                        <button
                           onClick={() => { setReversalError(''); setReversalTarget(selectedReturn); }}
                           className="px-4 py-2 bg-white border border-amber-200 rounded-md text-xs font-bold text-amber-700 hover:bg-amber-50 flex items-center gap-2 transition-colors"
                           title="Reverse this return"
                        >
                           <Undo2 size={14} /> Reverse
                        </button>
                     )}
                     {drawerStatus === 'DRAFT' && (
                        <button onClick={() => handlePrint(selectedReturn)} title="Print a draft copy"
                           className="px-3 py-2 bg-white border border-slate-200 rounded-md text-xs font-bold text-slate-600 hover:bg-slate-100 flex items-center gap-1.5 transition-colors">
                           <Printer size={14} /> Print
                        </button>
                     )}
                  </div>
               </div>
            )}
         </div>

         {isVoucherModalOpen && drawerVoucher && (
            <CreditVoucherModal
               voucher={drawerVoucher}
               branchName={selectedReturn?.branch?.name || drawerVoucher.branchName}
               companyName={company?.companyName}
               onClose={() => setIsVoucherModalOpen(false)}
               onPrint={handlePrintVoucher}
               printing={voucherPrinting}
            />
         )}

         {/* Rendered only while open, so closing unmounts it and the next reversal starts with
             empty credentials — see the note in ReversalModal. */}
         {/* Mounted per step so typed supervisor credentials never carry into the next one. */}
         {workflowStep && selectedReturn && (
            <SalesReturnWorkflowDialog
               key={workflowStep}
               kind={workflowStep}
               salesReturn={selectedReturn}
               busy={workflowBusy}
               authNeeded={workflowAuthNeeded}
               error={workflowError}
               onCancel={closeWorkflowStep}
               onConfirm={runWorkflowStep}
            />
         )}

         {reversalTarget && <ReversalModal
            salesReturn={reversalTarget}
            submitting={reversing}
            error={reversalError}
            onCancel={() => { if (!reversing) { setReversalTarget(null); setReversalError(''); } }}
            onReverse={handleReverse}
         />}

         {/* BATCH SELECTION MODAL */}
         {batchModalIdx !== null && (
            <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
               <div className="bg-white rounded-lg shadow-xl w-full max-w-3xl max-h-[85vh] flex flex-col">
                  <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between">
                     <div>
                        <h3 className="text-sm font-bold text-slate-800">Select Return Batches</h3>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                           {items[batchModalIdx]?.itemCode} — {items[batchModalIdx]?.itemName}
                        </p>
                     </div>
                     <button onClick={closeBatchModal} className="text-slate-400 hover:text-slate-700">
                        <X size={18} />
                     </button>
                  </div>
                  <div className="p-4 overflow-y-auto flex-1">
                     {batchModalDraft.length === 0 ? (
                        <div className="text-center py-8 text-slate-400 text-sm">
                           No returnable batches found for this item. All units may have been returned already.
                        </div>
                     ) : (
                        <table className="bb-nowrap-table w-full text-xs">
                           <thead className="bg-slate-50 text-slate-500">
                              <tr>
                                 <th className="p-2 text-left">Batch #</th>
                                 <th className="p-2 text-left">Location</th>
                                 <th className="p-2 text-center">Expiry</th>
                                 <th className="p-2 text-right">Original</th>
                                 <th className="p-2 text-right">Already Returned</th>
                                 <th className="p-2 text-right">Returnable</th>
                                 <th className="p-2 text-center">Qty to Return</th>
                              </tr>
                           </thead>
                           <tbody className="divide-y divide-slate-100">
                              {batchModalDraft.map((d) => (
                                 <tr key={d.allocationId} className="hover:bg-slate-50">
                                    <td className="p-2 font-medium text-slate-700">{d.batchNumber}</td>
                                    <td className="p-2 text-slate-600">{d.binCode || '-'}</td>
                                    <td className="p-2 text-center text-slate-500">{d.expiryDate || '-'}</td>
                                    <td className="p-2 text-right text-slate-500">{d.originalQty}</td>
                                    <td className="p-2 text-right text-slate-500">{d.alreadyReturnedQty}</td>
                                    <td className="p-2 text-right text-slate-700 font-semibold">{d.returnableQty}</td>
                                    <td className="p-2 text-center">
                                       {(() => {
                                          const lineReturnQty = Number(items[batchModalIdx]?.returnQty) || 0;
                                          const sumOfOthers = batchModalDraft.reduce(
                                             (s, x) => s + (x.allocationId === d.allocationId ? 0 : (Number(x.qtyToReturn) || 0)),
                                             0
                                          );
                                          const perRowCap = Number(d.returnableQty) || 0;
                                          const aggCap = lineReturnQty > 0
                                             ? Math.max(0, lineReturnQty - sumOfOthers)
                                             : perRowCap;
                                          const cap = Math.min(perRowCap, aggCap);
                                          return (
                                             <input
                                                type="number"
                                                min="0"
                                                max={cap}
                                                value={d.qtyToReturn}
                                                onChange={(e) => handleBatchDraftChange(d.allocationId, e.target.value)}
                                                className="w-20 text-center p-1 border border-slate-200 rounded focus:border-amber-400 outline-none"
                                             />
                                          );
                                       })()}
                                    </td>
                                 </tr>
                              ))}
                           </tbody>
                           <tfoot>
                              {(() => {
                                 const totalSelected = batchModalDraft.reduce((s, d) => s + (Number(d.qtyToReturn) || 0), 0);
                                 const lineReturnQty = Number(items[batchModalIdx]?.returnQty) || 0;
                                 const hasTarget = lineReturnQty > 0;
                                 const matches = !hasTarget || totalSelected === lineReturnQty;
                                 return (
                                    <tr className={`${matches ? 'bg-amber-50 border-t border-amber-200' : 'bg-red-50 border-t border-red-200'} font-bold`}>
                                       <td className="p-2" colSpan="6">
                                          Total selected
                                          {hasTarget && (
                                             <span className={`ml-2 font-medium ${matches ? 'text-slate-500' : 'text-red-600'}`}>
                                                (target {lineReturnQty})
                                             </span>
                                          )}
                                       </td>
                                       <td className={`p-2 text-center ${matches ? '' : 'text-red-600'}`}>
                                          {totalSelected}{hasTarget ? ` / ${lineReturnQty}` : ''}
                                       </td>
                                    </tr>
                                 );
                              })()}
                           </tfoot>
                        </table>
                     )}
                  </div>
                  <div className="px-5 py-3 border-t border-slate-200 flex items-center justify-between gap-2">
                     {(() => {
                        const totalSelected = batchModalDraft.reduce((s, d) => s + (Number(d.qtyToReturn) || 0), 0);
                        const lineReturnQty = Number(items[batchModalIdx]?.returnQty) || 0;
                        const mismatch = lineReturnQty > 0 && totalSelected !== lineReturnQty;
                        return (
                           <>
                              <div className="text-[11px] text-red-600 min-h-[1em]">
                                 {mismatch && `Batch quantities must sum to ${lineReturnQty} (currently ${totalSelected}).`}
                              </div>
                              <div className="flex gap-2">
                                 <button
                                    onClick={closeBatchModal}
                                    className="px-3 py-1.5 text-xs font-medium border border-slate-200 rounded hover:bg-slate-50"
                                 >
                                    Cancel
                                 </button>
                                 <button
                                    onClick={saveBatchModal}
                                    disabled={mismatch}
                                    className={`px-3 py-1.5 text-xs font-bold rounded ${mismatch ? 'bg-slate-200 text-slate-400 cursor-not-allowed' : 'bg-[#F5C742] text-slate-900 hover:bg-yellow-400'}`}
                                 >
                                    Save Batches
                                 </button>
                              </div>
                           </>
                        );
                     })()}
                  </div>
               </div>
            </div>
         )}

      </div>
   );
};

export default SalesReturn;
