-- The deployed login may receive SELECT directly or through its runtime role, but must have no direct DML on asset tables.
BEGIN;

DO $test$
DECLARE
  target_table TEXT;
  privilege_name TEXT;
  read_only_tables TEXT[] := ARRAY[
    'asset_accounts',
    'asset_ledger_transactions',
    'asset_ledger_entries',
    'asset_deposits',
    'asset_receive_addresses',
    'asset_staking_positions',
    'asset_chain_watch_addresses',
    'asset_chain_observations',
    'asset_chain_observation_checks'
  ];
  write_privileges TEXT[] := ARRAY['INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'];
BEGIN
  FOREACH target_table IN ARRAY read_only_tables LOOP
    FOREACH privilege_name IN ARRAY write_privileges LOOP
      IF pg_catalog.has_table_privilege('bankster_runtime', 'public.' || target_table, privilege_name) THEN
        RAISE EXCEPTION 'bankster_runtime unexpectedly has % on %', privilege_name, target_table;
      END IF;
    END LOOP;
    IF pg_catalog.to_regrole('bankster_runtime_login') IS NOT NULL THEN
      FOREACH privilege_name IN ARRAY write_privileges LOOP
        IF pg_catalog.has_table_privilege('bankster_runtime_login', 'public.' || target_table, privilege_name) THEN
          RAISE EXCEPTION 'bankster_runtime_login unexpectedly has % on %', privilege_name, target_table;
        END IF;
      END LOOP;
      IF NOT pg_catalog.has_table_privilege('bankster_runtime_login', 'public.' || target_table, 'SELECT') THEN
        RAISE EXCEPTION 'bankster_runtime_login lost read-only SELECT on %', target_table;
      END IF;
    END IF;
  END LOOP;

  IF pg_catalog.has_table_privilege('bankster_runtime', 'public.ton_keyblock_checkpoints', 'SELECT') THEN
    RAISE EXCEPTION 'bankster_runtime unexpectedly has SELECT on TON checkpoint table';
  END IF;
  IF pg_catalog.to_regrole('bankster_runtime_login') IS NOT NULL
     AND pg_catalog.has_table_privilege('bankster_runtime_login', 'public.ton_keyblock_checkpoints', 'SELECT') THEN
    RAISE EXCEPTION 'bankster_runtime_login unexpectedly has SELECT on TON checkpoint table';
  END IF;
  IF pg_catalog.has_table_privilege('bankster_runtime', 'public.asset_chain_verified_proofs', 'SELECT')
     OR (pg_catalog.to_regrole('bankster_runtime_login') IS NOT NULL
         AND pg_catalog.has_table_privilege('bankster_runtime_login', 'public.asset_chain_verified_proofs', 'SELECT')) THEN
    RAISE EXCEPTION 'Runtime must not read verifier proof records';
  END IF;

  FOREACH privilege_name IN ARRAY write_privileges LOOP
    IF pg_catalog.has_table_privilege('bankster_runtime', 'public.ton_keyblock_checkpoints', privilege_name) THEN
      RAISE EXCEPTION 'bankster_runtime unexpectedly has % on TON checkpoint table', privilege_name;
    END IF;
    IF pg_catalog.to_regrole('bankster_runtime_login') IS NOT NULL
       AND pg_catalog.has_table_privilege('bankster_runtime_login', 'public.ton_keyblock_checkpoints', privilege_name) THEN
      RAISE EXCEPTION 'bankster_runtime_login unexpectedly has % on TON checkpoint table', privilege_name;
    END IF;
  END LOOP;
END;
$test$;

ROLLBACK;
