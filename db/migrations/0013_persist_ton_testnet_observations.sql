-- Persist TON testnet chain observations without creating balances or ledger credits.
-- Writes are exposed only through a fixed-purpose SECURITY DEFINER function.
BEGIN;

CREATE TABLE IF NOT EXISTS public.asset_chain_watch_addresses (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  network TEXT NOT NULL CHECK (network = 'ton-testnet'),
  address TEXT NOT NULL CHECK (address ~ '^-?[0-9]+:[0-9a-f]{64}$'),
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, organization_id),
  UNIQUE (organization_id, network, address)
);

CREATE TABLE IF NOT EXISTS public.asset_chain_observations (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  watch_address_id TEXT NOT NULL,
  network TEXT NOT NULL CHECK (network = 'ton-testnet'),
  transaction_hash TEXT NOT NULL CHECK (length(transaction_hash) BETWEEN 16 AND 128),
  logical_time TEXT CHECK (logical_time IS NULL OR logical_time ~ '^[0-9]{1,24}$'),
  source_address TEXT CHECK (source_address IS NULL OR source_address ~ '^-?[0-9]+:[0-9a-f]{64}$'),
  destination_address TEXT NOT NULL CHECK (destination_address ~ '^-?[0-9]+:[0-9a-f]{64}$'),
  amount_atomic NUMERIC(78, 0) NOT NULL CHECK (amount_atomic > 0),
  block_utime BIGINT CHECK (block_utime IS NULL OR block_utime > 0),
  observed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (watch_address_id, organization_id)
    REFERENCES public.asset_chain_watch_addresses (id, organization_id) ON DELETE RESTRICT,
  UNIQUE (network, transaction_hash)
);

CREATE INDEX IF NOT EXISTS asset_chain_observations_org_address_time_idx
  ON public.asset_chain_observations (organization_id, watch_address_id, observed_at DESC);

CREATE OR REPLACE FUNCTION public.reject_asset_chain_observation_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $function$
BEGIN
  RAISE EXCEPTION 'Chain observations are immutable'
    USING ERRCODE = '55000';
END;
$function$;
REVOKE ALL ON FUNCTION public.reject_asset_chain_observation_mutation() FROM PUBLIC;

DROP TRIGGER IF EXISTS asset_chain_observations_immutable
  ON public.asset_chain_observations;
CREATE TRIGGER asset_chain_observations_immutable
  BEFORE UPDATE OR DELETE ON public.asset_chain_observations
  FOR EACH ROW EXECUTE FUNCTION public.reject_asset_chain_observation_mutation();

ALTER TABLE public.asset_chain_watch_addresses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.asset_chain_watch_addresses FORCE ROW LEVEL SECURITY;
CREATE POLICY asset_chain_watch_addresses_org_select
  ON public.asset_chain_watch_addresses FOR SELECT TO PUBLIC
  USING (organization_id = nullif(current_setting('app.current_organization_id', true), ''));

ALTER TABLE public.asset_chain_observations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.asset_chain_observations FORCE ROW LEVEL SECURITY;
CREATE POLICY asset_chain_observations_org_select
  ON public.asset_chain_observations FOR SELECT TO PUBLIC
  USING (organization_id = nullif(current_setting('app.current_organization_id', true), ''));

GRANT SELECT ON public.asset_chain_watch_addresses, public.asset_chain_observations TO bankster_runtime;
GRANT SELECT, INSERT, UPDATE ON public.asset_chain_watch_addresses TO bankster_rls_definer;
GRANT SELECT, INSERT ON public.asset_chain_observations TO bankster_rls_definer;

CREATE OR REPLACE FUNCTION public.record_ton_testnet_observations(
  p_organization_id pg_catalog.text,
  p_address pg_catalog.text,
  p_transfers pg_catalog.jsonb
)
RETURNS pg_catalog.int4
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  v_context pg_catalog.text;
  v_watch_id pg_catalog.text;
  v_item pg_catalog.jsonb;
  v_hash pg_catalog.text;
  v_logical_time pg_catalog.text;
  v_source pg_catalog.text;
  v_destination pg_catalog.text;
  v_amount pg_catalog.text;
  v_utime pg_catalog.text;
  v_inserted pg_catalog.int4 := 0;
  v_count pg_catalog.int4 := 0;
