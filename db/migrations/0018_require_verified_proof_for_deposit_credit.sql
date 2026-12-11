-- Require an independently verified TON inclusion proof before any deposit credit.
-- No runtime or existing SECURITY DEFINER role can insert proof records.
-- This migration intentionally makes deposit_credit impossible until a separately
-- reviewed verifier role and proof-ingestion path are implemented.
BEGIN;

CREATE TABLE IF NOT EXISTS public.asset_chain_verified_proofs (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  asset_code TEXT NOT NULL CHECK (asset_code = 'TON'),
  network TEXT NOT NULL CHECK (network IN ('ton-mainnet', 'ton-testnet')),
  transaction_hash TEXT NOT NULL CHECK (length(transaction_hash) BETWEEN 16 AND 128),
  logical_time TEXT NOT NULL CHECK (logical_time ~ '^[0-9]{1,24}$'),
  destination_address TEXT NOT NULL CHECK (destination_address ~ '^-?[0-9]+:[0-9a-f]{64}$'),
  amount_atomic NUMERIC(78, 0) NOT NULL CHECK (amount_atomic > 0),
  shard_block_root_hash TEXT NOT NULL CHECK (shard_block_root_hash ~ '^[0-9a-f]{64}$'),
  masterchain_root_hash TEXT NOT NULL CHECK (masterchain_root_hash ~ '^[0-9a-f]{64}$'),
  masterchain_seqno BIGINT NOT NULL CHECK (masterchain_seqno > 0),
  proof_digest TEXT NOT NULL CHECK (proof_digest ~ '^[0-9a-f]{64}$'),
  verifier_version TEXT NOT NULL CHECK (length(verifier_version) BETWEEN 1 AND 64),
  verified_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, organization_id),
  UNIQUE (network, transaction_hash, destination_address, amount_atomic)
);

ALTER TABLE public.asset_chain_verified_proofs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.asset_chain_verified_proofs FORCE ROW LEVEL SECURITY;
CREATE POLICY asset_chain_verified_proofs_org_select
  ON public.asset_chain_verified_proofs FOR SELECT TO PUBLIC
  USING (organization_id = nullif(current_setting('app.current_organization_id', true), ''));

-- Existing application and RLS-definer roles cannot manufacture proof records.
REVOKE ALL ON TABLE public.asset_chain_verified_proofs
  FROM PUBLIC, bankster_runtime, bankster_rls_definer;
GRANT SELECT ON TABLE public.asset_chain_verified_proofs TO bankster_rls_definer;
GRANT SELECT ON TABLE public.asset_deposits TO bankster_rls_definer;

CREATE OR REPLACE FUNCTION public.reject_asset_chain_verified_proof_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $function$
BEGIN
  RAISE EXCEPTION 'Verified chain proof records are immutable'
    USING ERRCODE = '55000';
END;
$function$;
REVOKE ALL ON FUNCTION public.reject_asset_chain_verified_proof_mutation() FROM PUBLIC;

CREATE TRIGGER asset_chain_verified_proofs_immutable
  BEFORE UPDATE OR DELETE ON public.asset_chain_verified_proofs
  FOR EACH ROW EXECUTE FUNCTION public.reject_asset_chain_verified_proof_mutation();

ALTER TABLE public.asset_deposits
  ADD COLUMN IF NOT EXISTS verified_proof_id TEXT;

ALTER TABLE public.asset_deposits
  DROP CONSTRAINT IF EXISTS asset_deposits_status_check;
ALTER TABLE public.asset_deposits
  ADD CONSTRAINT asset_deposits_status_check
  CHECK (status IN ('detected', 'confirming', 'confirmed', 'credited', 'rejected'));

ALTER TABLE public.asset_deposits
  DROP CONSTRAINT IF EXISTS asset_deposits_check;
ALTER TABLE public.asset_deposits
  ADD CONSTRAINT asset_deposits_credit_requires_proof_check
  CHECK (
    (status = 'credited' AND ledger_transaction_id IS NOT NULL AND verified_proof_id IS NOT NULL)
    OR
    (status <> 'credited' AND ledger_transaction_id IS NULL AND verified_proof_id IS NULL)
  );

ALTER TABLE public.asset_deposits
  ADD CONSTRAINT asset_deposits_verified_proof_fk
  FOREIGN KEY (verified_proof_id, organization_id)
  REFERENCES public.asset_chain_verified_proofs (id, organization_id)
  ON DELETE RESTRICT;

CREATE OR REPLACE FUNCTION public.assert_asset_deposit_credit_has_verified_proof()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF NEW.status = 'credited' THEN
    IF NOT EXISTS (
      SELECT 1
        FROM public.asset_chain_verified_proofs proof
       WHERE proof.id = NEW.verified_proof_id
         AND proof.organization_id = NEW.organization_id
         AND proof.asset_code = NEW.asset_code
         AND proof.network = NEW.network
         AND proof.transaction_hash = NEW.transaction_hash
         AND proof.destination_address = NEW.deposit_address
         AND proof.amount_atomic = NEW.amount_atomic
    ) THEN
      RAISE EXCEPTION 'ASSET_DEPOSIT_REQUIRES_MATCHING_VERIFIED_CHAIN_PROOF'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public.assert_asset_deposit_credit_has_verified_proof() FROM PUBLIC;

CREATE CONSTRAINT TRIGGER asset_deposits_require_verified_proof
  AFTER INSERT OR UPDATE ON public.asset_deposits
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.assert_asset_deposit_credit_has_verified_proof();

CREATE OR REPLACE FUNCTION public.assert_deposit_credit_has_verified_deposit()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF NEW.operation_type = 'deposit_credit' AND NOT EXISTS (
    SELECT 1
      FROM public.asset_deposits deposit
      JOIN public.asset_chain_verified_proofs proof
        ON proof.id = deposit.verified_proof_id
       AND proof.organization_id = deposit.organization_id
     WHERE deposit.organization_id = NEW.organization_id
       AND deposit.ledger_transaction_id = NEW.id
       AND deposit.status = 'credited'
       AND proof.asset_code = 'TON'
       AND proof.transaction_hash = deposit.transaction_hash
       AND proof.destination_address = deposit.deposit_address
       AND proof.amount_atomic = deposit.amount_atomic
       AND proof.network = deposit.network
  ) THEN
    RAISE EXCEPTION 'DEPOSIT_CREDIT_REQUIRES_VERIFIED_DEPOSIT_AND_PROOF'
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public.assert_deposit_credit_has_verified_deposit() FROM PUBLIC;

CREATE CONSTRAINT TRIGGER asset_ledger_deposit_credit_requires_proof
  AFTER INSERT OR UPDATE ON public.asset_ledger_transactions
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.assert_deposit_credit_has_verified_deposit();

COMMIT;
