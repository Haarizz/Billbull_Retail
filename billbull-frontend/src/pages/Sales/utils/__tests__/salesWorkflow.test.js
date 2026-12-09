import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { getAvailableQuotationActions } from '../quotationActionRules';
import { buildQuotationTimeline } from '../buildQuotationTimeline';
import { buildDeliveryNoteTimeline } from '../buildDeliveryNoteTimeline';
import { describeCancellation } from '../../components/DeliveryNoteWorkflowDialog';
import { cancelBlocker } from '../../components/SalesOrderWorkflowDialog';
import { buildSalesOrderTimeline } from '../buildSalesOrderTimeline';
import { issueBlocker, cancelBlocker as proformaCancelBlocker } from '../../components/ProformaWorkflowDialog';
import { buildProformaTimeline } from '../buildProformaTimeline';
import { invoiceCancelBlocker, describeInvoiceCancellation } from '../../components/SalesInvoiceWorkflowDialog';
import { buildInvoiceTimeline } from '../buildInvoiceTimeline';
import { voucherCancelBlocker, describeVoucherCancellation } from '../../components/CreditVoucherWorkflowDialog';
import { getQuotationNextStep, daysToExpiry } from '../../components/QuotationApprovalWorkflow';
import {
    getInvoiceLifecycle, getSalesOrderLifecycle, getProformaLifecycle, getDeliveryNoteLifecycle, getSalesReturnLifecycle,
    getCreditVoucherLifecycle,
} from '../../components/SalesDocumentLifecycle';

const byKey = (rows, key) => rows.find((r) => r.key === key);

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-08T10:00:00'));
});
afterEach(() => vi.useRealTimers());

describe('Quotation action rules — approval workflow', () => {
    it('DRAFT can be submitted, not approved', () => {
        expect(getAvailableQuotationActions('DRAFT')).toMatchObject({ submit: true, edit: true, approve: false, reject: false });
    });
    it('PENDING_APPROVAL can be approved or rejected', () => {
        expect(getAvailableQuotationActions('PENDING_APPROVAL')).toMatchObject({ approve: true, reject: true, submit: false });
    });
    it('list display strings map like the enum', () => {
        expect(getAvailableQuotationActions('Pending Approval')).toMatchObject({ approve: true });
    });
    it('APPROVED converts and is view-only', () => {
        expect(getAvailableQuotationActions('APPROVED')).toMatchObject({ convert: true, edit: false, approve: false });
    });
    it('REJECTED and EXPIRED reopen', () => {
        expect(getAvailableQuotationActions('REJECTED')).toMatchObject({ reopen: true, edit: false });
        expect(getAvailableQuotationActions('EXPIRED')).toMatchObject({ reopen: true });
    });
    it('INVOICED is terminal', () => {
        expect(getAvailableQuotationActions('INVOICED')).toMatchObject({ submit: false, approve: false, reopen: false, convert: false, edit: false });
    });
});

describe('Quotation next step', () => {
    it('pending names the submitter', () => {
        const n = getQuotationNextStep({ status: 'PENDING_APPROVAL', submittedBy: 'sales1' });
        expect(n.label).toBe('Awaiting approval');
        expect(n.detail).toContain('sales1');
    });
    it('a draft carrying a rejection shows the reason', () => {
        const n = getQuotationNextStep({ status: 'DRAFT', rejectedAt: '2026-12-07T09:00:00', rejectedBy: 'boss', rejectionReason: 'Too cheap' });
        expect(n.tone).toBe('red');
        expect(n.detail).toContain('Too cheap');
    });
    it('a draft past its validity asks to extend it', () => {
        const n = getQuotationNextStep({ status: 'DRAFT', validTill: '2026-12-01' });
        expect(n.label).toBe('Validity has ended');
    });
    it('days to expiry counts calendar days', () => {
        expect(daysToExpiry({ validTill: '2026-12-10' })).toBe(2);
        expect(daysToExpiry({ validTill: '2026-12-08' })).toBe(0);
        expect(daysToExpiry({})).toBeNull();
    });
});

