import { describe, it, expect } from 'vitest';
import { getAvailableLpoActions } from '../lpoActionRules';
import { getLpoNextStep, getPendingStep } from '../../components/LpoApprovalWorkflow';

const steps = (...statuses) => statuses.map((status, i) => ({
    stepOrder: i + 1, displayName: `Step ${i + 1}`, roleCode: `R${i + 1}`, status,
}));

describe('LPO action rules — workflow transitions', () => {
    it('DRAFT can be submitted and edited, not approved', () => {
        const a = getAvailableLpoActions('DRAFT');
        expect(a).toMatchObject({ submit: true, edit: true, approve: false, receiveGoods: false });
    });

    it('PENDING_APPROVAL can be approved, rejected or recalled', () => {
        expect(getAvailableLpoActions('PENDING_APPROVAL')).toMatchObject({ approve: true, reject: true, revert: true, submit: false });
    });

    it.each(['APPROVED', 'SENT_TO_VENDOR', 'PARTIALLY_RECEIVED'])('%s can receive goods and be invoiced', (s) => {
        expect(getAvailableLpoActions(s)).toMatchObject({ receiveGoods: true, createInvoice: true, approve: false, edit: false });
    });

    it('APPROVED can be emailed or marked sent; once sent only re-emailed', () => {
        expect(getAvailableLpoActions('APPROVED')).toMatchObject({ email: true, markSent: true });
        expect(getAvailableLpoActions('SENT_TO_VENDOR')).toMatchObject({ email: true, markSent: false });
        expect(getAvailableLpoActions('PENDING_APPROVAL')).toMatchObject({ email: false, markSent: false });
        expect(getAvailableLpoActions('DRAFT').email).toBe(false);
    });

    it('COMPLETED offers no workflow action', () => {
        expect(getAvailableLpoActions('COMPLETED')).toMatchObject({ receiveGoods: false, createInvoice: false, revert: false });
    });

    it('CANCELLED (rejected) can be reverted to draft', () => {
        expect(getAvailableLpoActions('CANCELLED')).toMatchObject({ revert: true, approve: false });
    });
});

describe('getLpoNextStep', () => {
    it('names the approver awaited on a multi-step workflow', () => {
        const lpo = { status: 'PENDING_APPROVAL', approvalHistory: steps('APPROVED', 'PENDING', 'PENDING') };
        expect(getPendingStep(lpo)).toMatchObject({ index: 1, total: 3 });
        const next = getLpoNextStep(lpo);
        expect(next.label).toBe('Awaiting Step 2');
        expect(next.detail).toContain('step 2 of 3');
    });

    it('points an approved LPO to sending it to the vendor', () => {
        expect(getLpoNextStep({ status: 'APPROVED' }).label).toBe('Next: send to vendor');
    });

    it('points a sent LPO to receiving goods and says how it was sent', () => {
        const next = getLpoNextStep({
            status: 'SENT_TO_VENDOR', sentToVendorAt: '2026-12-03T10:51:00',
            sentToVendorVia: 'EMAIL', sentToVendorEmail: 'v@example.com', sentToVendorBy: 'buyer1',
        });
        expect(next.label).toBe('Next: receive goods');
        expect(next.detail).toContain('Emailed to v@example.com by buyer1');
    });

    it('reports the rejecter and reason on a rejected LPO', () => {
        const history = steps('REJECTED', 'CANCELLED');
        history[0].approvedBy = 'manager1';
        history[0].remarks = 'Price too high';
        const next = getLpoNextStep({ status: 'CANCELLED', approvalHistory: history });
        expect(next.label).toBe('Rejected by manager1');
        expect(next.detail).toContain('Price too high');
    });
});
