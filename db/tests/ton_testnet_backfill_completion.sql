-- Verify the cursor and completion marker distinguish history backfill from live polling.
BEGIN;

INSERT INTO public.app_users (id, auth_subject)
VALUES ('test_ton_backfill_user', 'test:ton-backfill');
INSERT INTO public.organizations (id, name, owner_user_id)
VALUES ('test_ton_backfill_org', 'Test TON backfill', 'test_ton_backfill_user');
INSERT INTO public.organization_memberships (organization_id, user_id, role, joined_at)
VALUES ('test_ton_backfill_org', 'test_ton_backfill_user', 'owner', now());

SET LOCAL ROLE bankster_runtime;
SELECT pg_catalog.set_config('app.current_organization_id', 'test_ton_backfill_org', true);

DO $$
DECLARE
  test_address TEXT := '0:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  saved_lt TEXT;
  saved_hash TEXT;
  completed BOOLEAN;
BEGIN
  IF pg_catalog.has_table_privilege('bankster_runtime', 'public.asset_chain_watch_addresses', 'UPDATE') THEN
    RAISE EXCEPTION 'Runtime must not update watch addresses directly';
  END IF;

  PERFORM public.record_ton_testnet_observations(
    'test_ton_backfill_org', test_address, '[]'::jsonb
  );

  -- First full page: keep the cursor and mark backfill incomplete.
  PERFORM public.update_ton_testnet_observation_cursor(
    'test_ton_backfill_org', test_address, '987654321', 'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=', FALSE
  );
  SELECT history_cursor_lt, history_cursor_hash, history_backfill_complete
    INTO saved_lt, saved_hash, completed
    FROM public.asset_chain_watch_addresses
   WHERE organization_id = 'test_ton_backfill_org' AND address = test_address;
  IF saved_lt IS DISTINCT FROM '987654321' OR saved_hash IS NULL OR completed IS DISTINCT FROM FALSE THEN
    RAISE EXCEPTION 'Incomplete backfill cursor state was not persisted';
  END IF;

  -- Short page: clear cursor and mark history complete.
  PERFORM public.update_ton_testnet_observation_cursor(
    'test_ton_backfill_org', test_address, NULL, NULL, TRUE
  );
  SELECT history_cursor_lt, history_cursor_hash, history_backfill_complete
    INTO saved_lt, saved_hash, completed
    FROM public.asset_chain_watch_addresses
   WHERE organization_id = 'test_ton_backfill_org' AND address = test_address;
  IF saved_lt IS NOT NULL OR saved_hash IS NOT NULL OR completed IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'Completed backfill state was not persisted';
  END IF;

  -- Live polling must keep the completed state, not restart historical pagination.
  PERFORM public.update_ton_testnet_observation_cursor(
    'test_ton_backfill_org', test_address, NULL, NULL, TRUE
  );
  SELECT history_backfill_complete INTO completed
    FROM public.asset_chain_watch_addresses
   WHERE organization_id = 'test_ton_backfill_org' AND address = test_address;
  IF completed IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'Completed history backfill unexpectedly restarted';
  END IF;

  BEGIN
    PERFORM public.update_ton_testnet_observation_cursor(
      'test_ton_backfill_org', test_address, NULL, NULL, FALSE
    );
    RAISE EXCEPTION 'Incomplete backfill without a cursor unexpectedly succeeded';
  EXCEPTION WHEN invalid_parameter_value THEN
    NULL;
  END;
END;
$$;

RESET ROLE;
ROLLBACK;
