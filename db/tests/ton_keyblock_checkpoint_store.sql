-- Verify checkpoint reads and trust-anchor advancement use separate capabilities.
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
     OR pg_catalog.has_table_privilege('bankster_ton_verifier', 'public.ton_keyblock_checkpoints', 'UPDATE')
     OR pg_catalog.has_table_privilege('bankster_ton_checkpoint_reader', 'public.ton_keyblock_checkpoints', 'SELECT')
     OR pg_catalog.has_table_privilege('bankster_ton_checkpoint_advancer', 'public.ton_keyblock_checkpoints', 'UPDATE') THEN
    RAISE EXCEPTION 'Application or service role has direct checkpoint table access';
  END IF;

  IF NOT pg_catalog.has_function_privilege('bankster_ton_checkpoint_reader', 'public.load_ton_keyblock_checkpoint(text)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('bankster_ton_checkpoint_reader', 'public.advance_ton_keyblock_checkpoint(text,bigint,bytea,bytea,bigint,bytea,bytea)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('bankster_ton_checkpoint_advancer', 'public.load_ton_keyblock_checkpoint(text)', 'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('bankster_ton_checkpoint_advancer', 'public.advance_ton_keyblock_checkpoint(text,bigint,bytea,bytea,bigint,bytea,bytea)', 'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('bankster_ton_verifier_login', 'public.load_ton_keyblock_checkpoint(text)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('bankster_ton_verifier_login', 'public.advance_ton_keyblock_checkpoint(text,bigint,bytea,bytea,bigint,bytea,bytea)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('bankster_ton_verifier', 'public.load_ton_keyblock_checkpoint(text)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('bankster_ton_verifier', 'public.advance_ton_keyblock_checkpoint(text,bigint,bytea,bytea,bigint,bytea,bytea)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('bankster_runtime', 'public.advance_ton_keyblock_checkpoint(text,bigint,bytea,bytea,bigint,bytea,bytea)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('bankster_rls_definer', 'public.advance_ton_keyblock_checkpoint(text,bigint,bytea,bytea,bigint,bytea,bytea)', 'EXECUTE') THEN
    RAISE EXCEPTION 'TON checkpoint reader/advancer function grants are incorrect';
  END IF;

  IF pg_catalog.pg_has_role('bankster_ton_verifier_login', 'bankster_ton_checkpoint_advancer', 'MEMBER') THEN
    RAISE EXCEPTION 'The monitor login must not inherit checkpoint advancement capability';
  END IF;

  IF (SELECT rolcanlogin OR rolinherit OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication
        FROM pg_catalog.pg_roles WHERE rolname = 'bankster_ton_checkpoint_owner')
     OR (SELECT rolcanlogin OR rolinherit OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication
        FROM pg_catalog.pg_roles WHERE rolname = 'bankster_ton_checkpoint_reader')
     OR (SELECT rolcanlogin OR rolinherit OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication
        FROM pg_catalog.pg_roles WHERE rolname = 'bankster_ton_checkpoint_advancer')
     OR (SELECT rolcanlogin OR rolinherit OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication
        FROM pg_catalog.pg_roles WHERE rolname = 'bankster_ton_verifier') THEN
    RAISE EXCEPTION 'TON checkpoint roles must remain restricted NOLOGIN roles';
  END IF;
END;
$$;

-- Provision an operator-pinned seed as the table owner, then exercise the
-- service-facing functions under their separate least-privilege roles.
GRANT bankster_ton_checkpoint_owner TO CURRENT_USER WITH SET TRUE, INHERIT TRUE;
SET ROLE bankster_ton_checkpoint_owner;
INSERT INTO public.ton_keyblock_checkpoints(network, masterchain_seqno, root_hash, file_hash)
VALUES ('ton-testnet', 100, pg_catalog.decode(pg_catalog.repeat('11', 32), 'hex'), pg_catalog.decode(pg_catalog.repeat('22', 32), 'hex'));
RESET ROLE;
REVOKE bankster_ton_checkpoint_owner FROM CURRENT_USER;

GRANT bankster_ton_checkpoint_reader TO CURRENT_USER WITH SET TRUE, INHERIT TRUE;
SET ROLE bankster_ton_checkpoint_reader;
DO $$
DECLARE loaded RECORD;
BEGIN
  SELECT * INTO loaded FROM public.load_ton_keyblock_checkpoint('ton-testnet');
  IF loaded.masterchain_seqno <> 100 OR pg_catalog.encode(loaded.root_hash, 'hex') <> pg_catalog.repeat('11', 32) THEN
    RAISE EXCEPTION 'TON checkpoint reader returned an unexpected seed';
  END IF;
END;
$$;
RESET ROLE;
REVOKE bankster_ton_checkpoint_reader FROM CURRENT_USER;

GRANT bankster_ton_checkpoint_advancer TO CURRENT_USER WITH SET TRUE, INHERIT TRUE;
SET ROLE bankster_ton_checkpoint_advancer;
DO $$
DECLARE advanced BOOLEAN;
BEGIN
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
END;
$$;
RESET ROLE;
REVOKE bankster_ton_checkpoint_advancer FROM CURRENT_USER;

ROLLBACK;
