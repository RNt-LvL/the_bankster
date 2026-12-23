-- Repeatable isolated-branch test for atomic TON testnet deposit crediting.
-- Run only on project rough-smoke-39343281 / branch br-gentle-salad-bgd000mg.
-- The entire fixture and credit operation rolls back at the end.
BEGIN;

INSERT INTO public.asset_accounts (id, organization_id, owner_user_id, asset_code, network, account_kind)
VALUES
 ('acct_stage2_available_20261223','org_stage2_test_20261223','11111111-1111-4111-8111-111111111111','TON','ton-testnet','available'),
 ('acct_stage2_suspense_20261223','org_stage2_test_20261223','11111111-1111-4111-8111-111111111111','TON','ton-testnet','platform_suspense')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.asset_receive_addresses (id, organization_id, account_id, network, address)
VALUES ('recv_stage2_20261223','org_stage2_test_20261223','acct_stage2_available_20261223','ton-testnet','0:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')
ON CONFLICT (network,address) DO NOTHING;

GRANT bankster_ton_verifier TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
SET ROLE bankster_ton_verifier;

-- Repeated proof delivery returns the same deposit and ledger transaction.
SELECT * FROM public.credit_verified_ton_testnet_deposit(
 'org_stage2_test_20261223','acct_stage2_available_20261223',
 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
 0,'123456','0:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
 1000000000,'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
 12345,'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc','test-verifier-0.1.0'
);

SELECT * FROM public.credit_verified_ton_testnet_deposit(
 'org_stage2_test_20261223','acct_stage2_available_20261223',
 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
 0,'123456','0:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
 1000000000,'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
 12345,'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc','test-verifier-0.1.0'
);

DO $negative$
BEGIN
  BEGIN
    PERFORM * FROM public.credit_verified_ton_testnet_deposit(
      'org_stage2_test_20261223','acct_stage2_available_20261223',
      'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      0,'123456','0:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      2000000000,'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
      'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
      12345,'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc','test-verifier-0.1.0'
    );
    RAISE EXCEPTION 'mismatched replay unexpectedly succeeded';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;

  BEGIN
    PERFORM * FROM public.credit_verified_ton_testnet_deposit(
      'org_stage2_test_20261223','acct_stage2_available_20261223',
      'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff',
      0,'123456','0:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      1000000000,'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
      'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
      12345,'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc','test-verifier-0.1.0'
    );
    RAISE EXCEPTION 'unregistered destination unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    PERFORM * FROM public.credit_verified_ton_testnet_deposit(
      'org_stage2_test_20261223','acct_stage2_available_20261223',
      '9999999999999999999999999999999999999999999999999999999999999999',
      0,'123456','0:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      1.5,'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
      'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
      12345,'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc','test-verifier-0.1.0'
    );
    RAISE EXCEPTION 'fractional atomic amount unexpectedly succeeded';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
END;
$negative$;

RESET ROLE;

DO $assertions$
DECLARE
  v_deposit_count BIGINT;
  v_ledger_id TEXT;
  v_proof_id TEXT;
  v_status TEXT;
  v_debits NUMERIC;
  v_credits NUMERIC;
  v_entry_count BIGINT;
BEGIN
  SELECT count(*), max(ledger_transaction_id)
    INTO v_deposit_count, v_ledger_id
    FROM public.asset_deposits
   WHERE network = 'ton-testnet'
     AND transaction_hash = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
     AND message_index = 0;
  IF v_deposit_count <> 1 OR v_ledger_id IS NULL THEN
    RAISE EXCEPTION 'deposit replay did not remain unique';
  END IF;

  SELECT status, verified_proof_id INTO v_status, v_proof_id
    FROM public.asset_deposits WHERE ledger_transaction_id = v_ledger_id;
  IF v_status <> 'credited' OR v_proof_id IS NULL THEN
    RAISE EXCEPTION 'deposit is not credited with an immutable verified proof';
  END IF;

  SELECT sum(amount_atomic) FILTER (WHERE direction = 'debit'),
         sum(amount_atomic) FILTER (WHERE direction = 'credit'),
         count(*)
    INTO v_debits, v_credits, v_entry_count
    FROM public.asset_ledger_entries WHERE transaction_id = v_ledger_id;
  IF v_debits <> 1000000000 OR v_credits <> 1000000000 OR v_entry_count <> 2 THEN
    RAISE EXCEPTION 'ledger posting is not exactly balanced';
  END IF;

  IF pg_catalog.has_table_privilege('bankster_ton_verifier','public.asset_chain_verified_proofs','INSERT')
     OR pg_catalog.has_table_privilege('bankster_ton_verifier','public.asset_ledger_transactions','INSERT')
     OR pg_catalog.has_table_privilege('bankster_ton_verifier','public.asset_ledger_entries','INSERT')
     OR pg_catalog.has_table_privilege('bankster_ton_verifier','public.asset_deposits','UPDATE') THEN
    RAISE EXCEPTION 'verifier role has direct table write privileges';
  END IF;
  IF NOT pg_catalog.has_function_privilege(
    'bankster_ton_verifier',
    'public.credit_verified_ton_testnet_deposit(text,text,text,integer,text,text,numeric,text,text,bigint,text,text)',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'verifier role cannot call the fixed-purpose credit function';
  END IF;
END;
$assertions$;

REVOKE bankster_ton_verifier FROM CURRENT_USER;
ROLLBACK;
