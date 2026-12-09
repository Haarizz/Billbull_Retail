-- Let a cancelled credit voucher pass the balance check.
--
-- V79's chk_credit_voucher_balance demanded used + remaining = original on every row. Cancelling a
-- voucher (CreditVoucherService.cancel: the admin Cancel in the voucher register, and the voucher
-- step of a sales-return reversal) releases the unspent balance by setting remaining_amount to 0
-- while used_amount keeps what was really redeemed. For any voucher with money left on it that row
-- broke the check, so both paths failed with a constraint violation (409) and nothing was cancelled.
--
-- The rule now: every live status keeps the exact equation; a CANCELLED row must have nothing left
-- to spend (remaining = 0) and cannot have spent more than it was worth. The released amount is
-- still on record in credit_voucher_transactions (type CANCELLED) and in the cancellation journal.
-- chk_credit_voucher_non_negative is unchanged. Idempotent: drop-if-exists then add.
DO $$
BEGIN
    IF to_regclass('public.credit_vouchers') IS NOT NULL THEN
        ALTER TABLE public.credit_vouchers DROP CONSTRAINT IF EXISTS chk_credit_voucher_balance;
        ALTER TABLE public.credit_vouchers ADD CONSTRAINT chk_credit_voucher_balance CHECK (
            used_amount + remaining_amount = original_amount
            OR (status = 'CANCELLED' AND remaining_amount = 0 AND used_amount <= original_amount)
        );
    END IF;
END $$;
