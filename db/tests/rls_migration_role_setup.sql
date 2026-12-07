-- CI-only least-privilege migration principal harness.
-- Run after migrations 0001-0005 in a disposable PostgreSQL cluster.
-- This models Neon owner characteristics without using a superuser for 0006.
CREATE ROLE bankster_migrator NOLOGIN CREATEROLE BYPASSRLS;
ALTER SCHEMA public OWNER TO bankster_migrator;
ALTER TABLE public.app_users OWNER TO bankster_migrator;
ALTER TABLE public.organizations OWNER TO bankster_migrator;
ALTER TABLE public.organization_memberships OWNER TO bankster_migrator;
ALTER TABLE public.business_customers OWNER TO bankster_migrator;
ALTER TABLE public.business_invoices OWNER TO bankster_migrator;
ALTER TABLE public.organization_audit_events OWNER TO bankster_migrator;
ALTER TABLE public.organization_invitations OWNER TO bankster_migrator;
ALTER TABLE public.telegram_auth_sessions OWNER TO bankster_migrator;
ALTER TABLE public.telegram_initdata_replays OWNER TO bankster_migrator;
ALTER FUNCTION public.enforce_organization_owner_membership() OWNER TO bankster_migrator;
