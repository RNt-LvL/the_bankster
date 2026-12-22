-- Atomic, replay-safe TON testnet deposit crediting.
-- This creates a proof-writer path for isolated testing only. Mainnet credit is
-- explicitly rejected until the proof/finality pipeline has independent live
-- mainnet fixtures and a separate production rollout review.
BEGIN;

DO $roles$
DECLARE r RECORD;
BEGIN
  SELECT rolcanlogin, rolinherit, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication
    INTO r FROM pg_catalog.pg_roles WHERE rolname = 'bankster_ton_proof_owner';
  IF NOT FOUND THEN
    EXECUTE 'CREATE ROLE bankster_ton_proof_owner NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE';
  ELSIF r.rolcanlogin OR r.rolinherit OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication THEN
    RAISE EXCEPTION 'bankster_ton_proof_owner has unsafe role attributes';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_auth_members
     WHERE roleid = 'bankster_ton_proof_owner'::pg_catalog.regrole
       AND member <> current_user::pg_catalog.regrole
  ) THEN
    RAISE EXCEPTION 'Unexpected members of bankster_ton_proof_owner exist';
  END IF;
END;
$roles$;

GRANT USAGE ON SCHEMA public TO bankster_ton_proof_owner, bankster_ton_verifier;
GRANT bankster_ton_proof_owner TO CURRENT_USER WITH SET TRUE, INHERIT TRUE;
GRANT CREATE ON SCHEMA public TO bankster_ton_proof_owner;

-- FORCE RLS remains enabled. This NOLOGIN owner can only be assumed by
-- SECURITY DEFINER functions; the verifier role receives EXECUTE, not table DML.
CREATE POLICY asset_accounts_ton_proof_owner_select
  ON public.asset_accounts FOR SELECT TO bankster_ton_proof_owner USING (true);
CREATE POLICY asset_receive_addresses_ton_proof_owner_select
  ON public.asset_receive_addresses FOR SELECT TO bankster_ton_proof_owner USING (true);
CREATE POLICY asset_deposits_ton_proof_owner_all
  ON public.asset_deposits FOR ALL TO bankster_ton_proof_owner USING (true) WITH CHECK (true);
CREATE POLICY asset_chain_verified_proofs_ton_proof_owner_all
  ON public.asset_chain_verified_proofs FOR ALL TO bankster_ton_proof_owner USING (true) WITH CHECK (true);
CREATE POLICY asset_ledger_transactions_ton_proof_owner_all
  ON public.asset_ledger_transactions FOR ALL TO bankster_ton_proof_owner USING (true) WITH CHECK (true);
CREATE POLICY asset_ledger_entries_ton_proof_owner_all
  ON public.asset_ledger_entries FOR ALL TO bankster_ton_proof_owner USING (true) WITH CHECK (true);

GRANT SELECT ON public.asset_accounts, public.asset_receive_addresses TO bankster_ton_proof_owner;
GRANT SELECT, INSERT, UPDATE ON public.asset_deposits TO bankster_ton_proof_owner;
GRANT SELECT, INSERT ON public.asset_chain_verified_proofs TO bankster_ton_proof_owner;
GRANT SELECT, INSERT ON public.asset_ledger_transactions, public.asset_ledger_entries TO bankster_ton_proof_owner;

REVOKE ALL ON TABLE
  public.asset_accounts, public.asset_receive_addresses, public.asset_deposits,
  public.asset_chain_verified_proofs, public.asset_ledger_transactions, public.asset_ledger_entries
  FROM PUBLIC, bankster_runtime, bankster_rls_definer, bankster_ton_verifier;

SET ROLE bankster_ton_proof_owner;

