import { printHtml } from '@billbull/shared/utils/printGenerator';
import { formatDisplayDate } from '@billbull/shared/utils/dateUtils';

// A4 Goods Return Voucher, built from the persisted GRV (never from unsaved screen state).
// Self-contained HTML so it prints the same from any page.

const esc = (v) => String(v ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const money = (v) => (Number(v) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qty = (v) => (Number(v) || 0).toLocaleString(undefined, { maximumFractionDigits: 3 });

export const settlementLabel = (mode) => (
  mode === 'DEBIT_NOTE' ? 'Debit Note (reduces vendor payable)'
    : mode === 'GRN_CLEARING' ? 'GRN Clearing (GRN not yet invoiced)'
      : '-'
);

export const buildGrvPrintHtml = (grv, profile = {}, currency = '') => {
  const companyName = profile.companyName || profile.name || '';
  const isDraft = grv.status === 'DRAFT';
  const rows = (grv.lines || []).map((l, i) => {
    const tracking = [
      ...((l.serialNumbers || []).length ? [`S/N: ${l.serialNumbers.join(', ')}`] : []),
      ...(l.allocations || []).filter((a) => a.batchNumber)
        .map((a) => `Batch ${a.batchNumber}${a.expiryDate ? ` (exp ${formatDisplayDate(a.expiryDate)})` : ''} × ${a.quantity}`),
    ].map(esc).join('<br/>');
    return `<tr>
      <td class="c">${i + 1}</td>
      <td><div class="b">${esc(l.itemName)}</div><div class="m">${esc(l.itemCode)}</div>
        ${tracking ? `<div class="m">${tracking}</div>` : ''}</td>
      <td>${esc(l.reasonLabel || '-')}</td>
      <td class="r">${qty(l.quantity)} ${esc(l.uom || '')}</td>
      <td class="r">${money(l.unitCost)}</td>
      <td class="r">${qty(l.taxRate)}%</td>
      <td class="r">${money(l.taxAmount)}</td>
      <td class="r b">${money((Number(l.lineTotal) || 0) + (Number(l.taxAmount) || 0))}</td>
    </tr>`;
  }).join('');

  return `<!doctype html><html><head><meta charset="utf-8"/><title>${esc(grv.grvNumber)}</title>
<style>
  @page { size: A4; margin: 14mm; }
  body { font-family: Inter, Arial, sans-serif; color: #0f172a; font-size: 11px; margin: 0; }
  .hdr { display: flex; justify-content: space-between; border-bottom: 3px solid #F5C742; padding-bottom: 10px; }
  .co { font-size: 16px; font-weight: 700; }
  .m { color: #64748b; font-size: 10px; }
  .b { font-weight: 700; }
  h1 { font-size: 18px; margin: 0; text-align: right; }
  .draft { color: #b45309; font-weight: 700; text-align: right; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin: 14px 0; }
  .box { border: 1px solid #e2e8f0; border-radius: 6px; padding: 8px 10px; }
  .box .k { color: #64748b; font-size: 9px; text-transform: uppercase; letter-spacing: .04em; }
  table { width: 100%; border-collapse: collapse; margin-top: 6px; }
  th { background: #FFF8E7; border-bottom: 1px solid #FDE6A9; text-align: left; padding: 6px; font-size: 10px; }
  td { border-bottom: 1px solid #f1f5f9; padding: 6px; vertical-align: top; }
  .r { text-align: right; } .c { text-align: center; }
  .tot { width: 45%; margin-left: auto; margin-top: 10px; }
  .tot td { border: none; padding: 3px 6px; }
  .grand td { border-top: 2px solid #0f172a; font-size: 13px; font-weight: 700; }
  .sig { display: grid; grid-template-columns: repeat(3, 1fr); gap: 24px; margin-top: 50px; }
  .sig div { border-top: 1px solid #94a3b8; padding-top: 4px; text-align: center; color: #475569; }
</style></head><body>
  <div class="hdr">
    <div>
      <div class="co">${esc(companyName)}</div>
      <div class="m">${esc(profile.address || '')}</div>
      <div class="m">${profile.phone ? `Tel: ${esc(profile.phone)}` : ''} ${profile.trn ? ` · TRN: ${esc(profile.trn)}` : ''}</div>
    </div>
    <div>
      <h1>GOODS RETURN VOUCHER</h1>
      <div class="r b" style="font-size:13px">${esc(grv.grvNumber)}</div>
      <div class="r m">Date: ${esc(formatDisplayDate(grv.returnDate))}</div>
      ${isDraft ? '<div class="draft">DRAFT — NOT POSTED</div>' : ''}
      ${grv.status === 'REVERSED' ? '<div class="draft">REVERSED</div>' : ''}
    </div>
  </div>
  <div class="grid">
    <div class="box"><div class="k">Return to vendor</div>
      <div class="b">${esc(grv.vendorName)}</div>
      <div class="m">${esc(grv.vendorCode || '')}</div>
      ${grv.vendorReference ? `<div class="m">Vendor RMA / Ref: ${esc(grv.vendorReference)}</div>` : ''}
    </div>
    <div class="box"><div class="k">Against</div>
      <div class="b">${esc(grv.sourceType === 'GRN' ? 'GRN' : 'Purchase Invoice')} ${esc(grv.sourceNumber)}</div>
      <div class="m">Received ${esc(formatDisplayDate(grv.sourceDate))} · ${esc(grv.warehouseName || '')}</div>
      ${grv.linkedInvoiceNumber && grv.linkedInvoiceNumber !== grv.sourceNumber ? `<div class="m">Invoice: ${esc(grv.linkedInvoiceNumber)}</div>` : ''}
      <div class="m">Settlement: ${esc(settlementLabel(grv.settlementMode))}</div>
    </div>
  </div>
  ${grv.reason || grv.reasonLabel ? `<div class="box" style="margin-bottom:10px"><div class="k">Reason</div>${esc(grv.reasonLabel || '')}${grv.reason ? ` — ${esc(grv.reason)}` : ''}</div>` : ''}
  <table>
    <thead><tr><th class="c">#</th><th>Item</th><th>Reason</th><th class="r">Qty</th><th class="r">Unit Price</th>
      <th class="r">VAT</th><th class="r">VAT Amt</th><th class="r">Total ${esc(currency)}</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <table class="tot">
    <tr><td>Subtotal</td><td class="r">${money(grv.subTotal)}</td></tr>
    <tr><td>VAT</td><td class="r">${money(grv.taxTotal)}</td></tr>
    <tr class="grand"><td>Total ${esc(currency)}</td><td class="r">${money(grv.grandTotal)}</td></tr>
  </table>
  ${grv.vehicleNo || grv.driverName ? `<div class="m" style="margin-top:10px">Dispatch: ${esc(grv.vehicleNo || '')} ${grv.driverName ? `· Driver ${esc(grv.driverName)}` : ''}</div>` : ''}
  ${grv.notes ? `<div class="m" style="margin-top:6px">Notes: ${esc(grv.notes)}</div>` : ''}
  <div class="sig"><div>Prepared by${grv.createdBy ? `<br/>${esc(grv.createdBy)}` : ''}</div><div>Store / Dispatched by</div><div>Received by (Vendor)</div></div>
</body></html>`;
};

export const printGrv = (grv, profile, currency) => printHtml(buildGrvPrintHtml(grv, profile, currency));
