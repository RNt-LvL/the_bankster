-- Verify ledger immutability and deferred database-level balancing.
BEGIN;

DO $$
DECLARE
  trigger_name TEXT;
BEGIN
  FOREACH trigger_name IN ARRAY ARRAY[
    'asset_ledger_transactions_immutable',
    'asset_ledger_entries_immutable',
    'asset_ledger_transactions_balanced',
    'asset_ledger_entries_balanced'
  ] LOOP
    IF NOT EXISTS (
      SELECT 1
        FROM pg_catalog.pg_trigger t
        JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public'
         AND t.tgname = trigger_name
         AND NOT t.tgisinternal
    ) THEN
      RAISE EXCEPTION 'Required asset ledger trigger % is missing', trigger_name;
    END IF;
  END LOOP;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_catalog.pg_trigger t
      JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public'
       AND t.tgname = 'asset_ledger_transactions_balanced'
       AND t.tgdeferrable
       AND t.tginitdeferred
  ) THEN
    RAISE EXCEPTION 'Ledger balance validation must be deferred until all entries are posted';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM pg_catalog.pg_proc p
      CROSS JOIN LATERAL pg_catalog.aclexplode(
        COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))
      ) acl
     WHERE p.oid IN (
       'public.reject_asset_ledger_mutation()'::regprocedure,
       'public.assert_asset_ledger_transaction_balanced()'::regprocedure
     )
       AND acl.grantee = 0
       AND acl.privilege_type = 'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'Trigger functions must not be directly executable by PUBLIC';
  END IF;
END;
$$;

ROLLBACK;
