-- Assertions for migration 0006 executed as a non-superuser CREATEROLE/BYPASSRLS owner.
DO $$
DECLARE
  function_record RECORD;
  runtime_role RECORD;
  definer_role RECORD;
  checked_functions INTEGER := 0;
BEGIN
  SELECT rolsuper, rolbypassrls, rolcreaterole, rolcanlogin, rolreplication
    INTO runtime_role FROM pg_catalog.pg_roles WHERE rolname = 'bankster_runtime';
  IF NOT FOUND OR runtime_role.rolsuper OR runtime_role.rolbypassrls
     OR runtime_role.rolcreaterole OR runtime_role.rolcanlogin OR runtime_role.rolreplication THEN
    RAISE EXCEPTION 'bankster_runtime role has unexpected attributes';
  END IF;

  SELECT rolsuper, rolbypassrls, rolcreaterole, rolcanlogin, rolreplication
    INTO definer_role FROM pg_catalog.pg_roles WHERE rolname = 'bankster_rls_definer';
  IF NOT FOUND OR definer_role.rolsuper OR NOT definer_role.rolbypassrls
     OR definer_role.rolcreaterole OR definer_role.rolcanlogin OR definer_role.rolreplication THEN
    RAISE EXCEPTION 'bankster_rls_definer role has unexpected attributes';
  END IF;

  IF pg_catalog.pg_has_role('bankster_migrator', 'bankster_rls_definer', 'SET')
     OR pg_catalog.pg_has_role('bankster_migrator', 'bankster_rls_definer', 'USAGE') THEN
    RAISE EXCEPTION 'Temporary definer privileges leaked to the migration role';
  END IF;
  IF pg_catalog.pg_has_role('bankster_runtime', 'bankster_rls_definer', 'MEMBER') THEN
    RAISE EXCEPTION 'Runtime role must not be a member of the definer role';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_auth_members
    WHERE member = 'bankster_runtime'::pg_catalog.regrole
  ) THEN
    RAISE EXCEPTION 'Runtime role unexpectedly has role memberships';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_auth_members
    WHERE member = 'bankster_rls_definer'::pg_catalog.regrole
  ) THEN
    RAISE EXCEPTION 'Definer role unexpectedly inherits another role';
  END IF;

  FOR function_record IN
    SELECT p.oid, p.proowner, p.prosecdef, p.proconfig, p.proacl
    FROM pg_catalog.pg_proc AS p
    JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN (
        'enforce_organization_owner_membership',
        'ensure_telegram_workspace',
        'list_telegram_user_organizations',
        'accept_organization_invitation'
      )
  LOOP
    checked_functions := checked_functions + 1;
    IF pg_catalog.pg_get_userbyid(function_record.proowner) <> 'bankster_rls_definer'
       OR NOT function_record.prosecdef
       OR NOT (function_record.proconfig @> ARRAY['search_path=pg_catalog']) THEN
      RAISE EXCEPTION 'Function % has incorrect owner/security configuration', function_record.oid;
    END IF;
    IF EXISTS (
      SELECT 1
      FROM pg_catalog.aclexplode(
        COALESCE(function_record.proacl, pg_catalog.acldefault('f', function_record.proowner))
      ) AS acl
      WHERE acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'
    ) THEN
      RAISE EXCEPTION 'Unexpected PUBLIC EXECUTE grant';
    END IF;
  END LOOP;
  IF checked_functions <> 4 THEN
    RAISE EXCEPTION 'Expected four SECURITY DEFINER functions, found %', checked_functions;
  END IF;

  IF NOT pg_catalog.has_function_privilege('bankster_runtime', 'public.ensure_telegram_workspace(pg_catalog.int8)', 'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('bankster_runtime', 'public.list_telegram_user_organizations(pg_catalog.int8)', 'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('bankster_runtime', 'public.accept_organization_invitation(pg_catalog.int8,pg_catalog.text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Runtime role lacks required bootstrap EXECUTE grants';
  END IF;
END;
$$;
