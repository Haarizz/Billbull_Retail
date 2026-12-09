import React from 'react';
import {
    Route, Send, Wallet, CheckCircle2, Truck, PackageCheck, FileText, AlertTriangle,
    Ban, CalendarClock, DollarSign, Undo2, ShieldCheck, Gift,
} from 'lucide-react';
import { RailCard } from '../../Purchase/components/previewParts';
import { NextStepStrip, StepList, stamp } from '../../Purchase/components/approvalWorkflowParts';
import { formatDisplayDate } from '@billbull/shared/utils/dateUtils';

// Lifecycle ("what happened, what's next") for the sales Transaction Previews that have
// no approval step of their own: Sales Invoice, Sales Order, Proforma, Delivery Note.
// Same building blocks as the Quotation / purchase approval workflow — a NextStepStrip
// under the header and a stepper card on the right rail — derived only from data the
// record already carries (no extra calls, nothing invented).
//
// Each get*Lifecycle(doc, ctx) returns { next, rows }:
//   next — { tone, icon, label, detail, cta? } for NextStepStrip; cta names the
//          preview action the strip's button runs ('recordPayment' | 'edit' | ...).
//   rows — StepList rows.

const upper = (v) => String(v || '').toUpperCase().trim().replace(/\s+/g, '_');
const num = (v) => Number(v ?? 0);
const dateOnly = (v) => (v ? String(v).slice(0, 10) : '');
const todayIso = () => new Date().toISOString().slice(0, 10);

function daysBetween(fromIso, toIso) {
    const a = new Date(`${fromIso}T00:00:00`);
    const b = new Date(`${toIso}T00:00:00`);
    if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return null;
    return Math.round((b - a) / 86400000);
}

// ---------------------------------------------------------------- Sales Invoice

