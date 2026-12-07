-- Narrow SECURITY DEFINER entry points for Telegram identity/workspace bootstrap.
-- This migration is intentionally fail-closed: the migration principal must be
-- able to create a NOLOGIN BYPASSRLS function owner, a NOLOGIN NOBYPASSRLS
-- runtime role, and transfer function ownership.
-- Do not apply to a hosted database until the read-only role preflight is reviewed.

BEGIN;

DO $$
DECLARE
  existing_role RECORD;
BEGIN
  SELECT rolcanlogin, rolinherit, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication
    INTO existing_role
    FROM pg_catalog.pg_roles
    WHERE rolname = 'bankster_rls_definer';

  IF NOT FOUND THEN
    EXECUTE 'CREATE ROLE bankster_rls_definer NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS';
  ELSIF existing_role.rolcanlogin
     OR existing_role.rolinherit
     OR existing_role.rolsuper
     OR NOT existing_role.rolbypassrls
     OR existing_role.rolcreaterole
     OR existing_role.rolcreatedb
     OR existing_role.rolreplication THEN
    RAISE EXCEPTION 'Existing bankster_rls_definer role does not match the required least-privilege attributes';
  END IF;
END;
$$;

-- A dedicated application role is separate from both the table owner and
-- the BYPASSRLS SECURITY DEFINER owner. It starts NOLOGIN; production login
-- credentials must be provisioned separately and DATABASE_URL switched only
-- after the role grants and deployment plan have been reviewed.
DO $$
DECLARE
  runtime_role RECORD;
BEGIN
  SELECT rolcanlogin, rolinherit, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication
    INTO runtime_role
    FROM pg_catalog.pg_roles
    WHERE rolname = 'bankster_runtime';

  IF NOT FOUND THEN
    EXECUTE 'CREATE ROLE bankster_runtime NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE';
  ELSIF runtime_role.rolcanlogin
     OR runtime_role.rolinherit
     OR runtime_role.rolsuper
     OR runtime_role.rolbypassrls
     OR runtime_role.rolcreaterole
     OR runtime_role.rolcreatedb
     OR runtime_role.rolreplication THEN
    RAISE EXCEPTION 'Existing bankster_runtime role does not match the required least-privilege attributes';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_auth_members AS membership
    JOIN pg_catalog.pg_roles AS granted_role ON granted_role.oid = membership.roleid
    WHERE membership.member = 'bankster_runtime'::pg_catalog.regrole
      AND (granted_role.rolsuper OR granted_role.rolbypassrls)
  ) THEN
    RAISE EXCEPTION 'bankster_runtime must not be a member of a superuser or BYPASSRLS role';
  END IF;

  IF pg_catalog.pg_has_role('bankster_runtime', 'bankster_rls_definer', 'MEMBER') THEN
    RAISE EXCEPTION 'bankster_runtime must not be a member of bankster_rls_definer';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_auth_members AS membership
    WHERE membership.member = 'bankster_runtime'::pg_catalog.regrole
  ) THEN
    RAISE EXCEPTION 'bankster_runtime must not inherit or assume any other role';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_auth_members AS membership
    WHERE membership.member = 'bankster_rls_definer'::pg_catalog.regrole
  ) THEN
    RAISE EXCEPTION 'bankster_rls_definer must not be a member of another role';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_auth_members AS membership
    WHERE membership.roleid = 'bankster_rls_definer'::pg_catalog.regrole
      AND membership.member <> current_user::pg_catalog.regrole
  ) THEN
    RAISE EXCEPTION 'Unexpected members of bankster_rls_definer exist';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_class AS relation
    JOIN pg_catalog.pg_roles AS relation_owner ON relation_owner.oid = relation.relowner
    WHERE relation_owner.rolname = 'bankster_runtime'
      AND relation.relkind IN ('r', 'p')
  ) THEN
    RAISE EXCEPTION 'bankster_runtime must not own application tables';
  END IF;
END;
$$;

GRANT USAGE ON SCHEMA public TO bankster_rls_definer;
GRANT USAGE ON SCHEMA public TO bankster_runtime;
GRANT SELECT, INSERT, UPDATE ON public.app_users TO bankster_rls_definer;
GRANT SELECT, INSERT, UPDATE ON public.organizations TO bankster_rls_definer;
GRANT SELECT, INSERT ON public.organization_memberships TO bankster_rls_definer;
GRANT SELECT, UPDATE ON public.organization_invitations TO bankster_rls_definer;
GRANT INSERT ON public.organization_audit_events TO bankster_rls_definer;

