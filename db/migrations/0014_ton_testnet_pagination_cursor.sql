-- Store a per-address TON Center pagination cursor for bounded historical backfill.
-- The cursor is observation metadata only and never affects balances or ledger entries.
BEGIN;

ALTER TABLE public.asset_chain_watch_addresses
  ADD COLUMN IF NOT EXISTS history_cursor_lt TEXT
    CHECK (history_cursor_lt IS NULL OR history_cursor_lt ~ '^[0-9]{1,24}$'),
  ADD COLUMN IF NOT EXISTS history_cursor_hash TEXT
    CHECK (history_cursor_hash IS NULL OR history_cursor_hash ~ '^[A-Za-z0-9_+/=-]{16,128}$'),
  ADD COLUMN IF NOT EXISTS history_cursor_updated_at TIMESTAMPTZ;

ALTER TABLE public.asset_chain_watch_addresses
  ADD CONSTRAINT asset_chain_watch_cursor_pair_check
  CHECK ((history_cursor_lt IS NULL) = (history_cursor_hash IS NULL));

CREATE OR REPLACE FUNCTION public.update_ton_testnet_observation_cursor(
  p_organization_id pg_catalog.text,
  p_address pg_catalog.text,
  p_cursor_lt pg_catalog.text,
  p_cursor_hash pg_catalog.text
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
     OR (p_cursor_hash IS NOT NULL AND p_cursor_hash !~ '^[A-Za-z0-9_+/=-]{16,128}$') THEN
    RAISE EXCEPTION 'INVALID_TON_TESTNET_CURSOR' USING ERRCODE = '22023';
  END IF;

  UPDATE public.asset_chain_watch_addresses
     SET history_cursor_lt = p_cursor_lt,
         history_cursor_hash = p_cursor_hash,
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
ALTER FUNCTION public.update_ton_testnet_observation_cursor(pg_catalog.text, pg_catalog.text, pg_catalog.text, pg_catalog.text)
  OWNER TO bankster_rls_definer;
REVOKE CREATE ON SCHEMA public FROM bankster_rls_definer;
REVOKE ALL ON FUNCTION public.update_ton_testnet_observation_cursor(pg_catalog.text, pg_catalog.text, pg_catalog.text, pg_catalog.text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_ton_testnet_observation_cursor(pg_catalog.text, pg_catalog.text, pg_catalog.text, pg_catalog.text) TO bankster_runtime;
REVOKE bankster_rls_definer FROM CURRENT_USER;

COMMIT;