export function getInvoiceLifecycle(inv, { balanceDue = 0, createdBy } = {}) {
    if (!inv) return { next: null, rows: [] };
    const status = upper(inv.status);
    const delivery = upper(inv.deliveryStatus);
    const isDraft = status === 'DRAFT';
    const isCancelled = status === 'CANCELLED';
    const paid = status === 'PAID' || (!isDraft && !isCancelled && balanceDue <= 0);
    const partial = !paid && (status === 'PARTIALLY_PAID' || num(inv.amountPaid) > 0);
    const due = dateOnly(inv.dueDate);
    const overdueDays = !paid && !isDraft && !isCancelled && due ? daysBetween(due, todayIso()) : null;
    const overdue = status === 'OVERDUE' || (overdueDays != null && overdueDays > 0);
    const delivered = delivery === 'DELIVERED' || delivery === 'AUTO_DELIVERED';

    const rows = [
        {
            key: 'created',
            kind: isDraft ? 'DRAFT' : 'DONE',
            title: isDraft ? 'Invoice drafted' : 'Invoice created',
            subtitle: [createdBy && `by ${createdBy}`, formatDisplayDate(inv.invoiceDate)].filter(Boolean).join(' · '),
        },
    ];

    if (isCancelled) {
        // A confirmed-then-cancelled invoice keeps its posting stamp: that is what was reversed.
        if (inv.postedAt) rows.push({ key: 'confirm', kind: 'DONE', title: 'Confirmed & posted', subtitle: stamp(inv.postedBy, inv.postedAt) });
        rows.push({
            key: 'cancelled', kind: 'REJECTED', title: 'Cancelled',
            subtitle: stamp(inv.cancelledBy, inv.cancelledAt) || (inv.postedAt ? 'Ledger and delivery reversed' : 'No further action'),
            remarks: inv.cancellationReason, pill: 'Cancelled',
        });
    } else {
        rows.push(isDraft
            ? { key: 'confirm', kind: 'CURRENT', title: 'Confirm & post', subtitle: 'Posts the sale, stock and ledger', pill: 'Next' }
            : { key: 'confirm', kind: 'DONE', title: 'Confirmed & posted', subtitle: stamp(inv.postedBy, inv.postedAt) || 'Stock and ledger posted', pill: 'Posted' });

        if (isDraft) {
            rows.push({ key: 'pay', kind: 'QUEUED', title: 'Customer payment', subtitle: 'After confirming' });
        } else if (paid) {
            rows.push({ key: 'pay', kind: 'PAID', title: 'Customer payment', subtitle: 'Paid in full' });
        } else {
            rows.push({
                key: 'pay',
                kind: partial ? 'PARTIAL' : 'CURRENT',
                title: 'Customer payment',
                subtitle: [overdue ? `Overdue${overdueDays > 0 ? ` by ${overdueDays} day${overdueDays === 1 ? '' : 's'}` : ''}` : (due ? `Due ${formatDisplayDate(due)}` : ''), partial ? 'part paid' : 'unpaid'].filter(Boolean).join(' · '),
                pill: overdue ? 'Overdue' : partial ? 'Partial' : 'Unpaid',
            });
        }

        if (delivery === 'RETURNED') {
            rows.push({ key: 'deliver', kind: 'REVERSED', title: 'Delivery', subtitle: 'Goods returned', pill: 'Returned' });
        } else if (delivered) {
            rows.push({
                key: 'deliver', kind: 'DONE', title: 'Delivery',
                subtitle: delivery === 'AUTO_DELIVERED' ? 'Handed over at the sale' : (inv.linkedDeliveryNote ? `Delivery note ${inv.linkedDeliveryNote}` : 'Delivered'),
                pill: 'Delivered',
            });
        } else if (delivery === 'CANCELLED') {
            rows.push({ key: 'deliver', kind: 'SKIPPED', title: 'Delivery', subtitle: 'Not delivered' });
        } else {
            rows.push({
                key: 'deliver', kind: isDraft ? 'QUEUED' : 'CURRENT', title: 'Delivery',
                subtitle: inv.linkedDeliveryNote ? `Delivery note ${inv.linkedDeliveryNote}` : 'Awaiting delivery',
                pill: isDraft ? undefined : 'Pending',
            });
        }
    }

    let next = null;
    if (isDraft) {
        next = { tone: 'slate', icon: Send, label: 'Next: confirm the invoice', detail: 'The invoice is a draft. Review the lines and confirm it to post the sale.', cta: 'edit' };
    } else if (isCancelled) {
        next = {
            tone: 'red', icon: Ban, label: inv.postedAt ? 'Cancelled — ledger and delivery reversed' : 'Cancelled',
            detail: [inv.cancelledBy && `Cancelled by ${inv.cancelledBy}`, inv.cancellationReason && `Reason: ${inv.cancellationReason}`].filter(Boolean).join(' · ')
                || 'This invoice was cancelled. No further action is possible.',
        };
    } else if (!paid) {
        next = overdue
            ? { tone: 'red', icon: AlertTriangle, label: `Overdue${overdueDays > 0 ? ` by ${overdueDays} day${overdueDays === 1 ? '' : 's'}` : ''}`, detail: `Due ${formatDisplayDate(due)}. Follow up with the customer and record the payment when it arrives.`, cta: 'recordPayment' }
            : { tone: partial ? 'orange' : 'blue', icon: Wallet, label: partial ? 'Next: collect the balance' : 'Next: collect payment', detail: `${due ? `Due ${formatDisplayDate(due)}. ` : ''}Record a receipt against this invoice when the customer pays.`, cta: 'recordPayment' };
    } else if (!delivered && delivery !== 'RETURNED' && delivery !== 'CANCELLED') {
        next = { tone: 'blue', icon: Truck, label: 'Next: deliver the goods', detail: 'Paid in full. Create or complete a delivery note to hand over the goods.' };
    } else {
        next = { tone: 'emerald', icon: CheckCircle2, label: 'Completed', detail: 'Paid in full and delivered. No further action needed.' };
    }
    return { next, rows };
}

// ---------------------------------------------------------------- Sales Order

