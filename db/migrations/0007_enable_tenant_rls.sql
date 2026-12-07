-- Tenant RLS policies for THE BANKSTER B2B tables.
-- Apply only after migration 0006, after the actual runtime role has been
-- verified and granted EXECUTE on the three fixed-purpose bootstrap functions.
-- Existing policies cause a hard stop: permissive policies combine with OR.

BEGIN;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_policies
    WHERE schemaname = 'public'
      AND tablename IN (
        'app_users',
        'organizations',
        'organization_memberships',
        'business_customers',
        'business_invoices',
        'organization_audit_events',
        'organization_invitations'
      )
  ) THEN
    RAISE EXCEPTION 'Unexpected existing RLS policy found on a THE BANKSTER tenant table; review before applying migration 0007';
  END IF;
END;
$$;

-- Shared identity/profile rows are visible only when the identity is a member
-- of the current organization. Writes are reserved for the definer functions.
CREATE POLICY bankster_app_users_select
ON public.app_users
FOR SELECT
TO PUBLIC
USING (
  EXISTS (
    SELECT 1
    FROM public.organization_memberships AS m
    WHERE m.user_id = app_users.id
      AND m.organization_id = nullif(current_setting('app.current_organization_id', true), '')
  )
);

CREATE POLICY bankster_organizations_select
ON public.organizations
FOR SELECT
TO PUBLIC
USING (id = nullif(current_setting('app.current_organization_id', true), ''));

CREATE POLICY bankster_memberships_select
ON public.organization_memberships
FOR SELECT
TO PUBLIC
USING (organization_id = nullif(current_setting('app.current_organization_id', true), ''));

CREATE POLICY bankster_memberships_update
ON public.organization_memberships
FOR UPDATE
TO PUBLIC
USING (organization_id = nullif(current_setting('app.current_organization_id', true), ''))
WITH CHECK (organization_id = nullif(current_setting('app.current_organization_id', true), ''));

CREATE POLICY bankster_customers_select
ON public.business_customers
FOR SELECT
TO PUBLIC
USING (organization_id = nullif(current_setting('app.current_organization_id', true), ''));

CREATE POLICY bankster_customers_insert
ON public.business_customers
FOR INSERT
TO PUBLIC
WITH CHECK (organization_id = nullif(current_setting('app.current_organization_id', true), ''));

CREATE POLICY bankster_invoices_select
ON public.business_invoices
FOR SELECT
TO PUBLIC
USING (organization_id = nullif(current_setting('app.current_organization_id', true), ''));

CREATE POLICY bankster_invoices_insert
ON public.business_invoices
FOR INSERT
TO PUBLIC
WITH CHECK (organization_id = nullif(current_setting('app.current_organization_id', true), ''));

CREATE POLICY bankster_invoices_update
ON public.business_invoices
FOR UPDATE
TO PUBLIC
USING (organization_id = nullif(current_setting('app.current_organization_id', true), ''))
WITH CHECK (organization_id = nullif(current_setting('app.current_organization_id', true), ''));

CREATE POLICY bankster_audit_select
ON public.organization_audit_events
FOR SELECT
TO PUBLIC
USING (organization_id = nullif(current_setting('app.current_organization_id', true), ''));

CREATE POLICY bankster_audit_insert
ON public.organization_audit_events
FOR INSERT
TO PUBLIC
WITH CHECK (organization_id = nullif(current_setting('app.current_organization_id', true), ''));

CREATE POLICY bankster_invitations_select
ON public.organization_invitations
FOR SELECT
TO PUBLIC
USING (organization_id = nullif(current_setting('app.current_organization_id', true), ''));

CREATE POLICY bankster_invitations_insert
ON public.organization_invitations
FOR INSERT
TO PUBLIC
WITH CHECK (organization_id = nullif(current_setting('app.current_organization_id', true), ''));

CREATE POLICY bankster_invitations_update
ON public.organization_invitations
FOR UPDATE
TO PUBLIC
USING (organization_id = nullif(current_setting('app.current_organization_id', true), ''))
WITH CHECK (organization_id = nullif(current_setting('app.current_organization_id', true), ''));

-- FORCE also subjects table owners to RLS. Superusers and BYPASSRLS roles
-- still bypass it, so the runtime-role preflight remains mandatory.
ALTER TABLE public.app_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_users FORCE ROW LEVEL SECURITY;
ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organizations FORCE ROW LEVEL SECURITY;
ALTER TABLE public.organization_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_memberships FORCE ROW LEVEL SECURITY;
ALTER TABLE public.business_customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.business_customers FORCE ROW LEVEL SECURITY;
ALTER TABLE public.business_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.business_invoices FORCE ROW LEVEL SECURITY;
ALTER TABLE public.organization_audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_audit_events FORCE ROW LEVEL SECURITY;
ALTER TABLE public.organization_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_invitations FORCE ROW LEVEL SECURITY;

COMMIT;
