-- Test-only RLS policy harness for the disposable CI PostgreSQL database.
-- This transaction enables RLS and creates a non-owner role only temporarily.
-- ROLLBACK removes every policy, role, fixture, and RLS flag at the end.
\set ON_ERROR_STOP on
BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bankster_rls_test') THEN
    CREATE ROLE bankster_rls_test NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
END;
$$;

INSERT INTO app_users (id, auth_subject, email) VALUES
  ('rls-user-a', 'rls-subject-a', 'a@example.test'),
  ('rls-user-b', 'rls-subject-b', 'b@example.test');

INSERT INTO organizations (id, name, owner_user_id) VALUES
  ('rls-org-a', 'RLS organization A', 'rls-user-a'),
  ('rls-org-b', 'RLS organization B', 'rls-user-b');

INSERT INTO organization_memberships (organization_id, user_id, role, joined_at) VALUES
  ('rls-org-a', 'rls-user-a', 'owner', now()),
  ('rls-org-b', 'rls-user-b', 'owner', now());

SET CONSTRAINTS ALL IMMEDIATE;

INSERT INTO business_customers (id, organization_id, name, email, created_by_user_id) VALUES
  ('rls-customer-a', 'rls-org-a', 'Customer A', 'customer-a@example.test', 'rls-user-a'),
  ('rls-customer-b', 'rls-org-b', 'Customer B', 'customer-b@example.test', 'rls-user-b');

INSERT INTO business_invoices (id, organization_id, customer_id, amount, currency, created_by_user_id) VALUES
  ('rls-invoice-a', 'rls-org-a', 'rls-customer-a', 10, 'TON', 'rls-user-a'),
  ('rls-invoice-b', 'rls-org-b', 'rls-customer-b', 20, 'USDT', 'rls-user-b');

INSERT INTO organization_audit_events (id, organization_id, actor_user_id, event_type, subject_type, subject_id)
VALUES
  ('rls-audit-a', 'rls-org-a', 'rls-user-a', 'test.created', 'test', 'a'),
  ('rls-audit-b', 'rls-org-b', 'rls-user-b', 'test.created', 'test', 'b');

INSERT INTO organization_invitations (id, organization_id, token_hash, role, created_by_user_id, expires_at)
VALUES
  ('rls-invite-a', 'rls-org-a', repeat('a', 64), 'viewer', 'rls-user-a', now() + interval '1 day'),
  ('rls-invite-b', 'rls-org-b', repeat('b', 64), 'viewer', 'rls-user-b', now() + interval '1 day');

ALTER TABLE app_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE organization_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE business_customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE business_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE organization_audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE organization_invitations ENABLE ROW LEVEL SECURITY;

CREATE POLICY rls_test_app_users ON app_users
  USING (EXISTS (
    SELECT 1 FROM organization_memberships m
    WHERE m.user_id = app_users.id
      AND m.organization_id = nullif(current_setting('app.current_organization_id', true), '')
  ));
CREATE POLICY rls_test_organizations ON organizations
  USING (id = nullif(current_setting('app.current_organization_id', true), ''))
  WITH CHECK (id = nullif(current_setting('app.current_organization_id', true), ''));
CREATE POLICY rls_test_memberships ON organization_memberships
  USING (organization_id = nullif(current_setting('app.current_organization_id', true), ''))
  WITH CHECK (organization_id = nullif(current_setting('app.current_organization_id', true), ''));
CREATE POLICY rls_test_customers ON business_customers
  USING (organization_id = nullif(current_setting('app.current_organization_id', true), ''))
  WITH CHECK (organization_id = nullif(current_setting('app.current_organization_id', true), ''));
CREATE POLICY rls_test_invoices ON business_invoices
  USING (organization_id = nullif(current_setting('app.current_organization_id', true), ''))
  WITH CHECK (organization_id = nullif(current_setting('app.current_organization_id', true), ''));
CREATE POLICY rls_test_audit ON organization_audit_events
  USING (organization_id = nullif(current_setting('app.current_organization_id', true), ''))
  WITH CHECK (organization_id = nullif(current_setting('app.current_organization_id', true), ''));
CREATE POLICY rls_test_invitations ON organization_invitations
  USING (organization_id = nullif(current_setting('app.current_organization_id', true), ''))
  WITH CHECK (organization_id = nullif(current_setting('app.current_organization_id', true), ''));

GRANT USAGE ON SCHEMA public TO bankster_rls_test;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  app_users, organizations, organization_memberships, business_customers,
  business_invoices, organization_audit_events, organization_invitations
TO bankster_rls_test;

SET ROLE bankster_rls_test;
SELECT set_config('app.current_organization_id', 'rls-org-a', true);

