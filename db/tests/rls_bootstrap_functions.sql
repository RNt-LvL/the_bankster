-- End-to-end test of the narrow SECURITY DEFINER bootstrap functions under migration 0007 policies.
-- Runs only in the disposable CI database. Test roles and fixtures are rolled back;
-- migrations 0006/0007 are applied only to the disposable CI database.
\set ON_ERROR_STOP on
BEGIN;

INSERT INTO public.app_users (id, auth_subject) VALUES
  ('rls-bootstrap-owner', 'telegram:7998'),
  ('tg_7002', 'telegram:7002'),
  ('rls-other-owner', 'telegram:7999');

INSERT INTO public.organizations (id, name, owner_user_id)
VALUES
  ('rls-invite-org', 'Invitation test organization', 'rls-bootstrap-owner'),
  ('rls-other-org', 'Unrelated organization', 'rls-other-owner');

INSERT INTO public.organization_memberships (organization_id, user_id, role, joined_at)
VALUES
  ('rls-invite-org', 'rls-bootstrap-owner', 'owner', now()),
  ('rls-invite-org', 'tg_7002', 'viewer', now() - interval '1 day'),
  ('rls-other-org', 'rls-other-owner', 'owner', now());

INSERT INTO public.organization_invitations (
  id, organization_id, token_hash, role, created_by_user_id, expires_at
)
VALUES
  ('rls-invite-valid', 'rls-invite-org', repeat('c', 64), 'accountant', 'rls-bootstrap-owner', now() + interval '1 day'),
  ('rls-invite-revoked', 'rls-invite-org', repeat('e', 64), 'viewer', 'rls-bootstrap-owner', now() + interval '1 day');

INSERT INTO public.organization_invitations (
  id, organization_id, token_hash, role, created_by_user_id, created_at, expires_at
)
VALUES (
  'rls-invite-expired', 'rls-invite-org', repeat('d', 64), 'viewer',
  'rls-bootstrap-owner', now() - interval '2 days', now() - interval '1 day'
);

UPDATE public.organization_invitations
SET revoked_at = now()
WHERE id = 'rls-invite-revoked';

SET CONSTRAINTS ALL IMMEDIATE;

-- Migration 0007 has already enabled the actual fail-closed tenant policies.

-- Exercise the exact least-privilege role and grants created by migration 0006.
DO $$
DECLARE
  definer_role RECORD;
  runtime_role RECORD;
  function_record RECORD;
  expected_functions REGPROCEDURE[] := ARRAY[
    'public.ensure_telegram_workspace(pg_catalog.int8)'::pg_catalog.regprocedure,
    'public.list_telegram_user_organizations(pg_catalog.int8)'::pg_catalog.regprocedure,
    'public.accept_organization_invitation(pg_catalog.int8,pg_catalog.text)'::pg_catalog.regprocedure,
    'public.enforce_organization_owner_membership()'::pg_catalog.regprocedure
  ];
  function_oid pg_catalog.regprocedure;
