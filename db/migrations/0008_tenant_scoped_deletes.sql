-- Tenant-scoped customer deletion and member removal.
-- Preserve creator/actor attribution after a membership is removed; identity rows
-- remain independent of organization membership.
BEGIN;

ALTER TABLE public.business_customers
  DROP CONSTRAINT business_customers_creator_membership_fk;
ALTER TABLE public.business_customers
  ADD CONSTRAINT business_customers_creator_user_fk
  FOREIGN KEY (created_by_user_id) REFERENCES public.app_users(id) ON DELETE RESTRICT;

ALTER TABLE public.business_invoices
  DROP CONSTRAINT business_invoices_creator_membership_fk;

ALTER TABLE public.organization_audit_events
  DROP CONSTRAINT organization_audit_actor_membership_fk;
ALTER TABLE public.organization_audit_events
  ADD CONSTRAINT organization_audit_actor_user_fk
  FOREIGN KEY (actor_user_id) REFERENCES public.app_users(id) ON DELETE SET NULL;

CREATE POLICY bankster_memberships_delete
ON public.organization_memberships
FOR DELETE
TO PUBLIC
USING (
  organization_id = nullif(current_setting('app.current_organization_id', true), '')
  AND role <> 'owner'
);

CREATE POLICY bankster_customers_delete
ON public.business_customers
FOR DELETE
TO PUBLIC
USING (organization_id = nullif(current_setting('app.current_organization_id', true), ''));

GRANT DELETE ON public.organization_memberships, public.business_customers TO bankster_runtime;

COMMIT;