export function getSalesOrderLifecycle(order, { balanceDue = 0 } = {}) {
    if (!order) return { next: null, rows: [] };
    const status = upper(order.status);
    const isDraft = status === 'DRAFT';
    const isCancelled = status === 'CANCELLED';
    const advance = num(order.advanceAmount);
    const invoiced = status === 'INVOICED' || Boolean(order.linkedInvoice);
    const deliveredStates = { DELIVERED: 'Delivered', PARTIALLY_DELIVERED: 'Partial', DISPATCHED: 'Dispatched' };

    const rows = [
        { key: 'created', kind: isDraft ? 'DRAFT' : 'DONE', title: isDraft ? 'Order drafted' : 'Order placed', subtitle: formatDisplayDate(order.orderDate) },
    ];
    if (isCancelled) {
        if (order.confirmedAt) rows.push({ key: 'confirm', kind: 'DONE', title: 'Order confirmed', subtitle: stamp(order.confirmedBy, order.confirmedAt) });
        rows.push({ key: 'cancelled', kind: 'REJECTED', title: 'Cancelled', subtitle: stamp(order.cancelledBy, order.cancelledAt) || 'Stock reservation released', remarks: order.cancellationReason, pill: 'Cancelled' });
        return {
            rows,
            next: {
                tone: 'red', icon: Ban, label: 'Cancelled — no stock is held',
                detail: [order.cancelledBy && `Cancelled by ${order.cancelledBy}`, order.cancellationReason && `Reason: ${order.cancellationReason}`].filter(Boolean).join(' · ')
                    || 'This order was cancelled.',
            },
        };
    }
    rows.push(isDraft
        ? { key: 'confirm', kind: 'CURRENT', title: 'Confirm order', subtitle: 'Reserves the stock for this customer', pill: 'Next' }
        : {
            key: 'confirm', kind: 'DONE', title: 'Order confirmed',
            subtitle: [stamp(order.confirmedBy, order.confirmedAt), order.linkedQuotation && `From quotation ${order.linkedQuotation}`].filter(Boolean).join(' · '),
            pill: 'Confirmed',
        });

    rows.push(advance > 0
        ? { key: 'advance', kind: balanceDue <= 0 ? 'PAID' : 'PARTIAL', title: 'Advance', subtitle: balanceDue <= 0 ? 'Fully paid in advance' : 'Advance received', pill: balanceDue <= 0 ? 'Paid' : 'Received' }
        : { key: 'advance', kind: 'QUEUED', title: 'Advance', subtitle: isDraft ? 'Optional, after confirming' : 'None received (optional)', pill: 'Optional' });

    const deliveryPill = deliveredStates[status];
    if (status === 'DELIVERED') rows.push({ key: 'deliver', kind: 'DONE', title: 'Delivery', subtitle: order.linkedDeliveryNote ? `Delivery note ${order.linkedDeliveryNote}` : 'Delivered', pill: deliveryPill });
    else if (deliveryPill) rows.push({ key: 'deliver', kind: 'PARTIAL', title: 'Delivery', subtitle: order.linkedDeliveryNote ? `Delivery note ${order.linkedDeliveryNote}` : 'In progress', pill: deliveryPill });
    else if (order.linkedDeliveryNote) rows.push({ key: 'deliver', kind: 'DONE', title: 'Delivery', subtitle: `Delivery note ${order.linkedDeliveryNote}`, pill: 'Created' });
    else rows.push({ key: 'deliver', kind: isDraft ? 'QUEUED' : 'CURRENT', title: 'Delivery', subtitle: order.expectedDeliveryDate ? `Expected ${formatDisplayDate(order.expectedDeliveryDate)}` : 'Not yet delivered', pill: isDraft ? undefined : 'Pending' });

    rows.push(invoiced
        ? { key: 'invoice', kind: 'DONE', title: 'Invoice', subtitle: order.linkedInvoice ? `Invoice ${order.linkedInvoice}` : 'Invoiced', pill: 'Invoiced' }
        : { key: 'invoice', kind: 'QUEUED', title: 'Invoice', subtitle: 'Bill the order when it is ready' });

    let next;
    if (isDraft) next = { tone: 'slate', icon: Send, label: 'Next: confirm the order', detail: 'Confirming checks and reserves the stock, and lets you take an advance.', cta: 'confirm' };
    else if (invoiced && status === 'DELIVERED') next = { tone: 'emerald', icon: CheckCircle2, label: 'Completed', detail: 'Delivered and invoiced. No further action needed.' };
    else if (invoiced) next = { tone: 'blue', icon: Truck, label: 'Next: deliver the goods', detail: 'The order is invoiced. Complete the delivery to close it.' };
    else if (status === 'DELIVERED' || deliveryPill) next = { tone: 'blue', icon: FileText, label: 'Next: invoice the order', detail: 'Goods are on their way or delivered. Raise the sales invoice to bill the customer.' };
    else if (advance <= 0) next = { tone: 'blue', icon: DollarSign, label: 'Next: take an advance or deliver', detail: 'Record an advance if the customer pays upfront, then deliver and invoice the order.', cta: 'recordPayment' };
    else next = { tone: 'blue', icon: Truck, label: 'Next: deliver the goods', detail: `Advance received${balanceDue > 0 ? '' : ' in full'}. Dispatch the goods with a delivery note, then invoice.` };
    return { next, rows };
}

// ---------------------------------------------------------------- Proforma