describe('Quotation timeline', () => {
    it('uses workflow stamps instead of the bare status line', () => {
        const events = buildQuotationTimeline({
            date: '2026-12-01', status: 'REJECTED',
            submittedAt: '2026-12-02T10:00:00', submittedBy: 'sales1',
            rejectedAt: '2026-12-03T10:00:00', rejectedBy: 'boss', rejectionReason: 'Too cheap',
        });
        expect(events.map((e) => e.key)).toEqual(['created', 'submitted', 'rejected']);
        expect(events[2]).toMatchObject({ by: 'boss', remarks: 'Too cheap', tone: 'red' });
    });
    it('falls back to the status line for unstamped quotations', () => {
        const events = buildQuotationTimeline({ date: '2026-12-01', status: 'APPROVED' });
        expect(events.some((e) => e.key === 'status')).toBe(true);
    });
});

describe('Sales invoice lifecycle', () => {
    it('draft → confirm next', () => {
        const { next, rows } = getInvoiceLifecycle({ status: 'DRAFT', invoiceDate: '2026-12-08' }, { balanceDue: 100 });
        expect(next.cta).toBe('edit');
        expect(byKey(rows, 'confirm').kind).toBe('CURRENT');
    });
    it('confirmed and past due is overdue with a payment CTA', () => {
        const { next, rows } = getInvoiceLifecycle({ status: 'CONFIRMED', dueDate: '2026-12-01' }, { balanceDue: 50 });
        expect(next.tone).toBe('red');
        expect(next.label).toBe('Overdue by 7 days');
        expect(next.cta).toBe('recordPayment');
        expect(byKey(rows, 'pay').pill).toBe('Overdue');
    });
    it('paid but not delivered asks for delivery', () => {
        const { next } = getInvoiceLifecycle({ status: 'PAID', deliveryStatus: 'PENDING' }, { balanceDue: 0 });
        expect(next.label).toBe('Next: deliver the goods');
    });
    it('paid and handed over at the sale is complete', () => {
        const { next, rows } = getInvoiceLifecycle({ status: 'PAID', deliveryStatus: 'AUTO_DELIVERED' }, { balanceDue: 0 });
        expect(next.tone).toBe('emerald');
        expect(byKey(rows, 'deliver').subtitle).toBe('Handed over at the sale');
    });
});

describe('Sales order / proforma / delivery note lifecycles', () => {
    it('confirmed order without advance offers one', () => {
        const { next } = getSalesOrderLifecycle({ status: 'CONFIRMED', advanceAmount: 0 }, { balanceDue: 100 });
        expect(next.cta).toBe('recordPayment');
    });
    it('delivered and invoiced order is complete', () => {
        const { next } = getSalesOrderLifecycle({ status: 'DELIVERED', linkedInvoice: 'INV-1' }, { balanceDue: 0 });
        expect(next.tone).toBe('emerald');
    });
    it('issued proforma past validity has ended', () => {
        const { next, rows } = getProformaLifecycle({ status: 'ISSUED', validUntil: '2026-12-01' });
        expect(next.label).toBe('Validity has ended');
        expect(byKey(rows, 'invoice').kind).toBe('EXPIRED');
    });
    it('dispatched delivery note awaits proof of delivery', () => {
        const { next, rows } = getDeliveryNoteLifecycle({ status: 'DISPATCHED', driverName: 'Ali', vehicleNo: 'D 123' });
        expect(next.label).toBe('Next: confirm delivery');
        expect(byKey(rows, 'dispatch').subtitle).toBe('Driver Ali · D 123');
        expect(byKey(rows, 'pod').kind).toBe('CURRENT');
    });
    it('cancelled documents stop the lifecycle', () => {
        expect(getDeliveryNoteLifecycle({ status: 'CANCELLED' }).next.label).toBe('Cancelled');
        expect(getSalesOrderLifecycle({ status: 'CANCELLED' }).next.label).toBe('Cancelled — no stock is held');
    });
});

