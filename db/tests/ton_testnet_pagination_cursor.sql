-- Verify durable TON testnet pagination cursors remain tenant-scoped.
BEGIN;

INSERT INTO public.app_users (id, auth_subject)
VALUES ('test_ton_cursor_user', 'test:ton-cursor');
INSERT INTO public.organizations (id, name, owner_user_id)
VALUES ('test_ton_cursor_org', 'Test TON cursor', 'test_ton_cursor_user');
INSERT INTO public.organization_memberships (organization_id, user_id, role, joined_at)
VALUES ('test_ton_cursor_org', 'test_ton_cursor_user', 'owner', now());

SET LOCAL ROLE bankster_runtime;
SELECT pg_catalog.set_config('app.current_organization_id', 'test_ton_cursor_org', true);

DO $$
DECLARE
  test_address TEXT := '0:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  saved_lt TEXT;
  saved_hash TEXT;
BEGIN
  IF pg_catalog.has_table_privilege('bankster_runtime', 'public.asset_chain_watch_addresses', 'UPDATE') THEN
    RAISE EXCEPTION 'Runtime must not update watch addresses directly';
  END IF;

  PERFORM public.record_ton_testnet_observations(
    'test_ton_cursor_org',
    test_address,
    '[]'::jsonb
  );
  PERFORM public.update_ton_testnet_observation_cursor(
    'test_ton_cursor_org', test_address, '123456789', 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', FALSE
  );

  SELECT history_cursor_lt, history_cursor_hash
    INTO saved_lt, saved_hash
    FROM public.asset_chain_watch_addresses
   WHERE organization_id = 'test_ton_cursor_org' AND address = test_address;

  IF saved_lt IS DISTINCT FROM '123456789'
     OR saved_hash IS DISTINCT FROM 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' THEN
    RAISE EXCEPTION 'TON history cursor was not persisted';
  END IF;

  PERFORM public.update_ton_testnet_observation_cursor(
    'test_ton_cursor_org', test_address, NULL, NULL, TRUE
  );
  SELECT history_cursor_lt, history_cursor_hash
    INTO saved_lt, saved_hash
    FROM public.asset_chain_watch_addresses
   WHERE organization_id = 'test_ton_cursor_org' AND address = test_address;
  IF saved_lt IS NOT NULL OR saved_hash IS NOT NULL THEN
    RAISE EXCEPTION 'TON history cursor did not reset after reaching the history boundary';
  END IF;

  BEGIN
    PERFORM public.update_ton_testnet_observation_cursor(
      'another_org', test_address, '123456789', 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', FALSE
    );
    RAISE EXCEPTION 'Cross-tenant cursor update unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  BEGIN
    PERFORM public.update_ton_testnet_observation_cursor(
      'test_ton_cursor_org', test_address, '123456789', NULL, FALSE
    );
    RAISE EXCEPTION 'Partial cursor unexpectedly succeeded';
  EXCEPTION WHEN invalid_parameter_value THEN
    NULL;
  END;
END;
$$;

RESET ROLE;
ROLLBACK;