-- Runtime privileges are intentionally narrower than the function-owner
-- privileges. Identity creation and invitation acceptance go through the
-- fixed-purpose SECURITY DEFINER functions below.
GRANT SELECT ON public.app_users, public.organizations TO bankster_runtime;
GRANT SELECT ON public.organization_memberships TO bankster_runtime;
GRANT UPDATE (role) ON public.organization_memberships TO bankster_runtime;
GRANT SELECT, INSERT ON public.organization_invitations TO bankster_runtime;
GRANT UPDATE (revoked_at) ON public.organization_invitations TO bankster_runtime;
GRANT SELECT, INSERT ON public.business_customers TO bankster_runtime;
GRANT SELECT, INSERT ON public.business_invoices TO bankster_runtime;
GRANT UPDATE (status, updated_at) ON public.business_invoices TO bankster_runtime;
GRANT SELECT, INSERT ON public.organization_audit_events TO bankster_runtime;
-- Global auth tables are not tenant-scoped; grant only the CRUD operations
-- required by session validation, revocation and expiry/replay cleanup.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.telegram_auth_sessions TO bankster_runtime;
GRANT SELECT, INSERT, DELETE ON public.telegram_initdata_replays TO bankster_runtime;

-- The deferred owner invariant must see the complete organization even
-- when the triggering runtime role is subject to RLS. Keep this trigger
-- function fixed-purpose, non-dynamic and owned by the same restricted role.
CREATE OR REPLACE FUNCTION public.enforce_organization_owner_membership()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  target_organization_id pg_catalog.text;
  target_organization_ids pg_catalog.text[];
  expected_owner_user_id pg_catalog.text;
  owner_membership_count pg_catalog.int8;
  matching_owner_count pg_catalog.int8;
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
    SELECT o.owner_user_id
      INTO expected_owner_user_id
      FROM public.organizations AS o
      WHERE o.id = target_organization_id
      FOR UPDATE;

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    SELECT
      count(*) FILTER (WHERE m.role = 'owner'),
      count(*) FILTER (WHERE m.role = 'owner' AND m.user_id = expected_owner_user_id)
      INTO owner_membership_count, matching_owner_count
      FROM public.organization_memberships AS m
      WHERE m.organization_id = target_organization_id;

    IF owner_membership_count <> 1 OR matching_owner_count <> 1 THEN
      RAISE EXCEPTION
        'Organization % must have exactly one owner membership matching owner_user_id',
        target_organization_id
        USING ERRCODE = '23514';
    END IF;
  END LOOP;

  RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION public.ensure_telegram_workspace(p_telegram_user_id pg_catalog.int8)
RETURNS TABLE(user_id pg_catalog.text, organization_id pg_catalog.text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  v_auth_subject pg_catalog.text;
  v_user_id pg_catalog.text;
  v_organization_id pg_catalog.text;
  v_owner_user_id pg_catalog.text;
  v_membership_role pg_catalog.text;
BEGIN
  IF p_telegram_user_id IS NULL OR p_telegram_user_id <= 0 THEN
    RAISE EXCEPTION 'INVALID_TELEGRAM_USER_ID' USING ERRCODE = '22023';
  END IF;

  v_auth_subject := 'telegram:' || p_telegram_user_id::pg_catalog.text;

  -- Serialize every bootstrap path for this Telegram identity. This closes
  -- the no-row gap between SELECT and INSERT for concurrent first logins and
  -- concurrent invitation acceptances.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('bankster:telegram:' || p_telegram_user_id::pg_catalog.text, 0)
  );

  SELECT u.id
    INTO v_user_id
    FROM public.app_users AS u
    WHERE u.auth_subject = v_auth_subject
    FOR UPDATE;

  IF v_user_id IS NULL THEN
    INSERT INTO public.app_users (id, auth_subject)
    VALUES ('tg_' || p_telegram_user_id::pg_catalog.text, v_auth_subject)
    ON CONFLICT (id) DO UPDATE
      SET updated_at = pg_catalog.now()
      WHERE public.app_users.auth_subject = EXCLUDED.auth_subject
    RETURNING id INTO v_user_id;

    IF v_user_id IS NULL THEN
      RAISE EXCEPTION 'TELEGRAM_IDENTITY_CONFLICT' USING ERRCODE = '23505';
    END IF;
  END IF;

  -- Existing memberships are resolved only inside this fixed-purpose,
  -- non-login, BYPASSRLS function. The caller never receives other users' rows.
  SELECT m.organization_id
    INTO v_organization_id
    FROM public.organization_memberships AS m
    WHERE m.user_id = v_user_id
    ORDER BY m.joined_at DESC NULLS LAST, m.created_at DESC
    LIMIT 1;

  IF v_organization_id IS NOT NULL THEN
    PERFORM pg_catalog.set_config('app.current_organization_id', v_organization_id, true);
    RETURN QUERY SELECT v_user_id, v_organization_id;
    RETURN;
  END IF;

  v_organization_id := 'org_' || v_user_id;
  -- The deferred owner-consistency trigger runs at transaction end under the
  -- caller's role, so establish the tenant context before inserting these rows.
  PERFORM pg_catalog.set_config('app.current_organization_id', v_organization_id, true);

  INSERT INTO public.organizations (id, name, owner_user_id)
  VALUES (v_organization_id, 'My organization', v_user_id)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.organization_memberships (organization_id, user_id, role, joined_at)
  VALUES (v_organization_id, v_user_id, 'owner', pg_catalog.now())
  ON CONFLICT ON CONSTRAINT organization_memberships_pkey DO NOTHING;

  SELECT o.owner_user_id
    INTO v_owner_user_id
    FROM public.organizations AS o
    WHERE o.id = v_organization_id;

  SELECT m.role
    INTO v_membership_role
    FROM public.organization_memberships AS m
    WHERE m.organization_id = v_organization_id
      AND m.user_id = v_user_id;

  IF v_owner_user_id IS DISTINCT FROM v_user_id OR v_membership_role IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'DEFAULT_ORGANIZATION_OWNERSHIP_CONFLICT' USING ERRCODE = '23514';
  END IF;

  RETURN QUERY SELECT v_user_id, v_organization_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.list_telegram_user_organizations(p_telegram_user_id pg_catalog.int8)
