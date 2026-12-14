-- Provider-derived observations must never be treated as finalized.
BEGIN;

INSERT INTO public.app_users (id, auth_subject)
VALUES ('test_ton_finality_user', 'test:ton-finality');
INSERT INTO public.organizations (id, name, owner_user_id)
VALUES ('test_ton_finality_org', 'Test TON finality', 'test_ton_finality_user');
INSERT INTO public.organization_memberships (organization_id, user_id, role, joined_at)
VALUES ('test_ton_finality_org', 'test_ton_finality_user', 'owner', now());

SET LOCAL ROLE bankster_runtime;
SELECT pg_catalog.set_config('app.current_organization_id', 'test_ton_finality_org', true);

DO $$
DECLARE
  test_address TEXT := '0:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc';
  saved_status TEXT;
BEGIN
  PERFORM public.record_ton_testnet_observations(
    'test_ton_finality_org',
    test_address,
    '[{"transactionHash":"CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC","logicalTime":"123","source":null,"destination":"0:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc","amountNano":"1000000000","timestamp":1796800000}]'::jsonb
  );
  SELECT finality_status INTO saved_status
    FROM public.asset_chain_observations
   WHERE organization_id = 'test_ton_finality_org'
     AND transaction_hash = 'CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC';
  IF saved_status IS DISTINCT FROM 'unverified' THEN
    RAISE EXCEPTION 'New provider observations must remain unverified';
  END IF;

  BEGIN
    UPDATE public.asset_chain_observations
       SET finality_status = 'finalized'
     WHERE organization_id = 'test_ton_finality_org'
       AND transaction_hash = 'CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC';
    RAISE EXCEPTION 'Runtime unexpectedly changed observation finality';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END;
$$;

RESET ROLE;
ROLLBACK;
