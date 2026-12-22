-- Route member-role changes through a fixed-purpose definer function.
-- The runtime login must not receive direct UPDATE on membership role columns.
BEGIN;

CREATE OR REPLACE FUNCTION public.update_organization_member_role(
  p_organization_id pg_catalog.text,
  p_actor_user_id pg_catalog.text,
  p_target_user_id pg_catalog.text,
  p_new_role pg_catalog.text
)
RETURNS TABLE(
  user_id pg_catalog.text,
  role pg_catalog.text,
  joined_at pg_catalog.timestamptz,
  display_name pg_catalog.text,
  email pg_catalog.text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  v_context pg_catalog.text;
  v_actor_role pg_catalog.text;
  v_target_role pg_catalog.text;
BEGIN
  v_context := pg_catalog.current_setting('app.current_organization_id', true);
  IF p_organization_id IS NULL OR pg_catalog.length(p_organization_id) NOT BETWEEN 1 AND 128
     OR v_context IS DISTINCT FROM p_organization_id
     OR p_actor_user_id IS NULL OR p_target_user_id IS NULL
     OR p_actor_user_id = p_target_user_id
     OR p_new_role IS NULL OR p_new_role NOT IN ('admin', 'accountant', 'viewer') THEN
    RAISE EXCEPTION 'INVALID_MEMBER_ROLE_UPDATE' USING ERRCODE = '22023';
  END IF;

  SELECT m.role
    INTO v_actor_role
    FROM public.organization_memberships AS m
   WHERE m.organization_id = p_organization_id
     AND m.user_id = p_actor_user_id
   FOR UPDATE;

  IF v_actor_role IS NULL OR v_actor_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'INSUFFICIENT_MEMBER_ROLE' USING ERRCODE = '42501';
  END IF;

  SELECT m.role
    INTO v_target_role
    FROM public.organization_memberships AS m
   WHERE m.organization_id = p_organization_id
     AND m.user_id = p_target_user_id
   FOR UPDATE;

  IF v_target_role IS NULL OR v_target_role = 'owner' THEN
    RETURN;
  END IF;

  IF v_actor_role = 'admin'
     AND (v_target_role = 'admin' OR p_new_role = 'admin') THEN
    RAISE EXCEPTION 'INSUFFICIENT_MEMBER_ROLE' USING ERRCODE = '42501';
  END IF;

  UPDATE public.organization_memberships AS m
     SET role = p_new_role
   WHERE m.organization_id = p_organization_id
     AND m.user_id = p_target_user_id
     AND m.role = v_target_role;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  INSERT INTO public.organization_audit_events (
    id, organization_id, actor_user_id, event_type, subject_type, subject_id, metadata
  )
  VALUES (
    pg_catalog.gen_random_uuid()::pg_catalog.text,
    p_organization_id,
    p_actor_user_id,
    'member.role_updated',
    'membership',
    p_target_user_id,
    pg_catalog.jsonb_build_object('previous_role', v_target_role, 'new_role', p_new_role)
  );

  RETURN QUERY
  SELECT m.user_id, m.role, m.joined_at, u.display_name, u.email
    FROM public.organization_memberships AS m
    JOIN public.app_users AS u ON u.id = m.user_id
   WHERE m.organization_id = p_organization_id
     AND m.user_id = p_target_user_id;
END;
$function$;

GRANT bankster_rls_definer TO CURRENT_USER WITH SET TRUE, INHERIT TRUE;
GRANT CREATE ON SCHEMA public TO bankster_rls_definer;
ALTER FUNCTION public.update_organization_member_role(pg_catalog.text, pg_catalog.text, pg_catalog.text, pg_catalog.text)
  OWNER TO bankster_rls_definer;
REVOKE CREATE ON SCHEMA public FROM bankster_rls_definer;

REVOKE ALL ON FUNCTION public.update_organization_member_role(pg_catalog.text, pg_catalog.text, pg_catalog.text, pg_catalog.text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_organization_member_role(pg_catalog.text, pg_catalog.text, pg_catalog.text, pg_catalog.text) TO bankster_runtime;

REVOKE bankster_rls_definer FROM CURRENT_USER;
COMMIT;