export function getProformaLifecycle(pi, { advanceTotal = 0, balanceDue = 0 } = {}) {
    if (!pi) return { next: null, rows: [] };
    const status = upper(pi.status);
    const isDraft = status === 'DRAFT';
    const invoiced = status === 'INVOICED' || Boolean(pi.linkedSalesInvoiceNumber);
    const until = dateOnly(pi.validUntil);
    const left = until ? daysBetween(todayIso(), until) : null;
    const expired = status === 'EXPIRED' || (!invoiced && left != null && left < 0);

    // The server issues a proforma only once it is paid in full (0.01 of rounding allowed).
    const paidInFull = balanceDue <= 0.01;

    const rows = [
        { key: 'created', kind: isDraft ? 'DRAFT' : 'DONE', title: isDraft ? 'Proforma drafted' : 'Proforma prepared', subtitle: [formatDisplayDate(pi.piDate), pi.createdBy].filter(Boolean).join(' · ') },
    ];
    if (status === 'CANCELLED') {
        if (pi.issuedAt) rows.push({ key: 'issue', kind: 'DONE', title: 'Issued', subtitle: stamp(pi.issuedBy, pi.issuedAt) });
        rows.push({ key: 'cancelled', kind: 'REJECTED', title: 'Cancelled', subtitle: stamp(pi.cancelledBy, pi.cancelledAt) || (pi.issuedAt ? 'Stock reservation released' : 'No further action'), remarks: pi.cancellationReason, pill: 'Cancelled' });
        return {
            rows,
            next: {
                tone: 'red', icon: Ban, label: 'Cancelled — no stock is held',
                detail: [pi.cancelledBy && `Cancelled by ${pi.cancelledBy}`, pi.cancellationReason && `Reason: ${pi.cancellationReason}`].filter(Boolean).join(' · ')
                    || 'This proforma was cancelled.',
            },
        };
    }
    rows.push(advanceTotal > 0
        ? { key: 'advance', kind: paidInFull ? 'PAID' : 'PARTIAL', title: 'Payment', subtitle: paidInFull ? 'Paid in full' : 'Part paid — the balance is due before issue', pill: paidInFull ? 'Paid' : 'Part paid' }
        : isDraft && !paidInFull
            ? { key: 'advance', kind: 'CURRENT', title: 'Payment', subtitle: 'Full payment is needed before issuing', pill: 'Next' }
            : { key: 'advance', kind: 'DONE', title: 'Payment', subtitle: 'Nothing due' });
    rows.push(isDraft
        ? { key: 'issue', kind: paidInFull ? 'CURRENT' : 'QUEUED', title: 'Issue to customer', subtitle: 'Checks and reserves stock, then locks the proforma', pill: paidInFull ? 'Next' : undefined }
        : { key: 'issue', kind: 'DONE', title: 'Issued', subtitle: stamp(pi.issuedBy, pi.issuedAt) || 'Issued — stock reserved', pill: 'Issued' });
    if (invoiced) rows.push({ key: 'invoice', kind: 'DONE', title: 'Invoice', subtitle: pi.linkedSalesInvoiceNumber ? `Invoice ${pi.linkedSalesInvoiceNumber}` : 'Invoiced', pill: 'Invoiced' });
    else if (expired) rows.push({ key: 'invoice', kind: 'EXPIRED', title: 'Validity', subtitle: until ? `Ended ${formatDisplayDate(until)}` : 'Expired' });
    else rows.push({ key: 'invoice', kind: isDraft ? 'QUEUED' : 'CURRENT', title: 'Invoice', subtitle: until ? `Valid until ${formatDisplayDate(until)}` : 'Convert when the customer confirms', pill: isDraft ? undefined : 'Pending' });

    let next;
    if (invoiced) next = { tone: 'emerald', icon: CheckCircle2, label: 'Invoiced', detail: 'This proforma has been converted to a sales invoice.' };
    else if (expired) next = { tone: 'orange', icon: CalendarClock, label: 'Validity has ended', detail: `Valid until ${formatDisplayDate(until)}. Issue a revised proforma if the customer still wants to proceed.` };
    else if (isDraft && !paidInFull) next = { tone: 'amber', icon: Wallet, label: 'Next: take full payment', detail: 'A proforma is issued only once it is paid in full. Open it to record the payment.', cta: 'edit' };
    else if (isDraft) next = { tone: 'slate', icon: Send, label: 'Next: issue the proforma', detail: 'Paid in full. Issue it to reserve the stock, then send it to the customer.', cta: 'issue' };
    else next = { tone: left != null && left <= 2 ? 'orange' : 'blue', icon: FileText, label: 'Next: invoice when confirmed', detail: `${left != null ? `${left === 0 ? 'Valid until today' : `Valid for ${left} more day${left === 1 ? '' : 's'}`}. ` : ''}Convert it to a sales invoice once the customer confirms.`, cta: 'email' };
    return { next, rows };
}