describe('Sales return lifecycle', () => {
    it('a draft asks for approval and mentions sign-off when policy hints it', () => {
        const { next, rows } = getSalesReturnLifecycle({ status: 'DRAFT', refundMethod: 'CASH_REFUND', authorizationReason: 'HIGH_VALUE_CASH_REFUND' });
        expect(next.cta).toBe('approve');
        expect(next.detail).toContain('approval threshold');
        expect(byKey(rows, 'auth').kind).toBe('QUEUED');
        expect(byKey(rows, 'approve').kind).toBe('CURRENT');
        expect(byKey(rows, 'settle').subtitle).toBe('Cash refund · settled on approval');
    });
    it('an approved return without sign-off shows it was not needed and names the approver', () => {
        const { next, rows } = getSalesReturnLifecycle({ status: 'APPROVED', refundMethod: 'CARD_REFUND', approvedBy: 'boss', approvedAt: '2026-12-08T09:00:00', approvalRemarks: 'Box sealed', refundAmount: 40 });
        expect(byKey(rows, 'auth').kind).toBe('SKIPPED');
        expect(byKey(rows, 'approve')).toMatchObject({ kind: 'APPROVED', remarks: 'Box sealed' });
        expect(byKey(rows, 'approve').subtitle).toContain('boss');
        expect(next.tone).toBe('emerald');
    });
    it('an open voucher is the next thing to look at', () => {
        const voucher = { voucherNumber: 'CV-1', status: 'PARTIALLY_REDEEMED', remainingAmount: 10, originalAmount: 50 };
        const { next, rows } = getSalesReturnLifecycle({ status: 'APPROVED', refundMethod: 'CREDIT_VOUCHER' }, { voucher });
        expect(next.cta).toBe('voucher');
        expect(byKey(rows, 'settle').subtitle).toContain('10.00 of 50.00 left');
    });
    it('cancelled offers reopen with the reason', () => {
        const { next } = getSalesReturnLifecycle({ status: 'CANCELLED', cancelledBy: 'clerk1', cancellationReason: 'Wrong invoice' });
        expect(next.cta).toBe('reopen');
        expect(next.detail).toContain('Wrong invoice');
    });
    it('a reopened draft keeps its cancellation in the history', () => {
        const { rows } = getSalesReturnLifecycle({ status: 'DRAFT', cancelledAt: '2026-12-07T10:00:00', cancellationReason: 'Wrong invoice' });
        expect(byKey(rows, 'cancelled-before').remarks).toBe('Wrong invoice');
    });
    it('reversed shows who and why, and the refund as undone', () => {
        const { next, rows } = getSalesReturnLifecycle({ status: 'REVERSED', refundMethod: 'CASH_REFUND', reversedBy: 'boss', reversalReason: 'Keyed twice' });
        expect(next.cta).toBeUndefined();
        expect(byKey(rows, 'reversed').remarks).toBe('Keyed twice');
        expect(byKey(rows, 'settle').pill).toBe('Undone');
    });
});

