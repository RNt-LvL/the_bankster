-- Remove Neon default-ACL write grants from the actual application login.
-- The login inherits read-only SELECT from bankster_runtime; all writes must remain
-- behind fixed-purpose SECURITY DEFINER functions or separately provisioned roles.
BEGIN;

DO $migration$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'bankster_runtime_login') THEN
    EXECUTE 'REVOKE ALL PRIVILEGES ON TABLE
      public.asset_accounts,
      public.asset_ledger_transactions,
      public.asset_ledger_entries,
      public.asset_deposits,
      public.asset_receive_addresses,
      public.asset_staking_positions,
      public.asset_chain_watch_addresses,
      public.asset_chain_observations,
      public.asset_chain_observation_checks,
      public.asset_chain_verified_proofs,
      public.ton_keyblock_checkpoints
      FROM bankster_runtime_login';
  END IF;
END;
$migration$;

COMMIT;
