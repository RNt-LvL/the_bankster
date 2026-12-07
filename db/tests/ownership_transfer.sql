-- Verify the fixed-purpose ownership transfer function through the restricted runtime role.
\set ON_ERROR_STOP on

BEGIN;

INSERT INTO app_users (id, auth_subject, email) VALUES
  ('transfer-owner', 'transfer:owner', 'transfer-owner@example.test'),
  ('transfer-target', 'transfer:target', 'transfer-target@example.test'),
  ('transfer-admin', 'transfer:admin', 'transfer-admin@example.test');

INSERT INTO organizations (id, name, owner_user_id)
VALUES ('transfer-org', 'Transfer Test', 'transfer-owner');

INSERT INTO organization_memberships (organization_id, user_id, role, joined_at) VALUES
  ('transfer-org', 'transfer-owner', 'owner', now()),
  ('transfer-org', 'transfer-target', 'viewer', now()),
  ('transfer-org', 'transfer-admin', 'admin', now());

SET LOCAL app.current_organization_id = 'transfer-org';
SET LOCAL ROLE bankster_runtime;

DO $$
DECLARE
  changed boolean;
BEGIN
  SELECT public.transfer_organization_ownership('transfer-org', 'transfer-owner', 'transfer-target')
    INTO changed;
  IF changed IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Expected owner transfer to succeed';
  END IF;

  BEGIN
    PERFORM public.transfer_organization_ownership('transfer-org', 'transfer-admin', 'transfer-owner');
    RAISE EXCEPTION 'Non-owner must not transfer ownership';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  BEGIN
    UPDATE public.organizations SET owner_user_id = 'transfer-admin' WHERE id = 'transfer-org';
    RAISE EXCEPTION 'Runtime role must not update organization ownership directly';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END;
$$;

RESET ROLE;

DO $$
DECLARE
  current_owner text;
  previous_owner_role text;
  new_owner_role text;
  audit_count bigint;
BEGIN
  SELECT owner_user_id INTO current_owner
    FROM organizations WHERE id = 'transfer-org';
  SELECT role INTO previous_owner_role
    FROM organization_memberships WHERE organization_id = 'transfer-org' AND user_id = 'transfer-owner';
  SELECT role INTO new_owner_role
    FROM organization_memberships WHERE organization_id = 'transfer-org' AND user_id = 'transfer-target';
  SELECT count(*) INTO audit_count
    FROM organization_audit_events
    WHERE organization_id = 'transfer-org' AND event_type = 'organization.ownership_transferred';

  IF current_owner <> 'transfer-target'
     OR previous_owner_role <> 'admin'
     OR new_owner_role <> 'owner'
     OR audit_count <> 1 THEN
    RAISE EXCEPTION 'Ownership transfer did not update owner, memberships and audit atomically';
  END IF;
END;
$$;

ROLLBACK;