describe('Delivery note workflow', () => {
    it('a draft offers Dispatch and names the driver it will go with', () => {
        const { next } = getDeliveryNoteLifecycle({ status: 'DRAFT', driverName: 'Ali', vehicleNo: 'D 123' });
        expect(next.cta).toBe('dispatch');
        expect(next.detail).toContain('Driver Ali');
    });
    it('a dispatched note offers Confirm delivery and names the dispatcher', () => {
        const { next, rows } = getDeliveryNoteLifecycle({ status: 'DISPATCHED', dispatchedBy: 'store1', dispatchedAt: '2026-12-08T09:00:00' });
        expect(next.cta).toBe('deliver');
        expect(next.detail).toContain('store1');
        expect(byKey(rows, 'dispatch').subtitle).toContain('store1');
    });
    it('delivered shows who signed, who recorded it and the note', () => {
        const { rows } = getDeliveryNoteLifecycle({ status: 'DELIVERED', receivedBy: 'Ahmed', deliveredBy: 'store1', deliveredAt: '2026-12-08T11:00:00', deliveryRemarks: 'Left at gate', linkedSalesInvoiceNumber: 'INV-9' });
        expect(byKey(rows, 'pod').subtitle).toContain('Received by Ahmed');
        expect(byKey(rows, 'pod').subtitle).toContain('store1');
        expect(byKey(rows, 'pod').remarks).toBe('Left at gate');
        expect(byKey(rows, 'invoice').kind).toBe('DONE');
    });
    it('a cancelled delivered note keeps its delivery steps and the reason', () => {
        const { next, rows } = getDeliveryNoteLifecycle({ status: 'CANCELLED', deliveredAt: '2026-12-07T10:00:00', receivedBy: 'Ahmed', cancelledBy: 'boss', cancellationReason: 'Wrong customer' });
        expect(rows.map((r) => r.key)).toEqual(['created', 'pod', 'cancelled']);
        expect(byKey(rows, 'cancelled').remarks).toBe('Wrong customer');
        expect(next.detail).toContain('Wrong customer');
    });
    it('cancel explains what is unwound', () => {
        expect(describeCancellation({ status: 'DRAFT', salesOrderNo: 'SO-1' })).toEqual([
            'Reserved stock and batch picks are released.', 'Sales order SO-1 goes back to Confirmed.',
        ]);
        expect(describeCancellation({ status: 'DELIVERED', linkedSalesInvoiceNumber: 'INV-9' })[1]).toContain('INV-9');
    });
    it('timeline uses the stamps', () => {
        const ev = buildDeliveryNoteTimeline({ dnDate: '2026-12-01', status: 'CANCELLED', dispatchedAt: '2026-12-02T10:00:00', dispatchedBy: 'store1', cancelledAt: '2026-12-03T10:00:00', cancelledBy: 'boss', cancellationReason: 'Refused' });
        expect(ev.map((e) => e.key)).toEqual(['created', 'dispatched', 'cancelled']);
        expect(ev[2]).toMatchObject({ by: 'boss', label: 'Cancelled — Refused' });
    });
});

describe('Sales order workflow', () => {
    it('a draft offers Confirm', () => {
        expect(getSalesOrderLifecycle({ status: 'DRAFT' }).next.cta).toBe('confirm');
    });
    it('a confirmed order names who confirmed it', () => {
        const { rows } = getSalesOrderLifecycle({ status: 'CONFIRMED', confirmedBy: 'sales1', confirmedAt: '2026-12-08T09:00:00', linkedQuotation: 'QTN-1' }, { balanceDue: 100 });
        expect(byKey(rows, 'confirm').subtitle).toContain('sales1');
        expect(byKey(rows, 'confirm').subtitle).toContain('QTN-1');
    });
    it('a cancelled order shows who, why, and that it was once confirmed', () => {
        const { next, rows } = getSalesOrderLifecycle({ status: 'CANCELLED', confirmedAt: '2026-12-07T09:00:00', cancelledBy: 'boss', cancelledAt: '2026-12-08T09:00:00', cancellationReason: 'Bought elsewhere' });
        expect(rows.map((r) => r.key)).toEqual(['created', 'confirm', 'cancelled']);
        expect(byKey(rows, 'cancelled').remarks).toBe('Bought elsewhere');
        expect(next.tone).toBe('red');
        expect(next.detail).toContain('Bought elsewhere');
    });
    it('cancel explains why it is blocked, mirroring the server', () => {
        expect(cancelBlocker({ status: 'CONFIRMED' })).toBeNull();
        expect(cancelBlocker({ status: 'PARTIALLY_PAID', advanceAmount: 50 })).toContain('advance');
        expect(cancelBlocker({ status: 'INVOICED' })).toContain('delivered or invoiced');
        expect(cancelBlocker({ status: 'CANCELLED' })).toContain('already cancelled');
    });
    it('timeline uses the stamps instead of the bare status line', () => {
        const ev = buildSalesOrderTimeline({ createdAt: '2026-12-01T09:00:00', status: 'CANCELLED', confirmedAt: '2026-12-02T09:00:00', confirmedBy: 'sales1', cancelledAt: '2026-12-03T09:00:00', cancelledBy: 'boss', cancellationReason: 'Bought elsewhere' });
        expect(ev.map((e) => e.key)).toEqual(['created', 'confirmed', 'cancelled']);
        expect(ev[2]).toMatchObject({ by: 'boss', label: 'Order Cancelled — Bought elsewhere' });
    });
});

