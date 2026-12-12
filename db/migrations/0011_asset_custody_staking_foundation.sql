-- THE BANKSTER asset ledger, deposit observation and staking foundation.
-- This migration creates schema only. It does NOT create wallets, hold keys,
-- credit customer balances, accept deposits, or activate staking.
-- Runtime receives read-only access under tenant RLS; write paths are intentionally absent.

BEGIN;

CREATE TABLE IF NOT EXISTS public.asset_accounts (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  owner_user_id TEXT NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
  asset_code TEXT NOT NULL CHECK (asset_code IN ('TON', 'USDT')),
  network TEXT NOT NULL CHECK (network IN ('ton-mainnet', 'ton-testnet')),
  account_kind TEXT NOT NULL CHECK (account_kind IN (
    'available', 'locked_staking', 'pending_deposit', 'platform_suspense'
  )),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, organization_id),
  UNIQUE (id, organization_id, network),
  UNIQUE (id, organization_id, asset_code, network)
);

CREATE INDEX IF NOT EXISTS asset_accounts_owner_idx
  ON public.asset_accounts (organization_id, owner_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.asset_ledger_transactions (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  idempotency_key TEXT NOT NULL CHECK (length(idempotency_key) BETWEEN 8 AND 160),
  operation_type TEXT NOT NULL CHECK (operation_type IN (
    'deposit_credit', 'withdrawal_debit', 'internal_transfer',
    'staking_lock', 'staking_unlock', 'staking_reward', 'reversal'
  )),
  reference TEXT CHECK (reference IS NULL OR length(reference) <= 256),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(metadata) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, idempotency_key),
  UNIQUE (id, organization_id)
);

CREATE INDEX IF NOT EXISTS asset_ledger_transactions_org_created_idx
  ON public.asset_ledger_transactions (organization_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.asset_ledger_entries (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  transaction_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  asset_code TEXT NOT NULL CHECK (asset_code IN ('TON', 'USDT')),
  network TEXT NOT NULL CHECK (network IN ('ton-mainnet', 'ton-testnet')),
  direction TEXT NOT NULL CHECK (direction IN ('debit', 'credit')),
  amount_atomic NUMERIC(78, 0) NOT NULL CHECK (amount_atomic > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (transaction_id, organization_id)
    REFERENCES public.asset_ledger_transactions (id, organization_id) ON DELETE RESTRICT,
  FOREIGN KEY (account_id, organization_id, asset_code, network)
    REFERENCES public.asset_accounts (id, organization_id, asset_code, network) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS asset_ledger_entries_transaction_idx
  ON public.asset_ledger_entries (organization_id, transaction_id);
CREATE INDEX IF NOT EXISTS asset_ledger_entries_account_idx
  ON public.asset_ledger_entries (organization_id, account_id, created_at DESC);

-- Deposits are observations of public-chain events. A detected transfer is NOT
-- a customer balance until a separately authorized, balanced ledger posting exists.
CREATE TABLE IF NOT EXISTS public.asset_deposits (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  account_id TEXT NOT NULL,
  asset_code TEXT NOT NULL CHECK (asset_code IN ('TON', 'USDT')),
  network TEXT NOT NULL CHECK (network IN ('ton-mainnet', 'ton-testnet')),
  deposit_address TEXT NOT NULL CHECK (length(deposit_address) BETWEEN 20 AND 128),
  transaction_hash TEXT NOT NULL CHECK (length(transaction_hash) BETWEEN 32 AND 128),
  message_index INTEGER NOT NULL DEFAULT 0 CHECK (message_index >= 0),
  amount_atomic NUMERIC(78, 0) NOT NULL CHECK (amount_atomic > 0),
  confirmations INTEGER NOT NULL DEFAULT 0 CHECK (confirmations >= 0),
  status TEXT NOT NULL DEFAULT 'detected' CHECK (status IN (
    'detected', 'confirming', 'confirmed', 'credited', 'rejected'
  )),
  ledger_transaction_id TEXT,
  observed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (account_id, organization_id, asset_code, network)
    REFERENCES public.asset_accounts (id, organization_id, asset_code, network) ON DELETE RESTRICT,
  FOREIGN KEY (ledger_transaction_id, organization_id)
    REFERENCES public.asset_ledger_transactions (id, organization_id) ON DELETE RESTRICT,
  UNIQUE (network, transaction_hash, message_index),
  CHECK ((status = 'credited') = (ledger_transaction_id IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS asset_deposits_account_idx
  ON public.asset_deposits (organization_id, account_id, observed_at DESC);

-- Public receive addresses only. No private keys, seed phrases or signing material
-- are stored in this database. Address generation/assignment is not implemented here.
CREATE TABLE IF NOT EXISTS public.asset_receive_addresses (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  account_id TEXT NOT NULL,
  network TEXT NOT NULL CHECK (network IN ('ton-mainnet', 'ton-testnet')),
  address TEXT NOT NULL CHECK (length(address) BETWEEN 20 AND 128),
  derivation_reference TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (network, address),
  FOREIGN KEY (account_id, organization_id, network)
    REFERENCES public.asset_accounts (id, organization_id, network) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS public.asset_staking_positions (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  account_id TEXT NOT NULL,
  asset_code TEXT NOT NULL CHECK (asset_code IN ('TON', 'USDT')),
  network TEXT NOT NULL CHECK (network IN ('ton-mainnet', 'ton-testnet')),
  principal_atomic NUMERIC(78, 0) NOT NULL CHECK (principal_atomic > 0),
  reward_atomic NUMERIC(78, 0) NOT NULL DEFAULT 0 CHECK (reward_atomic >= 0),
  status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN (
    'planned', 'active', 'unbonding', 'completed', 'cancelled'
  )),
  starts_at TIMESTAMPTZ,
  unbonding_ends_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (account_id, organization_id, asset_code, network)
    REFERENCES public.asset_accounts (id, organization_id, asset_code, network) ON DELETE RESTRICT,
  CHECK (status NOT IN ('active', 'unbonding', 'completed') OR starts_at IS NOT NULL),
  CHECK (status <> 'unbonding' OR unbonding_ends_at IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS asset_staking_positions_account_idx
  ON public.asset_staking_positions (organization_id, account_id, created_at DESC);

-- Fail closed: these tables are readable only within the selected organization.
-- There are deliberately no INSERT/UPDATE/DELETE policies for application users.
DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'asset_accounts',
    'asset_ledger_transactions',
    'asset_ledger_entries',
    'asset_deposits',
    'asset_receive_addresses',
    'asset_staking_positions'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO PUBLIC USING (organization_id = nullif(current_setting(''app.current_organization_id'', true), ''''))',
      table_name || '_org_select',
      table_name
    );
  END LOOP;
END;
$$;

GRANT SELECT ON
  public.asset_accounts,
  public.asset_ledger_transactions,
  public.asset_ledger_entries,
  public.asset_deposits,
  public.asset_receive_addresses,
  public.asset_staking_positions
TO bankster_runtime;

COMMIT;
