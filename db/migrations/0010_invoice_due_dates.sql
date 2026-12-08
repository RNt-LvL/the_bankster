-- Optional due date for B2B draft invoices. A due date never marks an invoice paid.
BEGIN;
ALTER TABLE public.business_invoices
  ADD COLUMN IF NOT EXISTS due_date DATE;
CREATE INDEX IF NOT EXISTS business_invoices_org_due_date_idx
  ON public.business_invoices (organization_id, due_date)
  WHERE due_date IS NOT NULL AND status = 'draft';
COMMIT;