describe('Proforma workflow', () => {
    it('an unpaid draft asks for payment first and opens the editor', () => {
        const { next, rows } = getProformaLifecycle({ status: 'DRAFT' }, { advanceTotal: 40, balanceDue: 60 });
        expect(next.cta).toBe('edit');
        expect(next.label).toBe('Next: take full payment');
        expect(byKey(rows, 'advance').kind).toBe('PARTIAL');
        expect(byKey(rows, 'issue').kind).toBe('QUEUED');
    });
    it('a paid draft offers Issue', () => {
        const { next, rows } = getProformaLifecycle({ status: 'DRAFT' }, { advanceTotal: 100, balanceDue: 0 });
        expect(next.cta).toBe('issue');
        expect(byKey(rows, 'issue').kind).toBe('CURRENT');
    });
    it('an issued proforma names who issued it', () => {
        const { rows } = getProformaLifecycle({ status: 'ISSUED', issuedBy: 'sales1', issuedAt: '2026-12-08T09:00:00', validUntil: '2026-12-20' }, { advanceTotal: 100, balanceDue: 0 });
        expect(byKey(rows, 'issue').subtitle).toContain('sales1');
    });
    it('a cancelled proforma shows who, why, and that it was once issued', () => {
        const { next, rows } = getProformaLifecycle({ status: 'CANCELLED', issuedAt: '2026-12-07T09:00:00', cancelledBy: 'boss', cancelledAt: '2026-12-08T09:00:00', cancellationReason: 'Lost the deal' });
        expect(rows.map((r) => r.key)).toEqual(['created', 'issue', 'cancelled']);
        expect(byKey(rows, 'cancelled').remarks).toBe('Lost the deal');
        expect(next.tone).toBe('red');
        expect(next.detail).toContain('Lost the deal');
    });
    it('issue and cancel explain why they are blocked, mirroring the server', () => {
        expect(issueBlocker({ status: 'DRAFT', balanceDue: 0.01 })).toBeNull();
        expect(issueBlocker({ status: 'DRAFT', balanceDue: 25 })).toContain('Full payment');
        expect(issueBlocker({ status: 'ISSUED' })).toContain('already issued');
        expect(issueBlocker({ status: 'CANCELLED' })).toContain('cancelled');
        expect(proformaCancelBlocker({ status: 'ISSUED' })).toBeNull();
        expect(proformaCancelBlocker({ status: 'CANCELLED' })).toContain('already cancelled');
    });
    it('timeline uses the stamps instead of the bare status line', () => {
        const ev = buildProformaTimeline({ createdAt: '2026-12-01T09:00:00', status: 'CANCELLED', issuedAt: '2026-12-02T09:00:00', issuedBy: 'sales1', cancelledAt: '2026-12-03T09:00:00', cancelledBy: 'boss', cancellationReason: 'Lost the deal' });
        expect(ev.map((e) => e.key)).toEqual(['created', 'issued', 'cancelled']);
        expect(ev[2]).toMatchObject({ by: 'boss', label: 'Proforma Cancelled — Lost the deal' });
    });
});