// ---------------------------------------------------------------- Delivery Note

// Draft → pick & pack → dispatched (who, driver/vehicle) → delivered (who signed, who recorded it,
// POD note) → invoiced; or cancelled (who, why — and whether stock/revenue were reversed).
export function getDeliveryNoteLifecycle(dn) {
    if (!dn) return { next: null, rows: [] };
    const status = upper(dn.status);
    const isDraft = status === 'DRAFT';
    const dispatched = status === 'DISPATCHED' || status === 'DELIVERED';
    const delivered = status === 'DELIVERED';
    const logistics = [dn.driverName && `Driver ${dn.driverName}`, dn.vehicleNo].filter(Boolean).join(' · ');

    const rows = [
        { key: 'created', kind: isDraft ? 'DRAFT' : 'DONE', title: isDraft ? 'Delivery note drafted' : 'Delivery note created', subtitle: [formatDisplayDate(dn.dnDate || dn.date), dn.warehouse].filter(Boolean).join(' · ') },
    ];
    if (status === 'CANCELLED') {
        // Delivered-then-cancelled leaves its delivery stamps; that is when stock and revenue were reversed.
        const wasDelivered = Boolean(dn.deliveredAt || dn.receivedDate);
        if (dn.dispatchedAt) rows.push({ key: 'dispatch', kind: 'DONE', title: 'Dispatched', subtitle: stamp(dn.dispatchedBy, dn.dispatchedAt) });
        if (wasDelivered) rows.push({ key: 'pod', kind: 'DONE', title: 'Delivered', subtitle: dn.receivedBy ? `Received by ${dn.receivedBy}` : formatDisplayDate(dn.receivedDate) });
        rows.push({ key: 'cancelled', kind: 'REJECTED', title: 'Cancelled', subtitle: stamp(dn.cancelledBy, dn.cancelledAt) || (wasDelivered ? 'Stock and revenue reversed' : 'Stock was not issued'), remarks: dn.cancellationReason, pill: 'Cancelled' });
        return {
            rows,
            next: {
                tone: 'red', icon: Ban, label: 'Cancelled',
                detail: [dn.cancelledBy && `Cancelled by ${dn.cancelledBy}`, dn.cancellationReason && `Reason: ${dn.cancellationReason}`].filter(Boolean).join(' · ')
                    || 'This delivery note was cancelled.',
            },
        };
    }
    rows.push({ key: 'pick', kind: dispatched ? 'DONE' : (isDraft ? 'CURRENT' : 'QUEUED'), title: 'Pick & pack', subtitle: dispatched ? 'Picked' : 'Print the pick list for the warehouse', pill: dispatched ? 'Done' : 'Next' });
    rows.push(dispatched
        ? { key: 'dispatch', kind: 'DONE', title: 'Dispatched', subtitle: [stamp(dn.dispatchedBy, dn.dispatchedAt), logistics].filter(Boolean).join(' · ') || 'On the way', pill: 'Dispatched' }
        : { key: 'dispatch', kind: 'QUEUED', title: 'Dispatch', subtitle: logistics || 'Assign driver and vehicle' });
    rows.push(delivered
        ? {
            key: 'pod', kind: 'DONE', title: 'Delivered',
            subtitle: [dn.receivedBy && `Received by ${dn.receivedBy}`, dn.deliveredAt ? stamp(dn.deliveredBy, dn.deliveredAt) : (dn.receivedDate && formatDisplayDate(dn.receivedDate))].filter(Boolean).join(' · ') || 'Delivered',
            remarks: dn.deliveryRemarks, pill: 'Delivered',
        }
        : { key: 'pod', kind: dispatched ? 'CURRENT' : 'QUEUED', title: 'Proof of delivery', subtitle: 'Customer signature / received by', pill: dispatched ? 'Awaiting' : undefined });
    rows.push(dn.linkedSalesInvoiceNumber
        ? { key: 'invoice', kind: 'DONE', title: 'Invoiced', subtitle: `Invoice ${dn.linkedSalesInvoiceNumber}`, pill: 'Linked' }
        : { key: 'invoice', kind: 'QUEUED', title: 'Invoice', subtitle: 'Not invoiced yet' });

    let next;
    if (isDraft) {
        next = {
            tone: 'slate', icon: PackageCheck, label: 'Next: pick and dispatch',
            detail: logistics ? `Print the pick list, then dispatch with ${logistics}.` : 'Print the pick list, record the driver and vehicle, then dispatch.',
            cta: 'dispatch',
        };
    } else if (!delivered) {
        next = { tone: 'blue', icon: Truck, label: 'Next: confirm delivery', detail: `Record who received the goods${dn.dispatchedBy ? ` (dispatched by ${dn.dispatchedBy})` : ''} to close the delivery note.`, cta: 'deliver' };
    } else {
        next = { tone: 'emerald', icon: CheckCircle2, label: 'Delivered', detail: dn.linkedSalesInvoiceNumber ? 'Delivered and invoiced. No further action needed.' : 'Delivered. Invoice the customer if not done yet.' };
    }
    return { next, rows };
}

