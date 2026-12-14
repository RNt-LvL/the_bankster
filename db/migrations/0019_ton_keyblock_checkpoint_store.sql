-- Durable, compare-and-swap TON key-block checkpoints.
-- The verifier gets EXECUTE only; a separate NOLOGIN owner holds table DML.
BEGIN;

DO $$
DECLARE r RECORD;
BEGIN
  SELECT rolcanlogin, rolinherit, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication
    INTO r FROM pg_catalog.pg_roles WHERE rolname = 'bankster_ton_checkpoint_owner';
  IF NOT FOUND THEN
    EXECUTE 'CREATE ROLE bankster_ton_checkpoint_owner NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE';
  ELSIF r.rolcanlogin OR r.rolinherit OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication THEN
    RAISE EXCEPTION 'bankster_ton_checkpoint_owner has unsafe role attributes';
  END IF;

  SELECT rolcanlogin, rolinherit, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication
    INTO r FROM pg_catalog.pg_roles WHERE rolname = 'bankster_ton_verifier';
  IF NOT FOUND THEN
    EXECUTE 'CREATE ROLE bankster_ton_verifier NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE';
  ELSIF r.rolcanlogin OR r.rolinherit OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication THEN
    RAISE EXCEPTION 'bankster_ton_verifier has unsafe role attributes';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_auth_members
     WHERE roleid IN (
       'bankster_ton_checkpoint_owner'::pg_catalog.regrole,
       'bankster_ton_verifier'::pg_catalog.regrole
     )
       AND member <> current_user::pg_catalog.regrole
  ) THEN
    RAISE EXCEPTION 'Unexpected members of TON checkpoint roles exist';
  END IF;
END;
$$;

GRANT USAGE ON SCHEMA public TO bankster_ton_checkpoint_owner, bankster_ton_verifier;
GRANT bankster_ton_checkpoint_owner TO CURRENT_USER WITH SET TRUE, INHERIT TRUE;
GRANT CREATE ON SCHEMA public TO bankster_ton_checkpoint_owner;
SET ROLE bankster_ton_checkpoint_owner;

CREATE TABLE public.ton_keyblock_checkpoints (
  network TEXT PRIMARY KEY CHECK (network IN ('ton-mainnet', 'ton-testnet')),
  workchain INTEGER NOT NULL DEFAULT -1 CHECK (workchain = -1),
  shard BIGINT NOT NULL DEFAULT -9223372036854775808 CHECK (shard = -9223372036854775808),
  masterchain_seqno BIGINT NOT NULL CHECK (masterchain_seqno > 0),
  root_hash BYTEA NOT NULL CHECK (octet_length(root_hash) = 32),
  file_hash BYTEA NOT NULL CHECK (octet_length(file_hash) = 32),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);

ALTER TABLE public.ton_keyblock_checkpoints ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ton_keyblock_checkpoints FORCE ROW LEVEL SECURITY;
CREATE POLICY ton_keyblock_checkpoints_owner_only
  ON public.ton_keyblock_checkpoints
  FOR ALL TO bankster_ton_checkpoint_owner
  USING (true) WITH CHECK (true);

CREATE OR REPLACE FUNCTION public.load_ton_keyblock_checkpoint(p_network TEXT)
RETURNS TABLE(network TEXT, workchain INTEGER, shard BIGINT, masterchain_seqno BIGINT, root_hash BYTEA, file_hash BYTEA)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = on
AS $function$
BEGIN
  IF p_network NOT IN ('ton-mainnet', 'ton-testnet') THEN
    RAISE EXCEPTION 'UNSUPPORTED_TON_NETWORK' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
    SELECT c.network, c.workchain, c.shard, c.masterchain_seqno, c.root_hash, c.file_hash
      FROM public.ton_keyblock_checkpoints AS c
     WHERE c.network = p_network;
END;
$function$;

CREATE OR REPLACE FUNCTION public.advance_ton_keyblock_checkpoint(
  p_network TEXT,
  p_expected_seqno BIGINT,
  p_expected_root_hash BYTEA,
  p_expected_file_hash BYTEA,
  p_next_seqno BIGINT,
  p_next_root_hash BYTEA,
  p_next_file_hash BYTEA
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = on
AS $function$
BEGIN
  IF p_network NOT IN ('ton-mainnet', 'ton-testnet')
     OR p_expected_seqno <= 0 OR p_next_seqno <= p_expected_seqno
     OR pg_catalog.octet_length(p_expected_root_hash) <> 32
     OR pg_catalog.octet_length(p_expected_file_hash) <> 32
     OR pg_catalog.octet_length(p_next_root_hash) <> 32
     OR pg_catalog.octet_length(p_next_file_hash) <> 32 THEN
    RAISE EXCEPTION 'INVALID_TON_CHECKPOINT_ADVANCE' USING ERRCODE = '22023';
  END IF;

  UPDATE public.ton_keyblock_checkpoints
     SET masterchain_seqno = p_next_seqno,
         root_hash = p_next_root_hash,
         file_hash = p_next_file_hash,
         updated_at = pg_catalog.now()
   WHERE network = p_network
     AND workchain = -1
     AND shard = -9223372036854775808
     AND masterchain_seqno = p_expected_seqno
     AND root_hash = p_expected_root_hash
     AND file_hash = p_expected_file_hash;
  RETURN FOUND;
END;
$function$;

REVOKE ALL ON TABLE public.ton_keyblock_checkpoints FROM PUBLIC, bankster_runtime, bankster_rls_definer, bankster_ton_verifier;
REVOKE ALL ON FUNCTION public.load_ton_keyblock_checkpoint(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.advance_ton_keyblock_checkpoint(TEXT, BIGINT, BYTEA, BYTEA, BIGINT, BYTEA, BYTEA) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.load_ton_keyblock_checkpoint(TEXT) TO bankster_ton_verifier;
GRANT EXECUTE ON FUNCTION public.advance_ton_keyblock_checkpoint(TEXT, BIGINT, BYTEA, BYTEA, BIGINT, BYTEA, BYTEA) TO bankster_ton_verifier;

RESET ROLE;
REVOKE CREATE ON SCHEMA public FROM bankster_ton_checkpoint_owner;
REVOKE bankster_ton_checkpoint_owner FROM CURRENT_USER;
COMMIT;
