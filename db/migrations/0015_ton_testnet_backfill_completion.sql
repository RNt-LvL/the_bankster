-- Distinguish an unfinished historical backfill from normal latest-page polling.
-- Without this bit, a completed address with >100 transactions would repeatedly
-- walk its entire history on every sync.
BEGIN;

ALTER TABLE public.asset_chain_watch_addresses
  ADD COLUMN IF NOT EXISTS history_backfill_complete BOOLEAN NOT NULL DEFAULT FALSE;

GRANT bankster_rls_definer TO CURRENT_USER WITH SET TRUE, INHERIT TRUE;
SET ROLE bankster_rls_definer;
DROP FUNCTION IF EXISTS public.update_ton_testnet_observation_cursor(
  pg_catalog.text, pg_catalog.text, pg_catalog.text, pg_catalog.text
);
RESET ROLE;
REVOKE bankster_rls_definer FROM CURRENT_USER;

CREATE OR REPLACE FUNCTION public.update_ton_testnet_observation_cursor(
  p_organization_id pg_catalog.text,
  p_address pg_catalog.text,
  p_cursor_lt pg_catalog.text,
  p_cursor_hash pg_catalog.text,
  p_backfill_complete pg_catalog.boolean
)
RETURNS pg_catalog.void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  v_context pg_catalog.text;
BEGIN
  v_context := pg_catalog.current_setting('app.current_organization_id', true);
  IF p_organization_id IS NULL OR pg_catalog.length(p_organization_id) NOT BETWEEN 1 AND 128
     OR v_context IS DISTINCT FROM p_organization_id THEN
    RAISE EXCEPTION 'ASSET_OBSERVATION_TENANT_CONTEXT_MISMATCH' USING ERRCODE = '42501';
  END IF;

  IF p_address IS NULL OR p_address !~ '^-?[0-9]+:[0-9a-f]{64}$'
     OR ((p_cursor_lt IS NULL) <> (p_cursor_hash IS NULL))
     OR (p_cursor_lt IS NOT NULL AND p_cursor_lt !~ '^[0-9]{1,24}$')
     OR (p_cursor_hash IS NOT NULL AND p_cursor_hash !~ '^[A-Za-z0-9_+/=-]{16,128}$')
     OR (p_backfill_complete AND p_cursor_lt IS NOT NULL)
     OR (NOT p_backfill_complete AND p_cursor_lt IS NULL) THEN
    RAISE EXCEPTION 'INVALID_TON_TESTNET_CURSOR' USING ERRCODE = '22023';
  END IF;

  UPDATE public.asset_chain_watch_addresses
     SET history_cursor_lt = p_cursor_lt,
         history_cursor_hash = p_cursor_hash,
         history_backfill_complete = p_backfill_complete,
         history_cursor_updated_at = pg_catalog.now(),
         last_seen_at = pg_catalog.now()
   WHERE organization_id = p_organization_id
     AND network = 'ton-testnet'
     AND address = p_address;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TON_TESTNET_WATCH_ADDRESS_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;
END;
$function$;

GRANT bankster_rls_definer TO CURRENT_USER WITH SET TRUE, INHERIT TRUE;
GRANT CREATE ON SCHEMA public TO bankster_rls_definer;
ALTER FUNCTION public.update_ton_testnet_observation_cursor(
  pg_catalog.text, pg_catalog.text, pg_catalog.text, pg_catalog.text, pg_catalog.boolean
) OWNER TO bankster_rls_definer;
REVOKE CREATE ON SCHEMA public FROM bankster_rls_definer;
REVOKE ALL ON FUNCTION public.update_ton_testnet_observation_cursor(
  pg_catalog.text, pg_catalog.text, pg_catalog.text, pg_catalog.text, pg_catalog.boolean
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_ton_testnet_observation_cursor(
  pg_catalog.text, pg_catalog.text, pg_catalog.text, pg_catalog.text, pg_catalog.boolean
) TO bankster_runtime;
REVOKE bankster_rls_definer FROM CURRENT_USER;

COMMIT;