BEGIN
  v_context := pg_catalog.current_setting('app.current_organization_id', true);
  IF p_organization_id IS NULL OR pg_catalog.length(p_organization_id) NOT BETWEEN 1 AND 128
     OR v_context IS DISTINCT FROM p_organization_id THEN
    RAISE EXCEPTION 'ASSET_OBSERVATION_TENANT_CONTEXT_MISMATCH' USING ERRCODE = '42501';
  END IF;

  IF p_address IS NULL OR p_address !~ '^-?[0-9]+:[0-9a-f]{64}$'
     OR p_transfers IS NULL OR pg_catalog.jsonb_typeof(p_transfers) <> 'array'
     OR pg_catalog.jsonb_array_length(p_transfers) > 100 THEN
    RAISE EXCEPTION 'INVALID_ASSET_OBSERVATION_INPUT' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('bankster:ton-testnet-watch:' || p_organization_id, 0)
  );
  IF NOT EXISTS (
    SELECT 1 FROM public.asset_chain_watch_addresses
     WHERE organization_id = p_organization_id AND network = 'ton-testnet' AND address = p_address
  ) AND (
    SELECT count(*) FROM public.asset_chain_watch_addresses
     WHERE organization_id = p_organization_id AND network = 'ton-testnet'
  ) >= 50 THEN
    RAISE EXCEPTION 'TON_TESTNET_WATCH_ADDRESS_LIMIT_REACHED' USING ERRCODE = '54000';
  END IF;

  INSERT INTO public.asset_chain_watch_addresses (id, organization_id, network, address)
  VALUES (pg_catalog.gen_random_uuid()::pg_catalog.text, p_organization_id, 'ton-testnet', p_address)
  ON CONFLICT (organization_id, network, address)
  DO UPDATE SET last_seen_at = pg_catalog.now()
  RETURNING id INTO v_watch_id;

  FOR v_item IN SELECT value FROM pg_catalog.jsonb_array_elements(p_transfers)
  LOOP
    v_count := v_count + 1;
    IF pg_catalog.jsonb_typeof(v_item) <> 'object' THEN
      RAISE EXCEPTION 'INVALID_ASSET_OBSERVATION_ITEM' USING ERRCODE = '22023';
    END IF;
    v_hash := v_item->>'transactionHash';
    v_logical_time := v_item->>'logicalTime';
    v_source := v_item->>'source';
    v_destination := v_item->>'destination';
    v_amount := v_item->>'amountNano';
    v_utime := v_item->>'timestamp';

    IF v_hash IS NULL OR pg_catalog.length(v_hash) NOT BETWEEN 16 AND 128
       OR v_hash !~ '^[A-Za-z0-9_+/=-]+$'
       OR v_destination IS DISTINCT FROM p_address
       OR v_amount IS NULL OR v_amount !~ '^[0-9]{1,78}$'
       OR v_amount::numeric <= 0
       OR (v_logical_time IS NOT NULL AND v_logical_time !~ '^[0-9]{1,24}$')
       OR (v_source IS NOT NULL AND v_source !~ '^-?[0-9]+:[0-9a-f]{64}$')
       OR (v_utime IS NOT NULL AND (v_utime !~ '^[0-9]{1,12}$' OR v_utime::numeric <= 0)) THEN
      RAISE EXCEPTION 'INVALID_ASSET_OBSERVATION_ITEM' USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.asset_chain_observations (
      id, organization_id, watch_address_id, network, transaction_hash,
      logical_time, source_address, destination_address, amount_atomic, block_utime
    ) VALUES (
      pg_catalog.gen_random_uuid()::pg_catalog.text, p_organization_id, v_watch_id, 'ton-testnet',
      v_hash, v_logical_time, v_source, v_destination, v_amount::numeric,
      CASE WHEN v_utime IS NULL THEN NULL ELSE v_utime::bigint END
    )
    ON CONFLICT (network, transaction_hash) DO NOTHING;

    IF FOUND THEN
      v_inserted := v_inserted + 1;
    END IF;
  END LOOP;

  RETURN v_inserted;
END;
$function$;

GRANT bankster_rls_definer TO CURRENT_USER WITH SET TRUE, INHERIT TRUE;
GRANT CREATE ON SCHEMA public TO bankster_rls_definer;
ALTER FUNCTION public.record_ton_testnet_observations(pg_catalog.text, pg_catalog.text, pg_catalog.jsonb)
  OWNER TO bankster_rls_definer;
REVOKE CREATE ON SCHEMA public FROM bankster_rls_definer;
REVOKE ALL ON FUNCTION public.record_ton_testnet_observations(pg_catalog.text, pg_catalog.text, pg_catalog.jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_ton_testnet_observations(pg_catalog.text, pg_catalog.text, pg_catalog.jsonb) TO bankster_runtime;
REVOKE bankster_rls_definer FROM CURRENT_USER;

COMMIT;