// ---------------------------------------------------------------- Sales Return

const REFUND_SETTLED = {
    CASH_REFUND: 'Cash paid out of the drawer',
    CARD_REFUND: 'Refunded to the card',
    BANK_TRANSFER: 'Refunded by bank transfer',
    CREDIT_VOUCHER: 'Credit voucher issued',
    CUSTOMER_CREDIT: "Credited to the customer's account",
};
const REFUND_LABEL = { CASH_REFUND: 'Cash refund', CARD_REFUND: 'Card refund', BANK_TRANSFER: 'Bank transfer', CREDIT_VOUCHER: 'Credit voucher', CUSTOMER_CREDIT: 'Customer credit' };
const AUTH_REASONS = {
    HIGH_VALUE_CASH_REFUND: 'cash refund above the approval threshold',
    RETURN_WINDOW_EXPIRED: 'the return window has expired',
};
export const describeAuthorizationReason = (code) => AUTH_REASONS[upper(code)] || (code ? String(code).replace(/_/g, ' ').toLowerCase() : 'policy');

// Draft → (supervisor sign-off) → approved & posted → refund settled → (reversed), or cancelled.
// ctx.voucher is the credit voucher a CREDIT_VOUCHER return issued, when loaded.
export function getSalesReturnLifecycle(ret, { voucher = null, formatMoney = (v) => num(v).toFixed(2) } = {}) {
    if (!ret) return { next: null, rows: [] };
    const status = upper(ret.status) || 'DRAFT';
    const isDraft = status === 'DRAFT';
    const posted = status === 'APPROVED' || status === 'REVERSED';
    const method = upper(ret.refundMethod);
    const authReason = ret.authorizationReason;

    const rows = [{
        key: 'created',
        kind: isDraft ? 'DRAFT' : 'DONE',
        title: isDraft ? 'Return drafted' : 'Return raised',
        subtitle: [formatDisplayDate(ret.returnDate), ret.linkedInvoice && `against ${ret.linkedInvoice}`].filter(Boolean).join(' · '),
    }];

    // A reopened draft keeps its cancellation, so the history shows it was once dropped.
    if (ret.cancelledAt && status !== 'CANCELLED') {
        rows.push({ key: 'cancelled-before', kind: 'SKIPPED', title: 'Cancelled, then reopened', subtitle: stamp(ret.cancelledBy, ret.cancelledAt), remarks: ret.cancellationReason, pill: 'Reopened' });
    }

    if (status === 'CANCELLED') {
        rows.push({ key: 'cancelled', kind: 'REJECTED', title: 'Cancelled', subtitle: stamp(ret.cancelledBy, ret.cancelledAt) || 'Nothing was posted', remarks: ret.cancellationReason, pill: 'Cancelled' });
        return {
            rows,
            next: {
                tone: 'red', icon: Ban, label: 'Cancelled — nothing was posted',
                detail: [ret.cancelledBy && `Cancelled by ${ret.cancelledBy}`, ret.cancellationReason && `Reason: ${ret.cancellationReason}`].filter(Boolean).join(' · ') || 'Reopen it to correct and approve it.',
                cta: 'reopen',
            },
        };
    }

    if (ret.authorizedByUsername) {
        rows.push({ key: 'auth', kind: 'DONE', title: 'Supervisor sign-off', subtitle: stamp(ret.authorizedByUsername, ret.authorizedAt), remarks: authReason ? `Required: ${describeAuthorizationReason(authReason)}` : null, pill: 'Signed off' });
    } else if (posted) {
        rows.push({ key: 'auth', kind: 'SKIPPED', title: 'Supervisor sign-off', subtitle: 'Not required by policy', pill: 'Not needed' });
    } else if (authReason) {
        rows.push({ key: 'auth', kind: 'QUEUED', title: 'Supervisor sign-off', subtitle: `Likely needed: ${describeAuthorizationReason(authReason)}`, pill: 'At approval' });
    }

    rows.push(posted
        ? { key: 'approve', kind: 'APPROVED', title: 'Approved & posted', subtitle: stamp(ret.approvedBy, ret.approvedAt) || 'Stock, ledger and refund posted', remarks: ret.approvalRemarks }
        : { key: 'approve', kind: 'CURRENT', title: 'Approve & post', subtitle: 'Restocks the items, posts the credit note and settles the refund', pill: 'Next' });

    const settledLabel = REFUND_SETTLED[method] || (ret.returnAction ? `${ret.returnAction} raised` : 'Refund settled');
    if (!posted) {
        rows.push({ key: 'settle', kind: 'QUEUED', title: 'Refund', subtitle: method ? `${REFUND_LABEL[method] || method} · settled on approval` : 'Settled on approval' });
    } else if (method === 'CREDIT_VOUCHER' && voucher) {
        const vs = upper(voucher.status);
        const spent = vs === 'FULLY_REDEEMED';
        rows.push({
            key: 'settle', kind: vs === 'CANCELLED' || vs === 'EXPIRED' ? 'SKIPPED' : 'DONE',
            title: `Voucher ${voucher.voucherNumber || ''}`.trim(),
            subtitle: spent ? 'Fully redeemed' : `${formatMoney(voucher.remainingAmount)} of ${formatMoney(voucher.originalAmount)} left${voucher.expiryDate ? ` · expires ${formatDisplayDate(voucher.expiryDate)}` : ''}`,
            pill: spent ? 'Redeemed' : (vs ? vs.charAt(0) + vs.slice(1).toLowerCase().replace(/_/g, ' ') : 'Issued'),
        });
    } else {
        rows.push({ key: 'settle', kind: status === 'REVERSED' ? 'SKIPPED' : 'DONE', title: 'Refund settled', subtitle: `${settledLabel} · ${formatMoney(ret.refundAmount ?? ret.totalAmount)}`, pill: status === 'REVERSED' ? 'Undone' : 'Settled' });
    }

    if (status === 'REVERSED') {
        rows.push({ key: 'reversed', kind: 'REVERSED', title: 'Reversed', subtitle: stamp(ret.reversedBy, ret.reversedAt), remarks: ret.reversalReason });
        return {
            rows,
            next: {
                tone: 'amber', icon: Undo2, label: 'Reversed — the return no longer counts',
                detail: [ret.reversedBy && `Reversed by ${ret.reversedBy}`, ret.reversalReason && `Reason: ${ret.reversalReason}`].filter(Boolean).join(' · ') || 'Stock, ledger and refund were unwound.',
            },
        };
    }

    let next;
    if (isDraft) {
        next = {
            tone: ret.cancelledAt ? 'orange' : 'slate', icon: ShieldCheck, label: 'Next: approve to post',
            detail: authReason
                ? `Supervisor sign-off will be asked for (${describeAuthorizationReason(authReason)}).`
                : 'Approving restocks the items, posts the credit note and settles the refund.',
            cta: 'approve',
        };
    } else if (method === 'CREDIT_VOUCHER' && voucher && ['ACTIVE', 'PARTIALLY_REDEEMED'].includes(upper(voucher.status))) {
        next = { tone: 'blue', icon: Gift, label: 'Voucher open', detail: `${formatMoney(voucher.remainingAmount)} left on ${voucher.voucherNumber}${voucher.expiryDate ? `, valid until ${formatDisplayDate(voucher.expiryDate)}` : ''}.`, cta: 'voucher' };
    } else {
        next = { tone: 'emerald', icon: CheckCircle2, label: 'Return complete', detail: `${settledLabel}. No further action needed.` };
    }
    return { next, rows };
}

