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
  rolcanlogin,
  rolinherit
FROM pg_roles
WHERE rolname IN (current_user, session_user)
ORDER BY rolname;

-- These checks establish whether the inspected role can create the
-- dedicated definer role, create/transfer functions in public, or assume an
-- already-existing definer role. They do not attempt any privilege change.
SELECT
  current_user AS inspected_role,
  has_database_privilege(current_user, current_database(), 'CREATE') AS can_create_in_database,
  has_schema_privilege(current_user, 'public', 'CREATE') AS can_create_in_public_schema,
  r.rolcreaterole AS can_create_roles,
  r.rolsuper AS is_superuser,
  CASE
    WHEN to_regrole('bankster_rls_definer') IS NULL THEN false
    ELSE pg_has_role(current_user, to_regrole('bankster_rls_definer'), 'MEMBER')
  END AS can_assume_definer_role
FROM pg_roles AS r
WHERE r.rolname = current_user;

SELECT
  rolname,
  rolsuper,
  rolbypassrls,
  rolcanlogin,
  rolinherit,
  rolcreaterole,
  rolcreatedb
FROM pg_roles
WHERE rolname IN ('bankster_runtime', 'bankster_rls_definer')
ORDER BY rolname;

SELECT
  parent.rolname AS granted_role,
  member.rolname AS member_role,
  grantor.rolname AS grantor_role,
  am.admin_option
FROM pg_auth_members AS am
JOIN pg_roles AS parent ON parent.oid = am.roleid
JOIN pg_roles AS member ON member.oid = am.member
JOIN pg_roles AS grantor ON grantor.oid = am.grantor
WHERE parent.rolname IN ('bankster_runtime', 'bankster_rls_definer')
   OR member.rolname IN (current_user, session_user, 'bankster_runtime')
ORDER BY parent.rolname, member.rolname;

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