DO $$
DECLARE n BIGINT;
BEGIN
  SELECT count(*) INTO n FROM business_customers;
  IF n <> 1 THEN RAISE EXCEPTION 'Tenant A customer visibility expected 1, got %', n; END IF;
  SELECT count(*) INTO n FROM business_invoices;
  IF n <> 1 THEN RAISE EXCEPTION 'Tenant A invoice visibility expected 1, got %', n; END IF;
  SELECT count(*) INTO n FROM organization_audit_events;
  IF n <> 1 THEN RAISE EXCEPTION 'Tenant A audit visibility expected 1, got %', n; END IF;
  SELECT count(*) INTO n FROM organization_invitations;
  IF n <> 1 THEN RAISE EXCEPTION 'Tenant A invitation visibility expected 1, got %', n; END IF;
  SELECT count(*) INTO n FROM app_users;
  IF n <> 1 THEN RAISE EXCEPTION 'Tenant A profile visibility expected 1, got %', n; END IF;
  SELECT count(*) INTO n FROM organizations;
  IF n <> 1 THEN RAISE EXCEPTION 'Tenant A organization visibility expected 1, got %', n; END IF;
  SELECT count(*) INTO n FROM organization_memberships;
  IF n <> 1 THEN RAISE EXCEPTION 'Tenant A membership visibility expected 1, got %', n; END IF;

  UPDATE business_customers SET name = 'Should not update B' WHERE id = 'rls-customer-b';
  IF FOUND THEN RAISE EXCEPTION 'Cross-tenant UPDATE unexpectedly affected a row'; END IF;
  DELETE FROM organization_audit_events WHERE id = 'rls-audit-b';
  IF FOUND THEN RAISE EXCEPTION 'Cross-tenant DELETE unexpectedly affected a row'; END IF;

  BEGIN
    INSERT INTO business_customers (id, organization_id, name, email, created_by_user_id)
    VALUES ('rls-cross-write', 'rls-org-b', 'Cross tenant', 'cross@example.test', 'rls-user-a');
    RAISE EXCEPTION 'Cross-tenant INSERT unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END;
$$;

-- An absent tenant context must fail closed for reads and writes.
SELECT set_config('app.current_organization_id', '', true);
DO $$
DECLARE n BIGINT;
BEGIN
  SELECT count(*) INTO n FROM business_customers;
  IF n <> 0 THEN RAISE EXCEPTION 'Missing context must expose zero customers'; END IF;
  SELECT count(*) INTO n FROM business_invoices;
  IF n <> 0 THEN RAISE EXCEPTION 'Missing context must expose zero invoices'; END IF;
  SELECT count(*) INTO n FROM organization_audit_events;
  IF n <> 0 THEN RAISE EXCEPTION 'Missing context must expose zero audit events'; END IF;
  SELECT count(*) INTO n FROM organization_invitations;
  IF n <> 0 THEN RAISE EXCEPTION 'Missing context must expose zero invitations'; END IF;
  SELECT count(*) INTO n FROM organization_memberships;
  IF n <> 0 THEN RAISE EXCEPTION 'Missing context must expose zero memberships'; END IF;
  SELECT count(*) INTO n FROM organizations;
  IF n <> 0 THEN RAISE EXCEPTION 'Missing context must expose zero organizations'; END IF;
  SELECT count(*) INTO n FROM app_users;
  IF n <> 0 THEN RAISE EXCEPTION 'Missing context must expose zero app users'; END IF;
  BEGIN
    INSERT INTO business_customers (id, organization_id, name, email, created_by_user_id)
    VALUES ('rls-no-context', 'rls-org-a', 'No context', 'no-context@example.test', 'rls-user-a');
    RAISE EXCEPTION 'INSERT without tenant context unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END;
$$;

-- Tenant context supports atomic creation and the deferred owner trigger under
-- the non-owner runtime role, provided all involved tenant rows share context.
SET CONSTRAINTS ALL DEFERRED;
SELECT set_config('app.current_organization_id', 'rls-org-c', true);
INSERT INTO organizations (id, name, owner_user_id)
VALUES ('rls-org-c', 'RLS organization C', 'rls-user-b');
INSERT INTO organization_memberships (organization_id, user_id, role, joined_at)
VALUES ('rls-org-c', 'rls-user-b', 'owner', now());
SET CONSTRAINTS ALL IMMEDIATE;

-- Bootstrap caveat: the representative app_users membership policy cannot
-- create a brand-new identity before that identity has a membership. This is
-- expected to be denied and is a required design gate for invitation acceptance
-- and first-workspace creation; do not weaken the policy with USING (true).
SELECT set_config('app.current_organization_id', 'rls-org-a', true);
DO $$
BEGIN
  BEGIN
    INSERT INTO app_users (id, auth_subject, email)
    VALUES ('rls-bootstrap-user', 'rls-bootstrap-subject', 'bootstrap@example.test');
    RAISE EXCEPTION 'Bootstrap app_users INSERT unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END;
$$;

RESET ROLE;
ROLLBACK;

-- A transaction-local tenant GUC must not leak after rollback or commit.
DO $$
BEGIN
  IF coalesce(current_setting('app.current_organization_id', true), '') <> '' THEN
    RAISE EXCEPTION 'Tenant context leaked after rollback';
  END IF;
END;
$$;

BEGIN;
SELECT set_config('app.current_organization_id', 'rls-committed-context', true);
COMMIT;

DO $$
BEGIN
  IF coalesce(current_setting('app.current_organization_id', true), '') <> '' THEN
    RAISE EXCEPTION 'Tenant context leaked after commit';
  END IF;
END;
$$;
