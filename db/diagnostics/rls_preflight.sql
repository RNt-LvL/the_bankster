-- Read-only preflight for a future PostgreSQL RLS rollout.
-- Run as the application's runtime role. This script makes no changes.
SELECT
  current_database() AS database_name,
  current_user AS current_role,
  session_user AS session_role,
  current_setting('search_path') AS search_path;

SELECT
  rolname,
  rolsuper,
  rolbypassrls,
  rolcreaterole,
  rolcreatedb,
  rolcanlogin
FROM pg_roles
WHERE rolname IN (current_user, session_user)
ORDER BY rolname;

SELECT
  n.nspname AS schema_name,
  c.relname AS table_name,
  pg_get_userbyid(c.relowner) AS table_owner,
  c.relrowsecurity AS rls_enabled,
  c.relforcerowsecurity AS force_rls
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p')
  AND c.relname IN (
    'organizations',
    'organization_memberships',
    'organization_invitations',
    'business_customers',
    'business_invoices',
    'organization_audit_events',
    'app_users',
    'telegram_auth_sessions',
    'telegram_initdata_replays'
  )
ORDER BY c.relname;

SELECT
  schemaname,
  tablename,
  policyname,
  permissive,
  roles,
  cmd,
  qual,
  with_check
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN (
    'organizations',
    'organization_memberships',
    'organization_invitations',
    'business_customers',
    'business_invoices',
    'organization_audit_events',
    'app_users',
    'telegram_auth_sessions',
    'telegram_initdata_replays'
  )
ORDER BY tablename, policyname;

SELECT
  table_schema,
  table_name,
  grantee,
  privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND table_name IN (
    'organizations',
    'organization_memberships',
    'organization_invitations',
    'business_customers',
    'business_invoices',
    'organization_audit_events',
    'app_users',
    'telegram_auth_sessions',
    'telegram_initdata_replays'
  )
ORDER BY table_name, grantee, privilege_type;
