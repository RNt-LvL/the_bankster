-- Atomic, owner-authorized transfer of an organization's ownership.
-- The application runtime can execute this fixed-purpose function but cannot
-- directly change organizations.owner_user_id or promote arbitrary memberships.

BEGIN;

GRANT UPDATE (owner_user_id, updated_at) ON public.organizations TO bankster_rls_definer;
GRANT UPDATE (role) ON public.organization_memberships TO bankster_rls_definer;

CREATE OR REPLACE FUNCTION public.transfer_organization_ownership(
  p_organization_id pg_catalog.text,
  p_actor_user_id pg_catalog.text,
  p_target_user_id pg_catalog.text
)
RETURNS pg_catalog.boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  v_owner_user_id pg_catalog.text;
  v_actor_role pg_catalog.text;
  v_target_role pg_catalog.text;
BEGIN
  IF p_organization_id IS NULL OR pg_catalog.length(p_organization_id) < 1
     OR pg_catalog.length(p_organization_id) > 128
     OR p_actor_user_id IS NULL OR p_target_user_id IS NULL
     OR p_actor_user_id = p_target_user_id THEN
    RAISE EXCEPTION 'INVALID_OWNERSHIP_TRANSFER' USING ERRCODE = '22023';
  END IF;

  -- Serialize transfers and all other owner changes for this organization.
  SELECT o.owner_user_id
    INTO v_owner_user_id
    FROM public.organizations AS o
    WHERE o.id = p_organization_id
    FOR UPDATE;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF v_owner_user_id IS DISTINCT FROM p_actor_user_id THEN
    RAISE EXCEPTION 'INSUFFICIENT_OWNERSHIP_ROLE' USING ERRCODE = '42501';
  END IF;

  SELECT m.role
    INTO v_actor_role
    FROM public.organization_memberships AS m
    WHERE m.organization_id = p_organization_id
      AND m.user_id = p_actor_user_id
    FOR UPDATE;

  IF v_actor_role IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'INSUFFICIENT_OWNERSHIP_ROLE' USING ERRCODE = '42501';
  END IF;

  SELECT m.role
    INTO v_target_role
    FROM public.organization_memberships AS m
    WHERE m.organization_id = p_organization_id
      AND m.user_id = p_target_user_id
    FOR UPDATE;

  IF v_target_role IS NULL THEN
    RETURN false;
  END IF;

  UPDATE public.organization_memberships
    SET role = 'admin'
    WHERE organization_id = p_organization_id
      AND user_id = p_actor_user_id
      AND role = 'owner';

  UPDATE public.organization_memberships
    SET role = 'owner'
    WHERE organization_id = p_organization_id
      AND user_id = p_target_user_id
      AND role = v_target_role;

  UPDATE public.organizations
    SET owner_user_id = p_target_user_id,
        updated_at = pg_catalog.now()
    WHERE id = p_organization_id
      AND owner_user_id = p_actor_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'OWNERSHIP_TRANSFER_CONFLICT' USING ERRCODE = '40001';
  END IF;

  INSERT INTO public.organization_audit_events (
    id, organization_id, actor_user_id, event_type, subject_type, subject_id, metadata
  )
  VALUES (
    pg_catalog.gen_random_uuid()::pg_catalog.text,
    p_organization_id,
    p_actor_user_id,
    'organization.ownership_transferred',
    'organization',
    p_organization_id,
    pg_catalog.jsonb_build_object(
      'previous_owner_user_id', p_actor_user_id,
      'new_owner_user_id', p_target_user_id
    )
  );

  RETURN true;
END;
$function$;

GRANT bankster_rls_definer TO CURRENT_USER WITH SET TRUE, INHERIT TRUE;
GRANT CREATE ON SCHEMA public TO bankster_rls_definer;
ALTER FUNCTION public.transfer_organization_ownership(pg_catalog.text, pg_catalog.text, pg_catalog.text)
  OWNER TO bankster_rls_definer;
REVOKE CREATE ON SCHEMA public FROM bankster_rls_definer;

REVOKE ALL ON FUNCTION public.transfer_organization_ownership(pg_catalog.text, pg_catalog.text, pg_catalog.text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.transfer_organization_ownership(pg_catalog.text, pg_catalog.text, pg_catalog.text) TO bankster_runtime;

REVOKE bankster_rls_definer FROM CURRENT_USER;

COMMIT;
