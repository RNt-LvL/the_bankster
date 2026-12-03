-- PostgreSQL integration checks for the B2B tenant and owner invariants.
-- Run after both migrations against a disposable PostgreSQL database.

\set ON_ERROR_STOP on

INSERT INTO app_users (id, auth_subject, email) VALUES
  ('test-owner-a', 'test-subject-a', 'owner-a@example.test'),
  ('test-owner-b', 'test-subject-b', 'owner-b@example.test'),
  ('test-member', 'test-subject-member', 'member@example.test');

BEGIN;
INSERT INTO organizations (id, name, owner_user_id)
VALUES ('test-org', 'Test organization', 'test-owner-a');
INSERT INTO organization_memberships (organization_id, user_id, role, joined_at)
VALUES ('test-org', 'test-owner-a', 'owner', now());
COMMIT;

-- A second owner must be rejected when deferred constraints are checked.
BEGIN;
INSERT INTO organization_memberships (organization_id, user_id, role, joined_at)
VALUES ('test-org', 'test-owner-b', 'owner', now());
DO $$$
BEGIN
  BEGIN
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'Expected duplicate owner membership to be rejected';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
END;
$$;
ROLLBACK;

-- Removing the only owner must also be rejected.
BEGIN;
DELETE FROM organization_memberships
WHERE organization_id = 'test-org' AND user_id = 'test-owner-a';
DO $$$
BEGIN
  BEGIN
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'Expected removal of the only owner to be rejected';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
END;
$$;
ROLLBACK;

-- Ownership can be transferred atomically by updating both sides in one transaction.
BEGIN;
UPDATE organizations SET owner_user_id = 'test-owner-b' WHERE id = 'test-org';
UPDATE organization_memberships
SET role = 'viewer'
WHERE organization_id = 'test-org' AND user_id = 'test-owner-a';
INSERT INTO organization_memberships (organization_id, user_id, role, joined_at)
VALUES ('test-org', 'test-owner-b', 'owner', now());
SET CONSTRAINTS ALL IMMEDIATE;
COMMIT;

-- Cross-organization customer/invoice references are prevented by composite FKs.
BEGIN;
INSERT INTO organizations (id, name, owner_user_id)
VALUES ('test-org-2', 'Second organization', 'test-owner-a');
INSERT INTO organization_memberships (organization_id, user_id, role, joined_at)
VALUES ('test-org-2', 'test-owner-a', 'owner', now());
INSERT INTO business_customers (id, organization_id, name, email, created_by_user_id)
VALUES ('customer-2', 'test-org-2', 'Second customer', 'customer@example.test', 'test-owner-a');
DO $$
BEGIN
  BEGIN
    INSERT INTO business_invoices (id, organization_id, customer_id, amount, currency, created_by_user_id)
    VALUES ('invoice-cross-tenant', 'test-org', 'customer-2', 10, 'TON', 'test-owner-b');
    RAISE EXCEPTION 'Expected cross-organization invoice reference to be rejected';
  EXCEPTION WHEN foreign_key_violation THEN
    NULL;
  END;
END;
$$;
ROLLBACK;

-- Clean up the committed fixture rows.
DELETE FROM organizations WHERE id = 'test-org';
DELETE FROM app_users WHERE id IN ('test-owner-a', 'test-owner-b', 'test-member');