CREATE OR REPLACE FUNCTION public.credit_verified_ton_testnet_deposit(
  p_organization_id TEXT,
  p_account_id TEXT,
  p_transaction_hash TEXT,
  p_message_index INTEGER,
  p_logical_time TEXT,
  p_destination_address TEXT,
  p_amount_atomic NUMERIC,
  p_shard_block_root_hash TEXT,
  p_masterchain_root_hash TEXT,
  p_masterchain_seqno BIGINT,
  p_proof_digest TEXT,
  p_verifier_version TEXT
)
RETURNS TABLE(deposit_id TEXT, ledger_transaction_id TEXT, credited BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = on
AS $function$
DECLARE
  v_account public.asset_accounts%ROWTYPE;
  v_suspense public.asset_accounts%ROWTYPE;
  v_deposit public.asset_deposits%ROWTYPE;
  v_proof public.asset_chain_verified_proofs%ROWTYPE;
  v_deposit_id TEXT;
  v_proof_id TEXT;
  v_ledger_id TEXT;
  v_idempotency_key TEXT;
BEGIN
  IF p_organization_id IS NULL OR pg_catalog.length(p_organization_id) NOT BETWEEN 1 AND 128
     OR p_transaction_hash IS NULL OR p_transaction_hash !~ '^[0-9a-f]{64}$'
     OR p_message_index IS NULL OR p_message_index < 0
     OR p_logical_time IS NULL OR p_logical_time !~ '^[0-9]{1,24}$'
     OR p_destination_address IS NULL OR p_destination_address !~ '^-?[0-9]+:[0-9a-f]{64}$'
     OR p_amount_atomic IS NULL OR p_amount_atomic <= 0
     OR p_amount_atomic <> pg_catalog.trunc(p_amount_atomic)
     OR p_amount_atomic >= 1e78
     OR p_shard_block_root_hash IS NULL OR p_shard_block_root_hash !~ '^[0-9a-f]{64}$'
     OR p_masterchain_root_hash IS NULL OR p_masterchain_root_hash !~ '^[0-9a-f]{64}$'
     OR p_masterchain_seqno IS NULL OR p_masterchain_seqno <= 0
     OR p_proof_digest IS NULL OR p_proof_digest !~ '^[0-9a-f]{64}$'
     OR p_verifier_version IS NULL OR pg_catalog.length(p_verifier_version) NOT BETWEEN 1 AND 64 THEN
    RAISE EXCEPTION 'INVALID_VERIFIED_TON_DEPOSIT_PROOF' USING ERRCODE = '22023';
  END IF;

  -- Testnet only: mainnet money movement remains disabled by construction.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('bankster:ton-testnet-deposit:' || p_transaction_hash || ':' || p_message_index::TEXT, 0)
  );

  SELECT * INTO v_account
    FROM public.asset_accounts
   WHERE id = p_account_id AND organization_id = p_organization_id
     AND asset_code = 'TON' AND network = 'ton-testnet' AND account_kind = 'available'
   FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'TON_TESTNET_AVAILABLE_ACCOUNT_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.asset_receive_addresses
     WHERE organization_id = p_organization_id
       AND account_id = p_account_id
       AND network = 'ton-testnet'
       AND address = p_destination_address
  ) THEN
    RAISE EXCEPTION 'TON_TESTNET_RECEIVE_ADDRESS_ACCOUNT_MISMATCH' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_suspense
    FROM public.asset_accounts
   WHERE organization_id = p_organization_id
     AND asset_code = 'TON' AND network = 'ton-testnet'
     AND account_kind = 'platform_suspense'
   ORDER BY created_at, id
   LIMIT 1
   FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'TON_TESTNET_PLATFORM_SUSPENSE_ACCOUNT_NOT_CONFIGURED' USING ERRCODE = '55000';
  END IF;

  SELECT * INTO v_deposit
    FROM public.asset_deposits
   WHERE network = 'ton-testnet'
     AND transaction_hash = p_transaction_hash
     AND message_index = p_message_index
   FOR UPDATE;

  IF NOT FOUND THEN
    v_deposit_id := pg_catalog.gen_random_uuid()::TEXT;
    INSERT INTO public.asset_deposits (
      id, organization_id, account_id, asset_code, network, deposit_address,
      transaction_hash, message_index, amount_atomic, confirmations, status
    ) VALUES (
      v_deposit_id, p_organization_id, p_account_id, 'TON', 'ton-testnet',
      p_destination_address, p_transaction_hash, p_message_index,
      p_amount_atomic, 1, 'detected'
    );
    SELECT * INTO v_deposit FROM public.asset_deposits WHERE id = v_deposit_id FOR UPDATE;
  ELSE
    v_deposit_id := v_deposit.id;
    IF v_deposit.organization_id <> p_organization_id
       OR v_deposit.account_id <> p_account_id
       OR v_deposit.asset_code <> 'TON'
       OR v_deposit.deposit_address <> p_destination_address
       OR v_deposit.amount_atomic <> p_amount_atomic THEN
      RAISE EXCEPTION 'TON_TESTNET_DEPOSIT_REPLAY_MISMATCH' USING ERRCODE = '23505';
    END IF;
    IF v_deposit.status = 'credited' THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.asset_chain_verified_proofs proof
         WHERE proof.id = v_deposit.verified_proof_id
           AND proof.organization_id = p_organization_id
           AND proof.network = 'ton-testnet'
           AND proof.transaction_hash = p_transaction_hash
           AND proof.logical_time = p_logical_time
           AND proof.destination_address = p_destination_address
           AND proof.amount_atomic = p_amount_atomic
           AND proof.shard_block_root_hash = p_shard_block_root_hash
           AND proof.masterchain_root_hash = p_masterchain_root_hash
           AND proof.masterchain_seqno = p_masterchain_seqno
           AND proof.proof_digest = p_proof_digest
           AND proof.verifier_version = p_verifier_version
      ) THEN
        RAISE EXCEPTION 'TON_TESTNET_CREDITED_PROOF_MISMATCH' USING ERRCODE = '23505';
      END IF;
      RETURN QUERY SELECT v_deposit.id, v_deposit.ledger_transaction_id, true;
      RETURN;
    END IF;
    IF v_deposit.status = 'rejected' THEN
      RAISE EXCEPTION 'TON_TESTNET_DEPOSIT_REJECTED' USING ERRCODE = '55000';
    END IF;
  END IF;

  INSERT INTO public.asset_chain_verified_proofs (
    id, organization_id, asset_code, network, transaction_hash, logical_time,
    destination_address, amount_atomic, shard_block_root_hash,
    masterchain_root_hash, masterchain_seqno, proof_digest, verifier_version
  ) VALUES (
    pg_catalog.gen_random_uuid()::TEXT, p_organization_id, 'TON', 'ton-testnet',
    p_transaction_hash, p_logical_time, p_destination_address, p_amount_atomic,
    p_shard_block_root_hash, p_masterchain_root_hash, p_masterchain_seqno,
    p_proof_digest, p_verifier_version
  )
  ON CONFLICT (network, transaction_hash, destination_address, amount_atomic) DO NOTHING;

  SELECT * INTO v_proof
    FROM public.asset_chain_verified_proofs
   WHERE network = 'ton-testnet'
     AND transaction_hash = p_transaction_hash
     AND destination_address = p_destination_address
     AND amount_atomic = p_amount_atomic;
  IF NOT FOUND OR v_proof.organization_id <> p_organization_id
     OR v_proof.logical_time <> p_logical_time
     OR v_proof.shard_block_root_hash <> p_shard_block_root_hash
     OR v_proof.masterchain_root_hash <> p_masterchain_root_hash
     OR v_proof.masterchain_seqno <> p_masterchain_seqno
     OR v_proof.proof_digest <> p_proof_digest
     OR v_proof.verifier_version <> p_verifier_version THEN
    RAISE EXCEPTION 'TON_TESTNET_VERIFIED_PROOF_CONFLICT' USING ERRCODE = '23505';
  END IF;
  v_proof_id := v_proof.id;

  v_idempotency_key := 'deposit-credit:' ||
    pg_catalog.md5('ton-testnet:' || p_transaction_hash || ':' || p_message_index::TEXT);

  SELECT id INTO v_ledger_id
    FROM public.asset_ledger_transactions
   WHERE organization_id = p_organization_id AND idempotency_key = v_idempotency_key;

  IF v_ledger_id IS NULL THEN
    v_ledger_id := pg_catalog.gen_random_uuid()::TEXT;
    INSERT INTO public.asset_ledger_transactions (
      id, organization_id, idempotency_key, operation_type, reference, metadata
    ) VALUES (
      v_ledger_id, p_organization_id, v_idempotency_key, 'deposit_credit',
      'ton-testnet:' || p_transaction_hash,
      pg_catalog.jsonb_build_object(
        'depositId', v_deposit_id,
        'proofId', v_proof_id,
        'network', 'ton-testnet',
        'transactionHash', p_transaction_hash,
        'messageIndex', p_message_index
      )
    );
    INSERT INTO public.asset_ledger_entries (
      id, organization_id, transaction_id, account_id, asset_code, network, direction, amount_atomic
    ) VALUES
      (pg_catalog.gen_random_uuid()::TEXT, p_organization_id, v_ledger_id, v_suspense.id, 'TON', 'ton-testnet', 'debit', p_amount_atomic),
      (pg_catalog.gen_random_uuid()::TEXT, p_organization_id, v_ledger_id, v_account.id, 'TON', 'ton-testnet', 'credit', p_amount_atomic);
  ELSE
    IF NOT EXISTS (
      SELECT 1 FROM public.asset_ledger_transactions
       WHERE id = v_ledger_id AND organization_id = p_organization_id
         AND operation_type = 'deposit_credit'
         AND metadata->>'depositId' = v_deposit_id
         AND metadata->>'proofId' = v_proof_id
    ) THEN
      RAISE EXCEPTION 'TON_TESTNET_DEPOSIT_IDEMPOTENCY_CONFLICT' USING ERRCODE = '23505';
    END IF;
  END IF;

  UPDATE public.asset_deposits
     SET status = 'credited',
         confirmations = GREATEST(confirmations, 1),
         ledger_transaction_id = v_ledger_id,
         verified_proof_id = v_proof_id,
         updated_at = pg_catalog.now()
   WHERE id = v_deposit_id;

  RETURN QUERY SELECT v_deposit_id, v_ledger_id, true;
END;
$function$;

REVOKE ALL ON FUNCTION public.credit_verified_ton_testnet_deposit(
  TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT, NUMERIC, TEXT, TEXT, BIGINT, TEXT, TEXT
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.credit_verified_ton_testnet_deposit(
  TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT, NUMERIC, TEXT, TEXT, BIGINT, TEXT, TEXT
) TO bankster_ton_verifier;

RESET ROLE;
REVOKE CREATE ON SCHEMA public FROM bankster_ton_proof_owner;
REVOKE bankster_ton_proof_owner FROM CURRENT_USER;
COMMIT;
