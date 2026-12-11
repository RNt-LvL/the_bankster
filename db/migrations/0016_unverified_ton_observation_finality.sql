-- Keep provider observations explicitly unverified until a trusted TON proof/finality verifier exists.
-- This migration intentionally offers no path to mark an observation finalized.
BEGIN;

ALTER TABLE public.asset_chain_observations
  ADD COLUMN IF NOT EXISTS finality_status TEXT NOT NULL DEFAULT 'unverified';

ALTER TABLE public.asset_chain_observations
  DROP CONSTRAINT IF EXISTS asset_chain_observations_finality_status_check;
ALTER TABLE public.asset_chain_observations
  ADD CONSTRAINT asset_chain_observations_finality_status_check
  CHECK (finality_status = 'unverified');

COMMIT;
