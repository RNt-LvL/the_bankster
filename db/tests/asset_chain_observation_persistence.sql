-- Verify tenant-scoped, idempotent testnet observation persistence.
BEGIN;

INSERT INTO public.app_users (id, auth_subject)
VALUES ('test_ton_observer_user', 'test:ton-observer');
INSERT INTO public.organizations (id, name, owner_user_id)
VALUES ('test_ton_observer_org', 'Test TON observer', 'test_ton_observer_user');
INSERT INTO public.organization_memberships (organization_id, user_id, role, joined_at)
VALUES ('test_ton_observer_org', 'test_ton_observer_user', 'owner', now());

SET LOCAL ROLE bankster_runtime;
SELECT pg_catalog.set_config('app.current_organization_id', 'test_ton_observer_org', true);

DO $$
DECLARE
  inserted_count INTEGER;
  visible_count BIGINT;
  test_address TEXT := '0:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  transfer_payload JSONB := pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'transactionHash', 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    'logicalTime', '123456',
    'source', '0:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    'destination', test_address,
    'amountNano', '1000000000',
    'timestamp', 1796800000
  ));
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger
     WHERE tgname = 'asset_chain_observations_immutable' AND NOT tgisinternal
  ) THEN
    RAISE EXCEPTION 'Persisted chain observations must be immutable';
  END IF;

  IF pg_catalog.has_table_privilege('bankster_runtime', 'public.asset_chain_watch_addresses', 'INSERT')
     OR pg_catalog.has_table_privilege('bankster_runtime', 'public.asset_chain_watch_addresses', 'UPDATE')
     OR pg_catalog.has_table_privilege('bankster_runtime', 'public.asset_chain_watch_addresses', 'DELETE')
     OR pg_catalog.has_table_privilege('bankster_runtime', 'public.asset_chain_observations', 'INSERT')
     OR pg_catalog.has_table_privilege('bankster_runtime', 'public.asset_chain_observations', 'UPDATE')
     OR pg_catalog.has_table_privilege('bankster_runtime', 'public.asset_chain_observations', 'DELETE') THEN
    RAISE EXCEPTION 'Runtime must not have direct write privileges on observation tables';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM pg_catalog.pg_proc p
      CROSS JOIN LATERAL pg_catalog.aclexplode(
        COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))
      ) acl
     WHERE p.oid IN (
       'public.record_ton_testnet_observations(text,text,jsonb)'::pg_catalog.regprocedure,
       'public.reject_asset_chain_observation_mutation()'::pg_catalog.regprocedure
     )
       AND acl.grantee = 0
       AND acl.privilege_type = 'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'Observation persistence function must not be executable by PUBLIC';
  END IF;

  inserted_count := public.record_ton_testnet_observations(
    'test_ton_observer_org', test_address, transfer_payload
  );
  IF inserted_count <> 1 THEN
    RAISE EXCEPTION 'Expected first observation insert to create one row, got %', inserted_count;
  END IF;

  inserted_count := public.record_ton_testnet_observations(
    'test_ton_observer_org', test_address, transfer_payload
  );
  IF inserted_count <> 0 THEN
    RAISE EXCEPTION 'Duplicate chain transaction must not be inserted again';
  END IF;

  SELECT count(*) INTO visible_count
    FROM public.asset_chain_observations
   WHERE organization_id = 'test_ton_observer_org';
  IF visible_count <> 1 THEN
    RAISE EXCEPTION 'Expected one tenant-visible observation, got %', visible_count;
  END IF;

  BEGIN
    PERFORM public.record_ton_testnet_observations(
      'another_org', test_address, transfer_payload
    );
    RAISE EXCEPTION 'Cross-tenant observation write unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  BEGIN
    INSERT INTO public.asset_chain_observations (
      id, organization_id, watch_address_id, network, transaction_hash,
      destination_address, amount_atomic
    ) VALUES (
      'direct_write', 'test_ton_observer_org', 'missing_watch', 'ton-testnet',
      'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=', test_address, 1
    );
    RAISE EXCEPTION 'Direct runtime table write unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END;
$$;

RESET ROLE;
ROLLBACK;