describe('Sales invoice workflow', () => {
    it('a confirmed invoice names who posted it', () => {
        const { rows } = getInvoiceLifecycle({ status: 'POSTED', postedBy: 'acc1', postedAt: '2026-12-08T09:00:00' }, { balanceDue: 100 });
        expect(byKey(rows, 'confirm').subtitle).toContain('acc1');
    });
    it('a cancelled invoice shows who, why, and that the posting was reversed', () => {
        const { next, rows } = getInvoiceLifecycle({ status: 'CANCELLED', postedAt: '2026-12-07T09:00:00', postedBy: 'acc1', cancelledBy: 'boss', cancelledAt: '2026-12-08T09:00:00', cancellationReason: 'Wrong customer' });
        expect(rows.map((r) => r.key)).toEqual(['created', 'confirm', 'cancelled']);
        expect(byKey(rows, 'cancelled').remarks).toBe('Wrong customer');
        expect(next.tone).toBe('red');
        expect(next.label).toBe('Cancelled — ledger and delivery reversed');
        expect(next.detail).toContain('Wrong customer');
    });
    it('a cancelled draft says nothing was reversed', () => {
        const { next, rows } = getInvoiceLifecycle({ status: 'CANCELLED' });
        expect(rows.map((r) => r.key)).toEqual(['created', 'cancelled']);
        expect(next.label).toBe('Cancelled');
    });
    it('cancel is blocked exactly where the server refuses it', () => {
        expect(invoiceCancelBlocker({ status: 'DRAFT' })).toBeNull();
        expect(invoiceCancelBlocker({ status: 'POSTED' })).toBeNull();
        expect(invoiceCancelBlocker({ status: 'CANCELLED' })).toContain('already cancelled');
        expect(invoiceCancelBlocker({ status: 'PAID', posSessionId: 4 })).toContain('till');
        expect(invoiceCancelBlocker({ status: 'CONFIRMED', salesType: 'DIRECT_SALE', fastSale: true })).toContain('fast sale');
        expect(invoiceCancelBlocker({ status: 'PARTIALLY_PAID', amountPaid: 5 })).toContain('Payments');
        expect(invoiceCancelBlocker({ status: 'POSTED', returnCredited: 5 })).toContain('sales returns');
        expect(invoiceCancelBlocker({ status: 'POSTED', linkedSalesOrder: 'SO-1' })).toContain('SO-1');
        expect(invoiceCancelBlocker({ status: 'POSTED', linkedDeliveryNote: 'DN-1' })).toContain('DN-1');
        expect(invoiceCancelBlocker({ status: 'DRAFT', posProformaPending: true })).toContain('Delivery Settlement');
    });
    it('the dialog says what cancelling undoes', () => {
        expect(describeInvoiceCancellation({ status: 'DRAFT' })[0]).toBe('Withdraws the draft.');
        expect(describeInvoiceCancellation({ status: 'POSTED' })[1]).toContain('journal is reversed');
    });
    it('timeline uses the stamps instead of the bare status line', () => {
        const ev = buildInvoiceTimeline({ createdAt: '2026-12-01T09:00:00', status: 'CANCELLED', postedAt: '2026-12-02T09:00:00', postedBy: 'acc1', cancelledAt: '2026-12-03T09:00:00', cancelledBy: 'boss', cancellationReason: 'Wrong customer' }, []);

        // The invoice timeline lists newest first.
        expect(ev.map((e) => e.key)).toEqual(['cancelled', 'posted', 'created']);
        expect(ev[0]).toMatchObject({ by: 'boss', label: 'Invoice Cancelled — Wrong customer' });
    });
});

