-- Narrow UPDATE permission required by the existing B2B customer PATCH route.
-- Apply only after reviewing the target runtime role and tenant RLS policies.
-- This grant was tested on the isolated Neon migration branch only.

BEGIN;

DO $$
DECLARE
  runtime_role RECORD;
BEGIN
  SELECT rolcanlogin, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb
    INTO runtime_role
    FROM pg_catalog.pg_roles
    WHERE rolname = 'bankster_runtime';

  IF NOT FOUND
     OR runtime_role.rolcanlogin
     OR runtime_role.rolsuper
     OR runtime_role.rolbypassrls
     OR runtime_role.rolcreaterole
     OR runtime_role.rolcreatedb THEN
    RAISE EXCEPTION 'bankster_runtime must remain NOLOGIN and NOBYPASSRLS';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'business_customers'
      AND c.relrowsecurity
  ) THEN
    RAISE EXCEPTION 'business_customers must exist with RLS enabled before granting update';
  END IF;
END;
$$;

GRANT UPDATE (name, email, updated_at)
ON public.business_customers
TO bankster_runtime;

COMMIT;
