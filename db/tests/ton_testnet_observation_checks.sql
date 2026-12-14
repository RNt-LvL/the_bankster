-- Provider reconciliation is append-only, tenant-scoped evidence, never finality.
BEGIN;

INSERT INTO public.app_users (id, auth_subject)
VALUES ('test_ton_check_user', 'test:ton-check');
INSERT INTO public.organizations (id, name, owner_user_id)
VALUES ('test_ton_check_org', 'Test TON check', 'test_ton_check_user');
INSERT INTO public.organization_memberships (organization_id, user_id, role, joined_at)
VALUES ('test_ton_check_org', 'test_ton_check_user', 'owner', now());

SET LOCAL ROLE bankster_runtime;
SELECT pg_catalog.set_config('app.current_organization_id', 'test_ton_check_org', true);
SELECT public.record_ton_testnet_observations(
  'test_ton_check_org',
  '0:dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
  '[{"transactionHash":"DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD","logicalTime":"456","source":null,"destination":"0:dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd","amountNano":"2000000000","timestamp":1796800000}]'::jsonb
);
SELECT public.record_ton_testnet_observation_check(
  'test_ton_check_org',
  'DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD',
  'provider_seen'
);

DO $$
BEGIN
  IF (SELECT count(*) FROM public.asset_chain_observation_checks
       WHERE organization_id = 'test_ton_check_org'
         AND check_result = 'provider_seen') <> 1 THEN
    RAISE EXCEPTION 'Expected append-only provider check record';
  END IF;

  BEGIN
    UPDATE public.asset_chain_observation_checks
       SET check_result = 'provider_not_found'
     WHERE organization_id = 'test_ton_check_org';
    RAISE EXCEPTION 'Runtime unexpectedly updated immutable provider check';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  BEGIN
    PERFORM public.record_ton_testnet_observation_check(
      'another_org',
      'DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD',
      'provider_seen'
    );
    RAISE EXCEPTION 'Cross-tenant provider check unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END;
$$;

RESET ROLE;
ROLLBACK;
