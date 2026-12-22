-- The current runtime and existing SECURITY DEFINER role must not be able
-- to create proof records or credit a deposit without an exact matching proof.
BEGIN;

DO $$
DECLARE
  proof_table_oid OID := 'public.asset_chain_verified_proofs'::regclass;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_class c
     WHERE c.oid = proof_table_oid AND c.relrowsecurity AND c.relforcerowsecurity
  ) THEN
    RAISE EXCEPTION 'Verified proof table must force row-level security';
  END IF;

  IF pg_catalog.has_table_privilege('bankster_runtime', proof_table_oid, 'INSERT')
     OR pg_catalog.has_table_privilege('bankster_runtime', proof_table_oid, 'UPDATE')
     OR pg_catalog.has_table_privilege('bankster_runtime', proof_table_oid, 'DELETE')
     OR pg_catalog.has_table_privilege('bankster_rls_definer', proof_table_oid, 'INSERT')
     OR pg_catalog.has_table_privilege('bankster_rls_definer', proof_table_oid, 'UPDATE')
     OR pg_catalog.has_table_privilege('bankster_rls_definer', proof_table_oid, 'DELETE') THEN
    RAISE EXCEPTION 'Runtime or existing RLS definer can mutate verified proof records';
  END IF;

  IF pg_catalog.has_table_privilege('bankster_runtime', 'public.asset_deposits', 'INSERT')
     OR pg_catalog.has_table_privilege('bankster_runtime', 'public.asset_deposits', 'UPDATE')
     OR pg_catalog.has_table_privilege('bankster_runtime', 'public.asset_ledger_transactions', 'INSERT')
     OR pg_catalog.has_table_privilege('bankster_runtime', 'public.asset_ledger_entries', 'INSERT') THEN
    RAISE EXCEPTION 'Runtime unexpectedly has direct asset ledger write access';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger
     WHERE tgname = 'asset_deposits_require_verified_proof'
       AND tgdeferrable AND tginitdeferred AND NOT tgisinternal
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger
     WHERE tgname = 'asset_ledger_deposit_credit_requires_proof'
       AND tgdeferrable AND tginitdeferred AND NOT tgisinternal
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger
     WHERE tgname = 'asset_chain_verified_proofs_immutable'
       AND NOT tgisinternal
  ) THEN
    RAISE EXCEPTION 'Verified-proof ledger guard triggers are missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
     WHERE conrelid = 'public.asset_deposits'::regclass
       AND conname = 'asset_deposits_credit_requires_proof_check'
  ) THEN
    RAISE EXCEPTION 'Deposit credit must require both ledger transaction and proof';
  END IF;

  IF pg_catalog.has_table_privilege('bankster_ton_verifier', 'public.asset_chain_verified_proofs', 'INSERT')
     OR pg_catalog.has_table_privilege('bankster_ton_verifier', 'public.asset_deposits', 'UPDATE')
     OR pg_catalog.has_table_privilege('bankster_ton_verifier', 'public.asset_ledger_transactions', 'INSERT')
     OR pg_catalog.has_table_privilege('bankster_ton_verifier', 'public.asset_ledger_entries', 'INSERT') THEN
    RAISE EXCEPTION 'TON verifier role must not have direct table write privileges';
  END IF;

  IF NOT pg_catalog.has_function_privilege(
    'bankster_ton_verifier',
    'public.credit_verified_ton_testnet_deposit(text,text,text,integer,text,text,numeric,text,text,bigint,text,text)',
    'EXECUTE'
  ) OR pg_catalog.has_function_privilege(
    'bankster_runtime',
    'public.credit_verified_ton_testnet_deposit(text,text,text,integer,text,text,numeric,text,text,bigint,text,text)',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'Only the dedicated TON verifier role may execute the fixed-purpose credit function';
  END IF;
END;
$$;

ROLLBACK;