RETURNS TABLE(
  organization_id pg_catalog.text,
  name pg_catalog.text,
  role pg_catalog.text,
  joined_at pg_catalog.timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
BEGIN
  IF p_telegram_user_id IS NULL OR p_telegram_user_id <= 0 THEN
    RAISE EXCEPTION 'INVALID_TELEGRAM_USER_ID' USING ERRCODE = '22023';
  END IF;

  -- Return only memberships belonging to the authenticated Telegram identity.
  -- The server must validate the signed Telegram session before calling this.
  RETURN QUERY
    SELECT o.id, o.name, m.role, m.joined_at
    FROM public.app_users AS u
    INNER JOIN public.organization_memberships AS m ON m.user_id = u.id
    INNER JOIN public.organizations AS o ON o.id = m.organization_id
    WHERE u.auth_subject = 'telegram:' || p_telegram_user_id::pg_catalog.text
    ORDER BY m.joined_at DESC NULLS LAST, o.created_at DESC;
END;
$function$;

CREATE OR REPLACE FUNCTION public.accept_organization_invitation(
  p_telegram_user_id pg_catalog.int8,
  p_token_hash pg_catalog.text
)
RETURNS TABLE(organization_id pg_catalog.text, role pg_catalog.text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  v_invitation public.organization_invitations%ROWTYPE;
  v_auth_subject pg_catalog.text;
  v_user_id pg_catalog.text;
  v_membership_user_id pg_catalog.text;
  v_updated_invitation_id pg_catalog.text;
BEGIN
  IF p_telegram_user_id IS NULL OR p_telegram_user_id <= 0 THEN
    RAISE EXCEPTION 'INVALID_TELEGRAM_USER_ID' USING ERRCODE = '22023';
  END IF;

  IF p_token_hash IS NULL OR pg_catalog.length(p_token_hash) <> 64
     OR pg_catalog.lower(p_token_hash) !~ '^[0-9a-f]{64}$' THEN
    RETURN;
  END IF;

  -- Lock and resolve the one-time token before creating or changing identity.
  SELECT i.*
    INTO v_invitation
    FROM public.organization_invitations AS i
    WHERE i.token_hash = pg_catalog.lower(p_token_hash)
      AND i.accepted_at IS NULL
      AND i.revoked_at IS NULL
      AND i.expires_at > pg_catalog.now()
    FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  -- Keep subsequent application queries and deferred checks scoped to the
  -- invitation's organization for the lifetime of the caller transaction.
  PERFORM pg_catalog.set_config('app.current_organization_id', v_invitation.organization_id, true);

  v_auth_subject := 'telegram:' || p_telegram_user_id::pg_catalog.text;

  -- Share the same identity lock as ensure_telegram_workspace so concurrent
  -- first logins and accepts for different invitations cannot race on app_users.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('bankster:telegram:' || p_telegram_user_id::pg_catalog.text, 0)
  );

  SELECT u.id
    INTO v_user_id
    FROM public.app_users AS u
    WHERE u.auth_subject = v_auth_subject
    FOR UPDATE;

  IF v_user_id IS NOT NULL THEN
    IF EXISTS (
      SELECT 1
      FROM public.organization_memberships AS m
      WHERE m.organization_id = v_invitation.organization_id
        AND m.user_id = v_user_id
    ) THEN
      RETURN;
    END IF;
  ELSE
    INSERT INTO public.app_users (id, auth_subject)
    VALUES ('tg_' || p_telegram_user_id::pg_catalog.text, v_auth_subject)
    ON CONFLICT (id) DO UPDATE
      SET updated_at = pg_catalog.now()
      WHERE public.app_users.auth_subject = EXCLUDED.auth_subject
    RETURNING id INTO v_user_id;
    IF v_user_id IS NULL THEN
      RAISE EXCEPTION 'TELEGRAM_IDENTITY_CONFLICT' USING ERRCODE = '23505';
    END IF;
  END IF;

  INSERT INTO public.organization_memberships (
    organization_id, user_id, role, invited_by_user_id, joined_at
  )
  VALUES (
    v_invitation.organization_id, v_user_id, v_invitation.role,
    v_invitation.created_by_user_id, pg_catalog.now()
  )
  ON CONFLICT ON CONSTRAINT organization_memberships_pkey DO NOTHING
  RETURNING user_id INTO v_membership_user_id;

  -- A concurrent acceptance for another invitation may have added this
  -- membership while this transaction waited. Do not consume this invitation.
  IF v_membership_user_id IS NULL THEN
    RETURN;
  END IF;

  UPDATE public.organization_invitations
    SET accepted_at = pg_catalog.now(),
        accepted_by_user_id = v_user_id
    WHERE id = v_invitation.id
      AND accepted_at IS NULL
      AND revoked_at IS NULL
      AND expires_at > pg_catalog.now()
  RETURNING id INTO v_updated_invitation_id;

  IF v_updated_invitation_id IS NULL THEN
    RAISE EXCEPTION 'INVITATION_STATE_CHANGED' USING ERRCODE = '40001';
  END IF;

  INSERT INTO public.organization_audit_events (
    id, organization_id, actor_user_id, event_type, subject_type, subject_id, metadata
  )
  VALUES (
    pg_catalog.gen_random_uuid()::pg_catalog.text,
    v_invitation.organization_id,
    v_user_id,
    'member.invitation_accepted',
    'membership',
    v_user_id,
    pg_catalog.jsonb_build_object('role', v_invitation.role)
  );

  RETURN QUERY SELECT v_invitation.organization_id, v_invitation.role;
END;
$function$;

-- Transfer ownership to the dedicated non-login role. PostgreSQL requires
-- CREATE on the target schema and both SET ROLE and inherited owner privileges
-- while changing ownership and revoking/granting function ACLs. A non-superuser
-- CREATEROLE principal receives ADMIN OPTION on roles it creates, but the
-- automatic membership deliberately has SET FALSE and INHERIT FALSE. Add a
-- temporary grant with both capabilities, perform the ownership/ACL changes,
-- then revoke only this migration principal's temporary grant.
GRANT bankster_rls_definer TO CURRENT_USER WITH SET TRUE, INHERIT TRUE;
GRANT CREATE ON SCHEMA public TO bankster_rls_definer;
ALTER FUNCTION public.enforce_organization_owner_membership() OWNER TO bankster_rls_definer;
ALTER FUNCTION public.ensure_telegram_workspace(pg_catalog.int8) OWNER TO bankster_rls_definer;
ALTER FUNCTION public.accept_organization_invitation(pg_catalog.int8, pg_catalog.text) OWNER TO bankster_rls_definer;
ALTER FUNCTION public.list_telegram_user_organizations(pg_catalog.int8) OWNER TO bankster_rls_definer;
REVOKE CREATE ON SCHEMA public FROM bankster_rls_definer;

REVOKE ALL ON FUNCTION public.enforce_organization_owner_membership() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ensure_telegram_workspace(pg_catalog.int8) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.accept_organization_invitation(pg_catalog.int8, pg_catalog.text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.list_telegram_user_organizations(pg_catalog.int8) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.ensure_telegram_workspace(pg_catalog.int8) TO bankster_runtime;
GRANT EXECUTE ON FUNCTION public.list_telegram_user_organizations(pg_catalog.int8) TO bankster_runtime;
GRANT EXECUTE ON FUNCTION public.accept_organization_invitation(pg_catalog.int8, pg_catalog.text) TO bankster_runtime;

REVOKE bankster_rls_definer FROM CURRENT_USER;
COMMIT;
