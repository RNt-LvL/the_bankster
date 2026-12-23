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
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
     WHERE conrelid = 'public.asset_deposits'::regclass
       AND conname = 'asset_deposits_verified_proof_fk'
       AND contype = 'f'
       AND confdeltype = 'r'
  ) THEN
    RAISE EXCEPTION 'A credited deposit must retain its exact organization-scoped verified proof';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_indexes
     WHERE schemaname = 'public'
       AND tablename = 'asset_chain_verified_proofs'
       AND indexdef ILIKE '%UNIQUE%'
       AND indexdef ILIKE '%(network, transaction_hash, destination_address, amount_atomic)%'
  ) THEN
    RAISE EXCEPTION 'Verified proof identity must be unique per network, transaction, destination, and amount';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_indexes
     WHERE schemaname = 'public'
       AND tablename = 'asset_deposits'
       AND indexdef ILIKE '%UNIQUE%'
       AND indexdef ILIKE '%(network, transaction_hash, message_index)%'
  ) THEN
    RAISE EXCEPTION 'Deposit observations must be idempotent per network, transaction, and message index';
  END IF;

  IF position('proof.asset_code = NEW.asset_code' IN pg_catalog.pg_get_functiondef(
       'public.assert_asset_deposit_credit_has_verified_proof()'::regprocedure
     )) = 0
     OR position('proof.network = NEW.network' IN pg_catalog.pg_get_functiondef(
       'public.assert_asset_deposit_credit_has_verified_proof()'::regprocedure
     )) = 0
     OR position('proof.transaction_hash = NEW.transaction_hash' IN pg_catalog.pg_get_functiondef(
       'public.assert_asset_deposit_credit_has_verified_proof()'::regprocedure
     )) = 0
     OR position('proof.destination_address = NEW.deposit_address' IN pg_catalog.pg_get_functiondef(
       'public.assert_asset_deposit_credit_has_verified_proof()'::regprocedure
     )) = 0
     OR position('proof.amount_atomic = NEW.amount_atomic' IN pg_catalog.pg_get_functiondef(
       'public.assert_asset_deposit_credit_has_verified_proof()'::regprocedure
     )) = 0 THEN
    RAISE EXCEPTION 'Deposit credit proof guard must match exact asset, network, tx, destination, and amount';
  END IF;

  IF position('proof.transaction_hash = deposit.transaction_hash' IN pg_catalog.pg_get_functiondef(
       'public.assert_deposit_credit_has_verified_deposit()'::regprocedure
     )) = 0
     OR position('proof.destination_address = deposit.deposit_address' IN pg_catalog.pg_get_functiondef(
       'public.assert_deposit_credit_has_verified_deposit()'::regprocedure
     )) = 0
     OR position('proof.amount_atomic = deposit.amount_atomic' IN pg_catalog.pg_get_functiondef(
       'public.assert_deposit_credit_has_verified_deposit()'::regprocedure
     )) = 0 THEN
    RAISE EXCEPTION 'Ledger deposit credit guard must re-check exact transaction, destination, and amount';
  END IF;

END;
$$;

ROLLBACK;
