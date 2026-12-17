-- Split read-only checkpoint monitoring from checkpoint advancement.
-- The live monitor must not be able to move the trust anchor. A separate
-- operator-controlled advancer role is intentionally left without login members.
BEGIN;

DO $$
DECLARE r RECORD;
BEGIN
  SELECT rolcanlogin, rolinherit, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication
    INTO r FROM pg_catalog.pg_roles WHERE rolname = 'bankster_ton_checkpoint_reader';
  IF NOT FOUND THEN
    EXECUTE 'CREATE ROLE bankster_ton_checkpoint_reader NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION';
  ELSIF r.rolcanlogin OR r.rolinherit OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication THEN
    RAISE EXCEPTION 'bankster_ton_checkpoint_reader has unsafe role attributes';
  END IF;

  SELECT rolcanlogin, rolinherit, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication
    INTO r FROM pg_catalog.pg_roles WHERE rolname = 'bankster_ton_checkpoint_advancer';
  IF NOT FOUND THEN
    EXECUTE 'CREATE ROLE bankster_ton_checkpoint_advancer NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION';
  ELSIF r.rolcanlogin OR r.rolinherit OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication THEN
    RAISE EXCEPTION 'bankster_ton_checkpoint_advancer has unsafe role attributes';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'bankster_ton_verifier_login') THEN
    RAISE EXCEPTION 'bankster_ton_verifier_login must exist before checkpoint role split';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_auth_members
     WHERE roleid = 'bankster_ton_checkpoint_advancer'::pg_catalog.regrole
       AND member <> current_user::pg_catalog.regrole
  ) THEN
    RAISE EXCEPTION 'Unexpected login/member already has checkpoint advancer capability';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_auth_members
     WHERE roleid = 'bankster_ton_checkpoint_reader'::pg_catalog.regrole
       AND member NOT IN (
         current_user::pg_catalog.regrole,
         'bankster_ton_verifier_login'::pg_catalog.regrole
       )
  ) THEN
    RAISE EXCEPTION 'Unexpected member of the checkpoint reader role';
  END IF;
END;
$$;

GRANT USAGE ON SCHEMA public TO bankster_ton_checkpoint_reader, bankster_ton_checkpoint_advancer;

-- Function ACLs are owned by the checkpoint owner, so change them under that
-- role rather than relying on migration-owner superuser-like capabilities.
GRANT bankster_ton_checkpoint_owner TO CURRENT_USER WITH SET TRUE, INHERIT TRUE;
SET ROLE bankster_ton_checkpoint_owner;
REVOKE ALL ON FUNCTION public.load_ton_keyblock_checkpoint(TEXT) FROM PUBLIC, bankster_ton_verifier;
REVOKE ALL ON FUNCTION public.advance_ton_keyblock_checkpoint(TEXT, BIGINT, BYTEA, BYTEA, BIGINT, BYTEA, BYTEA)
  FROM PUBLIC, bankster_ton_verifier;
GRANT EXECUTE ON FUNCTION public.load_ton_keyblock_checkpoint(TEXT) TO bankster_ton_checkpoint_reader;
GRANT EXECUTE ON FUNCTION public.advance_ton_keyblock_checkpoint(TEXT, BIGINT, BYTEA, BYTEA, BIGINT, BYTEA, BYTEA)
  TO bankster_ton_checkpoint_advancer;
RESET ROLE;
REVOKE bankster_ton_checkpoint_owner FROM CURRENT_USER;

GRANT bankster_ton_checkpoint_reader TO CURRENT_USER WITH SET TRUE, INHERIT TRUE;
GRANT bankster_ton_checkpoint_advancer TO CURRENT_USER WITH SET TRUE, INHERIT TRUE;

-- Existing TON monitor credential is read-only from this point forward.
REVOKE bankster_ton_verifier FROM bankster_ton_verifier_login;
GRANT bankster_ton_checkpoint_reader TO bankster_ton_verifier_login;

-- Do not leave the migration role as an advancer.
REVOKE bankster_ton_checkpoint_reader FROM CURRENT_USER;
REVOKE bankster_ton_checkpoint_advancer FROM CURRENT_USER;

COMMIT;
