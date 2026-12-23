-- Remove Neon default-ACL write grants from the actual application login.
-- The login retains only the explicitly granted read-only asset-table SELECT
-- privileges; checkpoint and verified-proof records remain completely private.
-- All writes must remain behind fixed-purpose SECURITY DEFINER functions or
-- separately provisioned verifier roles.
BEGIN;

DO $migration$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'bankster_runtime_login') THEN
    EXECUTE 'REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE
      public.asset_accounts,
      public.asset_ledger_transactions,
      public.asset_ledger_entries,
      public.asset_deposits,
      public.asset_receive_addresses,
      public.asset_staking_positions,
      public.asset_chain_watch_addresses,
      public.asset_chain_observations,
      public.asset_chain_observation_checks
      FROM bankster_runtime_login';

    EXECUTE 'REVOKE ALL PRIVILEGES ON TABLE
      public.asset_chain_verified_proofs,
      public.ton_keyblock_checkpoints
      FROM bankster_runtime_login';
  END IF;
END;
$migration$;

COMMIT;