describe('Credit voucher workflow', () => {
    const issuedTxn = { type: 'ISSUED', performedBy: 'cashier1', createdAt: '2026-12-01T09:00:00', amount: 100 };
    const base = { voucherNumber: 'CV-1', status: 'ACTIVE', originalAmount: 100, usedAmount: 0, remainingAmount: 100, issueDate: '2026-12-01', expiryDate: '2027-01-31', sourceReturnNumber: 'SR-9' };

    it('an unused voucher is redeemable and offers a reprint', () => {
        const { next, rows } = getCreditVoucherLifecycle(base, [issuedTxn]);
        expect(rows.map((r) => r.key)).toEqual(['issued', 'redeem', 'expiry']);
        expect(byKey(rows, 'issued').subtitle).toContain('SR-9');
        expect(byKey(rows, 'redeem').kind).toBe('CURRENT');
        expect(next).toMatchObject({ tone: 'blue', cta: 'print' });
        expect(next.label).toContain('100.00 left');
    });
    it('a voucher close to expiry turns orange', () => {
        expect(getCreditVoucherLifecycle({ ...base, expiryDate: '2026-12-10' }, []).next.tone).toBe('orange');
    });
    it('partly and fully redeemed vouchers count the sales', () => {
        const part = getCreditVoucherLifecycle({ ...base, status: 'PARTIALLY_REDEEMED', usedAmount: 40, remainingAmount: 60 }, [issuedTxn, { type: 'REDEEMED', amount: 40 }]);
        expect(byKey(part.rows, 'redeem')).toMatchObject({ kind: 'PARTIAL' });
        expect(byKey(part.rows, 'redeem').subtitle).toContain('in 1 sale');
        const full = getCreditVoucherLifecycle({ ...base, status: 'FULLY_REDEEMED', usedAmount: 100, remainingAmount: 0 }, []);
        expect(full.next.tone).toBe('emerald');
        expect(full.rows.map((r) => r.key)).toEqual(['issued', 'redeem']);
    });
    it('an expired voucher prompts to release the balance', () => {
        const { next, rows } = getCreditVoucherLifecycle({ ...base, expired: true, expiryDate: '2026-12-01' }, []);
        expect(next).toMatchObject({ tone: 'orange', cta: 'cancel' });
        expect(byKey(rows, 'expiry').kind).toBe('EXPIRED');
    });
    it('a cancelled voucher shows who, why and what was released', () => {
        const { next, rows } = getCreditVoucherLifecycle({ ...base, status: 'CANCELLED', remainingAmount: 0, cancelledBy: 'boss', cancelledAt: '2026-12-05T10:00:00', cancelledReason: 'Cash refund instead' }, [issuedTxn, { type: 'CANCELLED', amount: 100 }]);
        expect(next.tone).toBe('red');
        expect(next.detail).toContain('boss');
        expect(byKey(rows, 'cancelled')).toMatchObject({ kind: 'REJECTED', remarks: 'Cash refund instead' });
        expect(byKey(rows, 'cancelled').subtitle).toContain('100.00 released');
        expect(byKey(rows, 'redeem')).toBeUndefined();
    });
    it('cancel is blocked exactly where the server refuses it', () => {
        expect(voucherCancelBlocker(base)).toBeNull();
        expect(voucherCancelBlocker({ ...base, status: 'EXPIRED' })).toBeNull();
        expect(voucherCancelBlocker({ ...base, status: 'PARTIALLY_REDEEMED' })).toBeNull();
        expect(voucherCancelBlocker({ ...base, status: 'CANCELLED' })).toContain('already cancelled');
        expect(voucherCancelBlocker({ ...base, status: 'FULLY_REDEEMED' })).toContain('fully redeemed');
    });
    it('the dialog says what is released and what is kept', () => {
        const [head, detail] = describeVoucherCancellation({ ...base, usedAmount: 40, remainingAmount: 60 });
        expect(head).toContain('60.00');
        expect(detail).toContain('40.00 already redeemed');
        expect(detail).toContain('SR-9 stays approved and can no longer be reversed');
    });
});
