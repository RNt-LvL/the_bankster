-- Exercise unique deposit/proof/idempotency keys and the complete proof-gated
-- double-entry credit invariant using synthetic rows in a disposable CI DB.
-- This test does not grant application roles any write capability.
BEGIN;

INSERT INTO public.app_users (id, auth_subject)
VALUES ('test_deposit_idempotency_user', 'test:deposit-idempotency');
INSERT INTO public.organizations (id, name, owner_user_id)
VALUES ('test_deposit_idempotency_org', 'Deposit idempotency test', 'test_deposit_idempotency_user');
INSERT INTO public.organization_memberships (organization_id, user_id, role, joined_at)
VALUES ('test_deposit_idempotency_org', 'test_deposit_idempotency_user', 'owner', now());

INSERT INTO public.asset_accounts (
  id, organization_id, owner_user_id, asset_code, network, account_kind
) VALUES
  ('test_deposit_suspense', 'test_deposit_idempotency_org', 'test_deposit_idempotency_user', 'TON', 'ton-testnet', 'platform_suspense'),
  ('test_deposit_available', 'test_deposit_idempotency_org', 'test_deposit_idempotency_user', 'TON', 'ton-testnet', 'available');

INSERT INTO public.asset_chain_verified_proofs (
  id, organization_id, asset_code, network, transaction_hash, logical_time,
  destination_address, amount_atomic, shard_block_root_hash,
  masterchain_root_hash, masterchain_seqno, proof_digest, verifier_version
) VALUES (
  'test_deposit_proof_1', 'test_deposit_idempotency_org', 'TON', 'ton-testnet',
  pg_catalog.repeat('a', 64), '123456789',
  '0:' || pg_catalog.repeat('b', 64), 1000000000,
  pg_catalog.repeat('c', 64), pg_catalog.repeat('d', 64), 58834989,
  pg_catalog.repeat('e', 64), 'ci-synthetic-fixture'
);

INSERT INTO public.asset_ledger_transactions (
  id, organization_id, idempotency_key, operation_type, reference
) VALUES (
  'test_deposit_ledger_1', 'test_deposit_idempotency_org',
  'deposit-credit:ton-testnet:' || pg_catalog.repeat('a', 64),
  'deposit_credit', pg_catalog.repeat('a', 64)
);

INSERT INTO public.asset_ledger_entries (
  id, organization_id, transaction_id, account_id, asset_code, network, direction, amount_atomic
) VALUES
  ('test_deposit_entry_debit', 'test_deposit_idempotency_org', 'test_deposit_ledger_1',
   'test_deposit_suspense', 'TON', 'ton-testnet', 'debit', 1000000000),
  ('test_deposit_entry_credit', 'test_deposit_idempotency_org', 'test_deposit_ledger_1',
   'test_deposit_available', 'TON', 'ton-testnet', 'credit', 1000000000);

INSERT INTO public.asset_deposits (
  id, organization_id, account_id, asset_code, network, deposit_address,
  transaction_hash, message_index, amount_atomic, status, ledger_transaction_id, verified_proof_id
) VALUES (
  'test_deposit_record_1', 'test_deposit_idempotency_org', 'test_deposit_available',
  'TON', 'ton-testnet', '0:' || pg_catalog.repeat('b', 64),
  pg_catalog.repeat('a', 64), 0, 1000000000, 'credited',
  'test_deposit_ledger_1', 'test_deposit_proof_1'
);

DO $$
BEGIN
  BEGIN
    INSERT INTO public.asset_deposits (
      id, organization_id, account_id, asset_code, network, deposit_address,
      transaction_hash, message_index, amount_atomic
    ) VALUES (
      'test_deposit_record_duplicate', 'test_deposit_idempotency_org', 'test_deposit_available',
      'TON', 'ton-testnet', '0:' || pg_catalog.repeat('b', 64),
      pg_catalog.repeat('a', 64), 0, 1000000000
    );
    RAISE EXCEPTION 'Duplicate on-chain deposit identity unexpectedly succeeded';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;

  BEGIN
    INSERT INTO public.asset_chain_verified_proofs (
      id, organization_id, asset_code, network, transaction_hash, logical_time,
      destination_address, amount_atomic, shard_block_root_hash,
      masterchain_root_hash, masterchain_seqno, proof_digest, verifier_version
    ) VALUES (
      'test_deposit_proof_duplicate', 'test_deposit_idempotency_org', 'TON', 'ton-testnet',
      pg_catalog.repeat('a', 64), '123456789',
      '0:' || pg_catalog.repeat('b', 64), 1000000000,
      pg_catalog.repeat('c', 64), pg_catalog.repeat('d', 64), 58834989,
      pg_catalog.repeat('f', 64), 'ci-synthetic-fixture'
    );
    RAISE EXCEPTION 'Duplicate verified-proof identity unexpectedly succeeded';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;

  BEGIN
    INSERT INTO public.asset_ledger_transactions (
      id, organization_id, idempotency_key, operation_type, reference
    ) VALUES (
      'test_deposit_ledger_duplicate', 'test_deposit_idempotency_org',
      'deposit-credit:ton-testnet:' || pg_catalog.repeat('a', 64),
      'deposit_credit', pg_catalog.repeat('a', 64)
    );
    RAISE EXCEPTION 'Duplicate ledger idempotency key unexpectedly succeeded';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;
END;
$$;

-- Force deferred guards now, so a mismatch cannot hide until outside this test.
SET CONSTRAINTS ALL IMMEDIATE;

DO $$
BEGIN
  IF (SELECT count(*) FROM public.asset_deposits
       WHERE organization_id = 'test_deposit_idempotency_org') <> 1 THEN
    RAISE EXCEPTION 'Expected exactly one deposit for the on-chain event';
  END IF;
  IF (SELECT count(*) FROM public.asset_chain_verified_proofs
       WHERE organization_id = 'test_deposit_idempotency_org') <> 1 THEN
    RAISE EXCEPTION 'Expected exactly one proof for the on-chain event';
  END IF;
  IF (SELECT count(*) FROM public.asset_ledger_transactions
       WHERE organization_id = 'test_deposit_idempotency_org') <> 1 THEN
    RAISE EXCEPTION 'Expected exactly one ledger transaction for the idempotency key';
  END IF;
  IF (SELECT count(*) FROM public.asset_ledger_entries
       WHERE transaction_id = 'test_deposit_ledger_1') <> 2 THEN
    RAISE EXCEPTION 'Expected one balanced double-entry posting';
  END IF;
END;
$$;

ROLLBACK;