// ---------------------------------------------------------------- UI

// ---------------------------------------------------------------- Credit Voucher

const money2 = (v) => num(v).toFixed(2);

// Issued (by whom, from which return) → redeemed at the till (partly / fully) → expiry; or
// cancelled from the register (who, why, how much was released). `history` is the voucher's
// transaction ledger (GET /api/sales/vouchers/{id}/history), the only record of who issued it.
export function getCreditVoucherLifecycle(v, history = []) {
    if (!v) return { next: null, rows: [] };
    const status = upper(v.status);
    const issued = (history || []).find((t) => upper(t.type) === 'ISSUED');
    const cancelTxn = (history || []).find((t) => upper(t.type) === 'CANCELLED');
    const redemptions = (history || []).filter((t) => upper(t.type) === 'REDEEMED');
    const used = num(v.usedAmount);
    const original = num(v.originalAmount);
    const remaining = num(v.remainingAmount);
    const until = dateOnly(v.expiryDate);
    const left = until ? daysBetween(todayIso(), until) : null;
    const cancelled = status === 'CANCELLED';
    const fully = status === 'FULLY_REDEEMED' || (!cancelled && original > 0 && remaining <= 0);
    const expired = !cancelled && !fully && (status === 'EXPIRED' || Boolean(v.expired));
    const uses = redemptions.length;

    const rows = [{
        key: 'issued', kind: 'DONE', title: 'Voucher issued',
        subtitle: [stamp(issued?.performedBy, issued?.createdAt) || formatDisplayDate(v.issueDate), v.sourceReturnNumber && `from return ${v.sourceReturnNumber}`].filter(Boolean).join(' · '),
        pill: money2(original),
    }];
    if (used > 0) {
        rows.push({
            key: 'redeem', kind: fully ? 'PAID' : 'PARTIAL', title: fully ? 'Fully redeemed' : 'Partly redeemed',
            subtitle: `${money2(used)} of ${money2(original)} spent${uses ? ` in ${uses} sale${uses === 1 ? '' : 's'}` : ''}`,
            pill: fully ? 'Redeemed' : 'Partial',
        });
    } else if (!cancelled) {
        rows.push({ key: 'redeem', kind: expired ? 'SKIPPED' : 'CURRENT', title: 'Redeem at the till', subtitle: expired ? 'Never used' : 'Scan or type the code at checkout', pill: expired ? undefined : 'Open' });
    }
    if (cancelled) {
        rows.push({
            key: 'cancelled', kind: 'REJECTED', title: 'Cancelled',
            subtitle: [stamp(v.cancelledBy, v.cancelledAt), cancelTxn && num(cancelTxn.amount) > 0 && `${money2(cancelTxn.amount)} released`].filter(Boolean).join(' · ') || 'Balance released',
            remarks: v.cancelledReason, pill: 'Cancelled',
        });
    } else if (!fully) {
        rows.push(expired
            ? { key: 'expiry', kind: 'EXPIRED', title: 'Expired', subtitle: `${until ? `On ${formatDisplayDate(until)} · ` : ''}${money2(remaining)} unredeemed`, pill: 'Expired' }
            : { key: 'expiry', kind: 'QUEUED', title: 'Validity', subtitle: until ? `Valid until ${formatDisplayDate(until)}` : 'Does not expire' });
    }

    let next;
    if (cancelled) {
        next = {
            tone: 'red', icon: Ban, label: 'Cancelled — no longer redeemable',
            detail: [v.cancelledBy && `Cancelled by ${v.cancelledBy}`, v.cancelledReason && `Reason: ${v.cancelledReason}`].filter(Boolean).join(' · ') || 'This voucher was withdrawn.',
        };
    } else if (fully) {
        next = { tone: 'emerald', icon: CheckCircle2, label: 'Fully redeemed', detail: `The customer has spent the full ${money2(original)}. Nothing is left to settle.` };
    } else if (expired) {
        next = { tone: 'orange', icon: CalendarClock, label: `Expired with ${money2(remaining)} unredeemed`, detail: 'It can no longer be spent. Its balance is still carried as a liability until the voucher is cancelled.', cta: 'cancel' };
    } else {
        next = {
            tone: left != null && left <= 7 ? 'orange' : 'blue', icon: Gift, label: `Redeemable — ${money2(remaining)} left`,
            detail: `${left != null ? (left === 0 ? 'Expires today. ' : `Valid for ${left} more day${left === 1 ? '' : 's'}. `) : ''}The customer spends it at the till by scanning the voucher.`,
            cta: 'print',
        };
    }
    return { next, rows };
}

export function SalesLifecycleCard({ rows, children }) {
    if (!rows || rows.length === 0) return null;
    return (
        <RailCard title="Document Workflow" icon={Route} collapsible defaultOpen>
            <StepList rows={rows} />
            {children}
        </RailCard>
    );
}

// The strip's call-to-action button, styled per action. actions: { [cta]: { label, onClick } }.
export function LifecycleStrip({ next, actions = {} }) {
    const a = next?.cta ? actions[next.cta] : null;
    const button = a?.onClick ? (
        <button type="button" onClick={a.onClick}
            className="shrink-0 h-7 px-3 rounded-md bg-white/80 hover:bg-white border border-black/10 text-xs font-bold flex items-center gap-1.5 self-start sm:self-center">
            {a.icon ? <a.icon size={12} /> : null} {a.label}
        </button>
    ) : null;
    return <NextStepStrip next={next} action={button} />;
}

