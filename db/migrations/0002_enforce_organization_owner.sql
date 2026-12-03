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
  target_organization_ids TEXT[];
  expected_owner_user_id TEXT;
  owner_membership_count BIGINT;
  matching_owner_count BIGINT;
BEGIN
  IF TG_TABLE_NAME = 'organizations' THEN
    target_organization_ids := ARRAY[NEW.id];
  ELSIF TG_OP = 'DELETE' THEN
    target_organization_ids := ARRAY[OLD.organization_id];
  ELSIF TG_OP = 'UPDATE' THEN
    target_organization_ids := ARRAY[OLD.organization_id, NEW.organization_id];
  ELSE
    target_organization_ids := ARRAY[NEW.organization_id];
  END IF;

  FOREACH target_organization_id IN ARRAY target_organization_ids LOOP
    SELECT owner_user_id
      INTO expected_owner_user_id
      FROM organizations
      WHERE id = target_organization_id
      FOR UPDATE;

    -- Organization deletion (including ON DELETE CASCADE) needs no owner check.
    IF NOT FOUND THEN
      CONTINUE;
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
  END LOOP;

  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER organizations_owner_membership_consistency
AFTER INSERT OR UPDATE ON organizations
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION enforce_organization_owner_membership();

CREATE CONSTRAINT TRIGGER memberships_owner_consistency
AFTER INSERT OR UPDATE OR DELETE ON organization_memberships
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION enforce_organization_owner_membership();

COMMIT;
