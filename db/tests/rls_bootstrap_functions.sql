-- End-to-end test of the narrow SECURITY DEFINER bootstrap functions.
-- Runs only in the disposable CI database. All role, policy and fixture changes
-- are rolled back; the persistent function-owner role comes from migration 0006.
\set ON_ERROR_STOP on
BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'bankster_rls_runtime_test') THEN
    EXECUTE 'CREATE ROLE bankster_rls_runtime_test NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS';
  END IF;
END;
$$;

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
  ('rls-invite-expired', 'rls-invite-org', repeat('d', 64), 'viewer', 'rls-bootstrap-owner', now() - interval '1 day'),
  ('rls-invite-revoked', 'rls-invite-org', repeat('e', 64), 'viewer', 'rls-bootstrap-owner', now() + interval '1 day');

UPDATE public.organization_invitations
SET created_at = now() - interval '2 days'
WHERE id = 'rls-invite-expired';

UPDATE public.organization_invitations
SET revoked_at = now()
WHERE id = 'rls-invite-revoked';

SET CONSTRAINTS ALL IMMEDIATE;

ALTER TABLE public.app_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.business_customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.business_invoices ENABLE ROW LEVEL SECURITY;

CREATE POLICY rls_bootstrap_app_users ON public.app_users
  USING (EXISTS (
    SELECT 1 FROM public.organization_memberships AS m
    WHERE m.user_id = app_users.id
      AND m.organization_id = nullif(current_setting('app.current_organization_id', true), '')
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.organization_memberships AS m
    WHERE m.user_id = app_users.id
      AND m.organization_id = nullif(current_setting('app.current_organization_id', true), '')
  ));

CREATE POLICY rls_bootstrap_organizations ON public.organizations
  USING (id = nullif(current_setting('app.current_organization_id', true), ''))
  WITH CHECK (id = nullif(current_setting('app.current_organization_id', true), ''));

CREATE POLICY rls_bootstrap_memberships ON public.organization_memberships
  USING (organization_id = nullif(current_setting('app.current_organization_id', true), ''))
  WITH CHECK (organization_id = nullif(current_setting('app.current_organization_id', true), ''));

CREATE POLICY rls_bootstrap_invitations ON public.organization_invitations
  USING (organization_id = nullif(current_setting('app.current_organization_id', true), ''))
  WITH CHECK (organization_id = nullif(current_setting('app.current_organization_id', true), ''));

CREATE POLICY rls_bootstrap_audit ON public.organization_audit_events
  USING (organization_id = nullif(current_setting('app.current_organization_id', true), ''))
  WITH CHECK (organization_id = nullif(current_setting('app.current_organization_id', true), ''));

CREATE POLICY rls_bootstrap_customers ON public.business_customers
  USING (organization_id = nullif(current_setting('app.current_organization_id', true), ''))
  WITH CHECK (organization_id = nullif(current_setting('app.current_organization_id', true), ''));

CREATE POLICY rls_bootstrap_invoices ON public.business_invoices
  USING (organization_id = nullif(current_setting('app.current_organization_id', true), ''))
  WITH CHECK (organization_id = nullif(current_setting('app.current_organization_id', true), ''));

GRANT USAGE ON SCHEMA public TO bankster_rls_runtime_test;
-- Representative runtime grants: no direct organization or membership
-- creation, no app-user delete, no audit mutation, and no customer delete.
GRANT SELECT, INSERT ON public.app_users TO bankster_rls_runtime_test;
GRANT SELECT ON public.organizations TO bankster_rls_runtime_test;
GRANT SELECT, UPDATE ON public.organization_memberships TO bankster_rls_runtime_test;
GRANT SELECT, INSERT, UPDATE ON public.organization_invitations TO bankster_rls_runtime_test;
GRANT SELECT, INSERT ON public.organization_audit_events TO bankster_rls_runtime_test;
GRANT SELECT, INSERT ON public.business_customers TO bankster_rls_runtime_test;
GRANT SELECT, INSERT, UPDATE ON public.business_invoices TO bankster_rls_runtime_test;

GRANT EXECUTE ON FUNCTION public.ensure_telegram_workspace(pg_catalog.bigint)
TO bankster_rls_runtime_test;
GRANT EXECUTE ON FUNCTION public.list_telegram_user_organizations(pg_catalog.bigint)
TO bankster_rls_runtime_test;
GRANT EXECUTE ON FUNCTION public.accept_organization_invitation(pg_catalog.bigint, pg_catalog.text)
TO bankster_rls_runtime_test;

SET ROLE bankster_rls_runtime_test;

DO $$
DECLARE
  n BIGINT;
BEGIN
  IF current_user <> 'bankster_rls_runtime_test' THEN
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
DO $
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
$;

DO $
DECLARE n BIGINT;
BEGIN
  SELECT count(*) INTO n FROM public.list_telegram_user_organizations(7002);
  IF n <> 1 THEN RAISE EXCEPTION 'Organization listing leaked or omitted memberships for the Telegram identity'; END IF;
END;
$;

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

RESET ROLE;
ROLLBACK;
