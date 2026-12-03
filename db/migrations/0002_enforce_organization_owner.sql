-- Enforce exactly one owner membership matching organizations.owner_user_id.
-- Deferred checks allow organization + owner membership to be created or transferred
-- atomically in one transaction. Run this migration after 0001_b2b_foundation.sql.

BEGIN;

CREATE OR REPLACE FUNCTION enforce_organization_owner_membership()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  target_organization_id TEXT;
  expected_owner_user_id TEXT;
  owner_membership_count INTEGER;
  matching_owner_count INTEGER;
BEGIN
  IF TG_TABLE_NAME = 'organizations' THEN
    target_organization_id := NEW.id;
  ELSIF TG_OP = 'DELETE' THEN
    target_organization_id := OLD.organization_id;
  ELSE
    target_organization_id := NEW.organization_id;
  END IF;

  SELECT owner_user_id
    INTO expected_owner_user_id
    FROM organizations
    WHERE id = target_organization_id;

  -- Organization deletion (including ON DELETE CASCADE) needs no owner check.
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT
    count(*) FILTER (WHERE role = 'owner'),
    count(*) FILTER (
      WHERE role = 'owner' AND user_id = expected_owner_user_id
    )
    INTO owner_membership_count, matching_owner_count
    FROM organization_memberships
    WHERE organization_id = target_organization_id;

  IF owner_membership_count <> 1 OR matching_owner_count <> 1 THEN
    RAISE EXCEPTION
      'Organization % must have exactly one owner membership matching owner_user_id',
      target_organization_id
      USING ERRCODE = '23514';
  END IF;

  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER organizations_owner_membership_consistency
AFTER INSERT OR UPDATE OF owner_user_id ON organizations
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION enforce_organization_owner_membership();

CREATE CONSTRAINT TRIGGER memberships_owner_consistency
AFTER INSERT OR UPDATE OR DELETE ON organization_memberships
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION enforce_organization_owner_membership();

COMMIT;
