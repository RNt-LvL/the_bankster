-- Exercise the new DELETE policies using the actual restricted runtime role.
BEGIN;

INSERT INTO app_users (id, auth_subject, email, display_name) VALUES
  ('rls-delete-owner-a', 'rls-delete:owner-a', 'owner-a@example.test', 'Owner A'),
  ('rls-delete-member-a', 'rls-delete:member-a', 'member-a@example.test', 'Member A'),
  ('rls-delete-owner-b', 'rls-delete:owner-b', 'owner-b@example.test', 'Owner B');

INSERT INTO organizations (id, name, owner_user_id) VALUES
  ('rls-delete-org-a', 'Delete Test A', 'rls-delete-owner-a'),
  ('rls-delete-org-b', 'Delete Test B', 'rls-delete-owner-b');

INSERT INTO organization_memberships (organization_id, user_id, role, joined_at) VALUES
  ('rls-delete-org-a', 'rls-delete-owner-a', 'owner', now()),
  ('rls-delete-org-a', 'rls-delete-member-a', 'viewer', now()),
  ('rls-delete-org-b', 'rls-delete-owner-b', 'owner', now());

INSERT INTO business_customers (id, organization_id, name, email, created_by_user_id) VALUES
  ('rls-delete-customer-free', 'rls-delete-org-a', 'Free Customer', 'free@example.test', 'rls-delete-member-a'),
  ('rls-delete-customer-linked', 'rls-delete-org-a', 'Linked Customer', 'linked@example.test', 'rls-delete-owner-a'),
  ('rls-delete-customer-b', 'rls-delete-org-b', 'Customer B', 'customer-b@example.test', 'rls-delete-owner-b');

INSERT INTO business_invoices (id, organization_id, customer_id, amount, currency, created_by_user_id) VALUES
  ('rls-delete-invoice', 'rls-delete-org-a', 'rls-delete-customer-linked', 1, 'TON', 'rls-delete-member-a');

INSERT INTO organization_audit_events (id, organization_id, actor_user_id, event_type, subject_type, subject_id)
VALUES ('rls-delete-audit', 'rls-delete-org-a', 'rls-delete-member-a', 'member.role_updated', 'membership', 'rls-delete-member-a');

SET LOCAL app.current_organization_id = 'rls-delete-org-a';
SET ROLE bankster_runtime;

DO $$
DECLARE
  affected pg_catalog.int8;
  remaining pg_catalog.int8;
BEGIN
  DELETE FROM business_customers WHERE id = 'rls-delete-customer-free';
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 1 THEN RAISE EXCEPTION 'Tenant-scoped customer DELETE should remove one unlinked customer'; END IF;

  DELETE FROM business_customers WHERE id = 'rls-delete-customer-b';
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 0 THEN RAISE EXCEPTION 'Cross-tenant customer DELETE unexpectedly affected a row'; END IF;

  BEGIN
    DELETE FROM business_customers WHERE id = 'rls-delete-customer-linked';
    RAISE EXCEPTION 'Customer with invoices must not be deleted';
  EXCEPTION WHEN foreign_key_violation THEN
    NULL;
  END;

  DELETE FROM organization_memberships WHERE organization_id = 'rls-delete-org-a' AND user_id = 'rls-delete-owner-a';
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 0 THEN RAISE EXCEPTION 'Tenant runtime role must not delete an owner membership'; END IF;

  DELETE FROM organization_memberships WHERE organization_id = 'rls-delete-org-b' AND user_id = 'rls-delete-owner-b';
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 0 THEN RAISE EXCEPTION 'Cross-tenant membership DELETE unexpectedly affected a row'; END IF;

  DELETE FROM organization_memberships WHERE organization_id = 'rls-delete-org-a' AND user_id = 'rls-delete-member-a';
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 1 THEN RAISE EXCEPTION 'Tenant-scoped non-owner membership DELETE should remove one row'; END IF;

  SELECT count(*) INTO remaining FROM organization_audit_events WHERE id = 'rls-delete-audit';
  IF remaining <> 1 THEN RAISE EXCEPTION 'Removing membership must preserve its audit event'; END IF;

  SELECT count(*) INTO remaining FROM business_invoices WHERE id = 'rls-delete-invoice';
  IF remaining <> 1 THEN RAISE EXCEPTION 'Removing membership must preserve invoices created by that member'; END IF;
END;
$$;

RESET ROLE;
ROLLBACK;
