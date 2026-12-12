-- Verify durable TON checkpoint storage is isolated behind fixed-purpose CAS functions.
BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_class
     WHERE oid = 'public.ton_keyblock_checkpoints'::regclass
       AND relrowsecurity AND relforcerowsecurity
  ) THEN RAISE EXCEPTION 'TON checkpoint table must force RLS'; END IF;

  IF pg_catalog.has_table_privilege('bankster_runtime', 'public.ton_keyblock_checkpoints', 'SELECT')
     OR pg_catalog.has_table_privilege('bankster_runtime', 'public.ton_keyblock_checkpoints', 'INSERT')
     OR pg_catalog.has_table_privilege('bankster_runtime', 'public.ton_keyblock_checkpoints', 'UPDATE')
     OR pg_catalog.has_table_privilege('bankster_rls_definer', 'public.ton_keyblock_checkpoints', 'SELECT')
     OR pg_catalog.has_table_privilege('bankster_rls_definer', 'public.ton_keyblock_checkpoints', 'UPDATE')
     OR pg_catalog.has_table_privilege('bankster_ton_verifier', 'public.ton_keyblock_checkpoints', 'SELECT')
     OR pg_catalog.has_table_privilege('bankster_ton_verifier', 'public.ton_keyblock_checkpoints', 'UPDATE') THEN
    RAISE EXCEPTION 'Application or verifier role has direct checkpoint table access';
  END IF;

  IF NOT pg_catalog.has_function_privilege('bankster_ton_verifier', 'public.load_ton_keyblock_checkpoint(text)', 'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('bankster_ton_verifier', 'public.advance_ton_keyblock_checkpoint(text,bigint,bytea,bytea,bigint,bytea,bytea)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('bankster_runtime', 'public.advance_ton_keyblock_checkpoint(text,bigint,bytea,bytea,bigint,bytea,bytea)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('bankster_rls_definer', 'public.advance_ton_keyblock_checkpoint(text,bigint,bytea,bytea,bigint,bytea,bytea)', 'EXECUTE') THEN
    RAISE EXCEPTION 'TON checkpoint function grants are incorrect';
  END IF;

  IF (SELECT rolcanlogin OR rolinherit OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication
        FROM pg_catalog.pg_roles WHERE rolname = 'bankster_ton_checkpoint_owner')
     OR (SELECT rolcanlogin OR rolinherit OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication
        FROM pg_catalog.pg_roles WHERE rolname = 'bankster_ton_verifier') THEN
    RAISE EXCEPTION 'TON checkpoint roles must remain restricted NOLOGIN roles';
  END IF;
END;
$$;

-- Provision an operator-pinned seed as the table owner, then exercise the
-- service-facing functions under the isolated verifier role.
GRANT bankster_ton_checkpoint_owner TO CURRENT_USER WITH SET TRUE, INHERIT TRUE;
SET ROLE bankster_ton_checkpoint_owner;
INSERT INTO public.ton_keyblock_checkpoints(network, masterchain_seqno, root_hash, file_hash)
VALUES ('ton-testnet', 100, pg_catalog.decode(pg_catalog.repeat('11', 32), 'hex'), pg_catalog.decode(pg_catalog.repeat('22', 32), 'hex'));
RESET ROLE;
REVOKE bankster_ton_checkpoint_owner FROM CURRENT_USER;

GRANT bankster_ton_verifier TO CURRENT_USER WITH SET TRUE, INHERIT TRUE;
SET ROLE bankster_ton_verifier;
DO $$
DECLARE loaded RECORD; advanced BOOLEAN;
BEGIN
  SELECT * INTO loaded FROM public.load_ton_keyblock_checkpoint('ton-testnet');
  IF loaded.masterchain_seqno <> 100 OR pg_catalog.encode(loaded.root_hash, 'hex') <> pg_catalog.repeat('11', 32) THEN
    RAISE EXCEPTION 'TON checkpoint load returned an unexpected seed';
  END IF;
  SELECT public.advance_ton_keyblock_checkpoint(
    'ton-testnet', 100, pg_catalog.decode(pg_catalog.repeat('11', 32), 'hex'),
    pg_catalog.decode(pg_catalog.repeat('22', 32), 'hex'), 101,
    pg_catalog.decode(pg_catalog.repeat('33', 32), 'hex'),
    pg_catalog.decode(pg_catalog.repeat('44', 32), 'hex')
  ) INTO advanced;
  IF NOT advanced THEN RAISE EXCEPTION 'Expected checkpoint CAS to advance'; END IF;

  SELECT public.advance_ton_keyblock_checkpoint(
    'ton-testnet', 100, pg_catalog.decode(pg_catalog.repeat('11', 32), 'hex'),
    pg_catalog.decode(pg_catalog.repeat('22', 32), 'hex'), 102,
    pg_catalog.decode(pg_catalog.repeat('55', 32), 'hex'),
    pg_catalog.decode(pg_catalog.repeat('66', 32), 'hex')
  ) INTO advanced;
  IF advanced THEN RAISE EXCEPTION 'Stale checkpoint CAS unexpectedly succeeded'; END IF;

  IF EXISTS (SELECT 1 FROM public.ton_keyblock_checkpoints) THEN
    RAISE EXCEPTION 'Verifier role must not query checkpoint table directly';
  END IF;
END;
$$;
RESET ROLE;
REVOKE bankster_ton_verifier FROM CURRENT_USER;

ROLLBACK;
