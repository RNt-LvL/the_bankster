-- Allow tenant-scoped customer edits using the already narrow column UPDATE grant.
BEGIN;

DROP POLICY IF EXISTS bankster_customers_update ON public.business_customers;
CREATE POLICY bankster_customers_update
ON public.business_customers
FOR UPDATE
TO PUBLIC
USING (
  organization_id = nullif(current_setting('app.current_organization_id', true), '')
)
WITH CHECK (
  organization_id = nullif(current_setting('app.current_organization_id', true), '')
);

COMMIT;
