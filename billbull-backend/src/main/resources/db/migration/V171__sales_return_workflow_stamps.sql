-- Sales return workflow stamps, shown by the Sales Return preview's Document Workflow card
-- (the sales-return analog of V170 on quotations).
--
--  * approved_by / approved_at / approval_remarks: who approved (posted) the return and their
--    optional note. Distinct from authorized_by_username, which is the supervisor who signed off
--    when policy required it; an ordinary approval has no authorizer but always has an approver.
--  * cancelled_by / cancelled_at / cancellation_reason: who abandoned the draft and why. Kept when
--    the draft is reopened, so the history shows it was once cancelled.
--
-- Existing rows stay NULL (the preview then shows the step without a name). Additive and idempotent.
-- Hibernate entity: sales.returns.SalesReturn.
DO $$
BEGIN
    IF to_regclass('public.sales_returns') IS NOT NULL THEN
        ALTER TABLE public.sales_returns ADD COLUMN IF NOT EXISTS approved_by varchar(150);
        ALTER TABLE public.sales_returns ADD COLUMN IF NOT EXISTS approved_at timestamp;
        ALTER TABLE public.sales_returns ADD COLUMN IF NOT EXISTS approval_remarks varchar(1000);
        ALTER TABLE public.sales_returns ADD COLUMN IF NOT EXISTS cancelled_by varchar(150);
        ALTER TABLE public.sales_returns ADD COLUMN IF NOT EXISTS cancelled_at timestamp;
        ALTER TABLE public.sales_returns ADD COLUMN IF NOT EXISTS cancellation_reason varchar(1000);
    END IF;
END $$;
