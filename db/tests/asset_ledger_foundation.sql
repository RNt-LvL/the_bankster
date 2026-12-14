-- Verify the asset ledger foundation is tenant-isolated and read-only.
BEGIN;

DO $$
DECLARE
  target_table TEXT;
  expected_tables TEXT[] := ARRAY[
    'asset_accounts',
    'asset_ledger_transactions',
    'asset_ledger_entries',
    'asset_deposits',
    'asset_receive_addresses',
    'asset_staking_positions'
  ];
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint c
    JOIN pg_catalog.pg_class r ON r.oid = c.conrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = r.relnamespace
    WHERE n.nspname = 'public' AND r.relname = 'asset_receive_addresses'
      AND c.contype = 'f'
      AND pg_catalog.pg_get_constraintdef(c.oid) LIKE '%(account_id, organization_id, network)%'
  ) THEN
    RAISE EXCEPTION 'Receive addresses must reference an account on the same network';
  END IF;

  FOREACH target_table IN ARRAY expected_tables LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = target_table
        AND c.relrowsecurity AND c.relforcerowsecurity
    ) THEN
      RAISE EXCEPTION 'Asset table % must have ENABLE and FORCE ROW LEVEL SECURITY', target_table;
    END IF;

    IF NOT pg_catalog.has_table_privilege('bankster_runtime', 'public.' || target_table, 'SELECT') THEN
      RAISE EXCEPTION 'Runtime must be able to read % under RLS', target_table;
    END IF;

    IF pg_catalog.has_table_privilege('bankster_runtime', 'public.' || target_table, 'INSERT')
       OR pg_catalog.has_table_privilege('bankster_runtime', 'public.' || target_table, 'UPDATE')
       OR pg_catalog.has_table_privilege('bankster_runtime', 'public.' || target_table, 'DELETE') THEN
      RAISE EXCEPTION 'Runtime must not write asset table % before reviewed posting procedures exist', target_table;
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_policies
      WHERE schemaname = 'public' AND tablename = target_table AND cmd = 'SELECT'
    ) THEN
      RAISE EXCEPTION 'Asset table % must have an organization-scoped SELECT policy', target_table;
    END IF;

    IF EXISTS (
      SELECT 1 FROM pg_catalog.pg_policies
      WHERE schemaname = 'public' AND tablename = target_table AND cmd <> 'SELECT'
    ) THEN
      RAISE EXCEPTION 'Asset table % unexpectedly has a write policy', target_table;
    END IF;
  END LOOP;
END;
$$;

ROLLBACK;