BEGIN
  SELECT rolcanlogin, rolinherit, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb
    INTO definer_role
    FROM pg_catalog.pg_roles
    WHERE rolname = 'bankster_rls_definer';
  IF NOT FOUND OR definer_role.rolcanlogin OR definer_role.rolinherit
     OR definer_role.rolsuper OR NOT definer_role.rolbypassrls
     OR definer_role.rolcreaterole OR definer_role.rolcreatedb THEN
    RAISE EXCEPTION 'Definer role does not match the required least-privilege attributes';
  END IF;

  SELECT rolcanlogin, rolinherit, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb
    INTO runtime_role
    FROM pg_catalog.pg_roles
    WHERE rolname = 'bankster_runtime';
  IF NOT FOUND OR runtime_role.rolcanlogin OR runtime_role.rolinherit
     OR runtime_role.rolsuper OR runtime_role.rolbypassrls
     OR runtime_role.rolcreaterole OR runtime_role.rolcreatedb THEN
    RAISE EXCEPTION 'Runtime role does not match the required non-login, non-bypass attributes';
  END IF;

  IF pg_catalog.pg_has_role('bankster_runtime', 'bankster_rls_definer', 'MEMBER') THEN
    RAISE EXCEPTION 'Runtime role must not be a member of the function-owner role';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_auth_members AS membership
    JOIN pg_catalog.pg_roles AS granted_role ON granted_role.oid = membership.roleid
    WHERE membership.member = 'bankster_runtime'::pg_catalog.regrole
      AND (granted_role.rolsuper OR granted_role.rolbypassrls)
  ) THEN
    RAISE EXCEPTION 'Runtime role must not inherit or assume a privileged role';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_class AS relation
    WHERE relation.relowner = 'bankster_runtime'::pg_catalog.regrole
      AND relation.relkind IN ('r', 'p')
  ) THEN
    RAISE EXCEPTION 'Runtime role must not own application tables';
  END IF;
  IF NOT pg_catalog.has_table_privilege('bankster_runtime', 'public.app_users', 'SELECT')
     OR NOT pg_catalog.has_table_privilege('bankster_runtime', 'public.organizations', 'SELECT')
     OR pg_catalog.has_table_privilege('bankster_runtime', 'public.app_users', 'INSERT')
     OR NOT pg_catalog.has_column_privilege('bankster_runtime', 'public.organization_memberships', 'role', 'UPDATE')
     OR NOT pg_catalog.has_table_privilege('bankster_runtime', 'public.organization_invitations', 'INSERT')
     OR NOT pg_catalog.has_column_privilege('bankster_runtime', 'public.organization_invitations', 'revoked_at', 'UPDATE')
     OR pg_catalog.has_column_privilege('bankster_runtime', 'public.organization_invitations', 'accepted_at', 'UPDATE')
     OR NOT pg_catalog.has_table_privilege('bankster_runtime', 'public.business_customers', 'INSERT')
     OR NOT pg_catalog.has_column_privilege('bankster_runtime', 'public.business_invoices', 'status', 'UPDATE')
     OR NOT pg_catalog.has_column_privilege('bankster_runtime', 'public.business_invoices', 'updated_at', 'UPDATE')
     OR pg_catalog.has_column_privilege('bankster_runtime', 'public.business_invoices', 'amount', 'UPDATE')
     OR NOT pg_catalog.has_table_privilege('bankster_runtime', 'public.organization_audit_events', 'INSERT')
     OR NOT pg_catalog.has_table_privilege('bankster_runtime', 'public.telegram_auth_sessions', 'DELETE')
     OR NOT pg_catalog.has_table_privilege('bankster_runtime', 'public.telegram_initdata_replays', 'DELETE')
     OR pg_catalog.has_table_privilege('bankster_runtime', 'public.business_customers', 'DELETE')
     OR pg_catalog.has_table_privilege('bankster_runtime', 'public.organization_audit_events', 'UPDATE') THEN
    RAISE EXCEPTION 'Runtime role table grants are missing or exceed the least-privilege contract';
  END IF;

  FOREACH function_oid IN ARRAY expected_functions LOOP
    SELECT p.proowner, p.prosecdef, p.proconfig, p.proacl
      INTO function_record
      FROM pg_catalog.pg_proc AS p
      WHERE p.oid = function_oid;
    IF pg_catalog.pg_get_userbyid(function_record.proowner) <> 'bankster_rls_definer'
       OR NOT function_record.prosecdef
       OR NOT (function_record.proconfig @> ARRAY['search_path=pg_catalog']) THEN
      RAISE EXCEPTION 'Function % has an unexpected owner or SECURITY DEFINER configuration', function_oid;
    END IF;
    IF EXISTS (
      SELECT 1
      FROM pg_catalog.aclexplode(
        COALESCE(function_record.proacl, pg_catalog.acldefault('f', function_record.proowner))
      ) AS acl
      WHERE acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'
    ) THEN
      RAISE EXCEPTION 'Function % still grants EXECUTE to PUBLIC', function_oid;
    END IF;
  END LOOP;

  IF pg_catalog.pg_has_role('bankster_runtime', 'bankster_rls_definer', 'MEMBER') THEN
    RAISE EXCEPTION 'Runtime role must not be a member of the function-owner role';
  END IF;
  IF NOT pg_catalog.has_function_privilege('bankster_runtime', 'public.ensure_telegram_workspace(pg_catalog.int8)', 'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('bankster_runtime', 'public.list_telegram_user_organizations(pg_catalog.int8)', 'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('bankster_runtime', 'public.accept_organization_invitation(pg_catalog.int8,pg_catalog.text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Runtime role is missing one of the explicit bootstrap EXECUTE grants';
  END IF;
END;
$$;

SET ROLE bankster_runtime;

DO $$
DECLARE
  n BIGINT;
BEGIN
  IF current_user <> 'bankster_runtime' THEN
    RAISE EXCEPTION 'Runtime test role was not activated';
  END IF;
  IF pg_catalog.pg_has_role(current_user, 'bankster_rls_definer', 'MEMBER') THEN
    RAISE EXCEPTION 'Runtime role must not be able to assume the definer role';
  END IF;
  SELECT count(*) INTO n FROM public.app_users;
  IF n <> 0 THEN RAISE EXCEPTION 'App-user rows leaked without tenant context'; END IF;
  SELECT count(*) INTO n FROM public.organization_invitations;
  IF n <> 0 THEN RAISE EXCEPTION 'Invitation rows leaked without tenant context'; END IF;

  BEGIN
    INSERT INTO public.app_users (id, auth_subject)
    VALUES ('rls-direct-user', 'telegram:7997');
    RAISE EXCEPTION 'Direct app_users INSERT unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END;
$$;

-- First login creates one identity, organization and owner membership despite
-- RLS, and returns only the caller's own workspace.
SET CONSTRAINTS ALL DEFERRED;
SELECT pg_catalog.set_config(
  'app.current_organization_id',
  (SELECT w.organization_id FROM public.ensure_telegram_workspace(7001) AS w),
  true
);

SET CONSTRAINTS ALL IMMEDIATE;
DO $$
DECLARE
  n BIGINT;
BEGIN
  SELECT count(*) INTO n FROM public.app_users WHERE auth_subject = 'telegram:7001';
  IF n <> 1 THEN RAISE EXCEPTION 'First login did not create exactly one identity'; END IF;
  SELECT count(*) INTO n FROM public.organizations WHERE id = 'org_tg_7001';
  IF n <> 1 THEN RAISE EXCEPTION 'First login did not create exactly one workspace'; END IF;
  SELECT count(*) INTO n FROM public.organization_memberships
    WHERE organization_id = 'org_tg_7001' AND user_id = 'tg_7001' AND role = 'owner';
  IF n <> 1 THEN RAISE EXCEPTION 'First login did not create exactly one owner membership'; END IF;
END;
$$;

-- Repeated login is idempotent and does not create another organization.
SELECT pg_catalog.set_config(
  'app.current_organization_id',
  (SELECT w.organization_id FROM public.ensure_telegram_workspace(7001) AS w),
  true
);
DO $$
DECLARE n BIGINT;
BEGIN
  SELECT count(*) INTO n FROM public.organizations WHERE id = 'org_tg_7001';
  IF n <> 1 THEN RAISE EXCEPTION 'Repeated login created a duplicate workspace'; END IF;
END;
$$;

-- Existing invited users retain their invited organization on login.
SELECT pg_catalog.set_config(
  'app.current_organization_id',
  (SELECT w.organization_id FROM public.ensure_telegram_workspace(7002) AS w),
  true
);
DO $$
BEGIN
  IF current_setting('app.current_organization_id', true) <> 'rls-invite-org' THEN
    RAISE EXCEPTION 'Existing invited user was not returned to the existing workspace';
  END IF;
END;
$$;

DO $$
DECLARE n BIGINT;
BEGIN
  SELECT count(*) INTO n FROM public.list_telegram_user_organizations(7002);
  IF n <> 1 THEN RAISE EXCEPTION 'Organization listing leaked or omitted memberships for the Telegram identity'; END IF;
END;
$$;

-- An already-member user cannot consume another invitation for that same org.
DO $$
DECLARE n BIGINT;
BEGIN
  SELECT count(*) INTO n
  FROM public.accept_organization_invitation(7002, repeat('c', 64));
  IF n <> 0 THEN RAISE EXCEPTION 'Already-member invitation unexpectedly accepted'; END IF;
  SELECT count(*) INTO n FROM public.organization_invitations
  WHERE id = 'rls-invite-valid' AND accepted_at IS NOT NULL;
  IF n <> 0 THEN RAISE EXCEPTION 'Already-member attempt consumed the invitation'; END IF;
END;
$$;

-- A new Telegram identity can consume a valid invitation exactly once.
SELECT pg_catalog.set_config(
  'app.current_organization_id',
  (SELECT i.organization_id
   FROM public.accept_organization_invitation(7003, repeat('c', 64)) AS i),
  true
);
DO $$
DECLARE n BIGINT;
BEGIN
  SELECT count(*) INTO n FROM public.organization_memberships
  WHERE organization_id = 'rls-invite-org' AND user_id = 'tg_7003' AND role = 'accountant';
  IF n <> 1 THEN RAISE EXCEPTION 'Invitation did not create the expected membership'; END IF;
  SELECT count(*) INTO n FROM public.organization_invitations
  WHERE id = 'rls-invite-valid' AND accepted_at IS NOT NULL AND accepted_by_user_id = 'tg_7003';
  IF n <> 1 THEN RAISE EXCEPTION 'Invitation was not consumed atomically'; END IF;
  SELECT count(*) INTO n FROM public.organization_audit_events
  WHERE organization_id = 'rls-invite-org' AND actor_user_id = 'tg_7003'
    AND event_type = 'member.invitation_accepted';
  IF n <> 1 THEN RAISE EXCEPTION 'Invitation acceptance audit event missing'; END IF;
  SELECT count(*) INTO n FROM public.app_users WHERE auth_subject = 'telegram:7003';
  IF n <> 1 THEN RAISE EXCEPTION 'Invitation did not create exactly one identity'; END IF;
END;
$$;

DO $$
DECLARE n BIGINT;
BEGIN
  SELECT count(*) INTO n FROM public.accept_organization_invitation(7003, repeat('c', 64));
  IF n <> 0 THEN RAISE EXCEPTION 'Consumed invitation was accepted a second time'; END IF;
  SELECT count(*) INTO n FROM public.accept_organization_invitation(7004, repeat('d', 64));
  IF n <> 0 THEN RAISE EXCEPTION 'Expired invitation was accepted'; END IF;
  SELECT count(*) INTO n FROM public.accept_organization_invitation(7005, repeat('e', 64));
  IF n <> 0 THEN RAISE EXCEPTION 'Revoked invitation was accepted'; END IF;
  SELECT count(*) INTO n FROM public.accept_organization_invitation(7006, repeat('f', 64));
  IF n <> 0 THEN RAISE EXCEPTION 'Unknown invitation was accepted'; END IF;
  SELECT count(*) INTO n FROM public.accept_organization_invitation(7007, 'not-a-digest');
  IF n <> 0 THEN RAISE EXCEPTION 'Malformed invitation digest was accepted'; END IF;
END;
$$;

-- Exercise tenant-scoped application operations using the exact runtime
-- role and the same transaction-local GUC set by the repository helper.
SELECT pg_catalog.set_config('app.current_organization_id', 'rls-invite-org', true);

DO $$
DECLARE
  n BIGINT;
BEGIN
  SELECT count(*) INTO n FROM public.organizations;
  IF n <> 1 THEN RAISE EXCEPTION 'Runtime role did not see exactly its selected organization'; END IF;
  SELECT count(*) INTO n FROM public.organization_memberships;
  IF n <> 3 THEN RAISE EXCEPTION 'Runtime role did not see only memberships in its selected organization'; END IF;
  SELECT count(*) INTO n FROM public.organizations WHERE id = 'rls-other-org';
  IF n <> 0 THEN RAISE EXCEPTION 'Runtime role read a cross-tenant organization'; END IF;
  SELECT count(*) INTO n FROM public.organization_memberships WHERE organization_id = 'rls-other-org';
  IF n <> 0 THEN RAISE EXCEPTION 'Runtime role read cross-tenant memberships'; END IF;
END;
$$;

-- A caller cannot write a row for another tenant under the selected context.
DO $$
BEGIN
  BEGIN
    INSERT INTO public.business_customers (
      id, organization_id, name, email, created_by_user_id
    ) VALUES (
      'rls-cross-tenant-customer', 'rls-other-org', 'Forbidden', 'forbidden@example.test', 'rls-other-owner'
    );
    RAISE EXCEPTION 'Cross-tenant customer INSERT unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END;
$$;

-- Normal owner workflows succeed with the least-privilege runtime grants.
INSERT INTO public.business_customers (
  id, organization_id, name, email, created_by_user_id
) VALUES (
  'rls-runtime-customer', 'rls-invite-org', 'Runtime Customer', 'runtime@example.test', 'rls-bootstrap-owner'
);

INSERT INTO public.business_invoices (
  id, organization_id, customer_id, amount, currency, created_by_user_id
) VALUES (
  'rls-runtime-invoice', 'rls-invite-org', 'rls-runtime-customer', 125.50, 'USDT', 'rls-bootstrap-owner'
);

UPDATE public.business_invoices
SET status = 'void', updated_at = pg_catalog.now()
WHERE organization_id = 'rls-invite-org' AND id = 'rls-runtime-invoice';

UPDATE public.organization_memberships
SET role = 'accountant'
WHERE organization_id = 'rls-invite-org' AND user_id = 'tg_7002';

INSERT INTO public.organization_audit_events (
  id, organization_id, actor_user_id, event_type, subject_type, subject_id, metadata
) VALUES (
  'rls-runtime-audit', 'rls-invite-org', 'rls-bootstrap-owner',
  'test.runtime_write', 'invoice', 'rls-runtime-invoice', '{}'::jsonb
);

INSERT INTO public.organization_invitations (
  id, organization_id, token_hash, role, created_by_user_id, expires_at
) VALUES (
  'rls-runtime-invitation', 'rls-invite-org', repeat('a', 64), 'viewer',
  'rls-bootstrap-owner', pg_catalog.now() + interval '1 day'
);

UPDATE public.organization_invitations
SET revoked_at = pg_catalog.now()
WHERE organization_id = 'rls-invite-org' AND id = 'rls-runtime-invitation';

DO $$
DECLARE
  n BIGINT;
BEGIN
  SELECT count(*) INTO n FROM public.business_customers
    WHERE organization_id = 'rls-invite-org' AND id = 'rls-runtime-customer';
  IF n <> 1 THEN RAISE EXCEPTION 'Runtime customer insert failed'; END IF;
  SELECT count(*) INTO n FROM public.business_invoices
    WHERE organization_id = 'rls-invite-org' AND id = 'rls-runtime-invoice' AND status = 'void';
  IF n <> 1 THEN RAISE EXCEPTION 'Runtime invoice insert/update failed'; END IF;
  SELECT count(*) INTO n FROM public.organization_memberships
    WHERE organization_id = 'rls-invite-org' AND user_id = 'tg_7002' AND role = 'accountant';
  IF n <> 1 THEN RAISE EXCEPTION 'Runtime membership role update failed'; END IF;
  SELECT count(*) INTO n FROM public.organization_audit_events
    WHERE organization_id = 'rls-invite-org' AND id = 'rls-runtime-audit';
  IF n <> 1 THEN RAISE EXCEPTION 'Runtime audit insert failed'; END IF;
  SELECT count(*) INTO n FROM public.organization_invitations
    WHERE organization_id = 'rls-invite-org' AND id = 'rls-runtime-invitation'
      AND revoked_at IS NOT NULL;
  IF n <> 1 THEN RAISE EXCEPTION 'Runtime invitation insert/revoke failed'; END IF;
  -- Verify row-lock privileges used by repository authorization/mutation paths.
  PERFORM 1 FROM public.organization_memberships
    WHERE organization_id = 'rls-invite-org' AND user_id = 'rls-bootstrap-owner'
    FOR UPDATE;
  PERFORM 1 FROM public.business_invoices
    WHERE organization_id = 'rls-invite-org' AND id = 'rls-runtime-invoice'
    FOR UPDATE;
  PERFORM 1 FROM public.organization_invitations
    WHERE organization_id = 'rls-invite-org' AND id = 'rls-runtime-invitation'
    FOR UPDATE;
END;
$$;

-- Clearing the tenant context in the same transaction fails closed again.
SELECT pg_catalog.set_config('app.current_organization_id', '', true);
DO $$
DECLARE n BIGINT;
BEGIN
  SELECT count(*) INTO n FROM public.organizations;
  IF n <> 0 THEN RAISE EXCEPTION 'Tenant context remained visible after clearing it'; END IF;
  SELECT count(*) INTO n FROM public.business_customers;
  IF n <> 0 THEN RAISE EXCEPTION 'Customer rows leaked after clearing tenant context'; END IF;
END;
$$;

RESET ROLE;
ROLLBACK;
