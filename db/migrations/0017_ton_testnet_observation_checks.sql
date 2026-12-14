-- Append-only provider reconciliation evidence. These records are NOT consensus proofs
-- and cannot promote an observation beyond the unverified state.
BEGIN;

CREATE TABLE IF NOT EXISTS public.asset_chain_observation_checks (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  observation_id TEXT NOT NULL REFERENCES public.asset_chain_observations(id) ON DELETE RESTRICT,
  provider TEXT NOT NULL CHECK (provider = 'toncenter-v2-testnet'),
  check_result TEXT NOT NULL CHECK (check_result IN ('provider_seen', 'provider_not_found', 'provider_unavailable')),
  checked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS asset_chain_observation_checks_org_observation_time_idx
  ON public.asset_chain_observation_checks (organization_id, observation_id, checked_at DESC);

ALTER TABLE public.asset_chain_observation_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.asset_chain_observation_checks FORCE ROW LEVEL SECURITY;
CREATE POLICY asset_chain_observation_checks_org_select
  ON public.asset_chain_observation_checks FOR SELECT TO PUBLIC
  USING (organization_id = nullif(current_setting('app.current_organization_id', true), ''));

GRANT SELECT ON public.asset_chain_observation_checks TO bankster_runtime;
GRANT SELECT, INSERT ON public.asset_chain_observation_checks TO bankster_rls_definer;

DROP TRIGGER IF EXISTS asset_chain_observation_checks_immutable
  ON public.asset_chain_observation_checks;
CREATE TRIGGER asset_chain_observation_checks_immutable
  BEFORE UPDATE OR DELETE ON public.asset_chain_observation_checks
  FOR EACH ROW EXECUTE FUNCTION public.reject_asset_chain_observation_mutation();

CREATE OR REPLACE FUNCTION public.record_ton_testnet_observation_check(
  p_organization_id pg_catalog.text,
  p_transaction_hash pg_catalog.text,
  p_check_result pg_catalog.text
)
RETURNS pg_catalog.void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  v_context pg_catalog.text;
  v_observation_id pg_catalog.text;
BEGIN
  v_context := pg_catalog.current_setting('app.current_organization_id', true);
  IF p_organization_id IS NULL OR pg_catalog.length(p_organization_id) NOT BETWEEN 1 AND 128
     OR v_context IS DISTINCT FROM p_organization_id THEN
    RAISE EXCEPTION 'ASSET_OBSERVATION_TENANT_CONTEXT_MISMATCH' USING ERRCODE = '42501';
  END IF;
  IF p_transaction_hash IS NULL OR pg_catalog.length(p_transaction_hash) NOT BETWEEN 16 AND 128
     OR p_transaction_hash !~ '^[A-Za-z0-9_+/=-]+$'
     OR p_check_result NOT IN ('provider_seen', 'provider_not_found', 'provider_unavailable') THEN
    RAISE EXCEPTION 'INVALID_ASSET_OBSERVATION_CHECK' USING ERRCODE = '22023';
  END IF;

  SELECT id INTO v_observation_id
    FROM public.asset_chain_observations
   WHERE organization_id = p_organization_id
     AND network = 'ton-testnet'
     AND transaction_hash = p_transaction_hash;
  IF v_observation_id IS NULL THEN
    RAISE EXCEPTION 'ASSET_OBSERVATION_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.asset_chain_observation_checks (
    id, organization_id, observation_id, provider, check_result
  ) VALUES (
    pg_catalog.gen_random_uuid()::pg_catalog.text,
    p_organization_id,
    v_observation_id,
    'toncenter-v2-testnet',
    p_check_result
  );
END;
$function$;

GRANT bankster_rls_definer TO CURRENT_USER WITH SET TRUE, INHERIT TRUE;
GRANT CREATE ON SCHEMA public TO bankster_rls_definer;
ALTER FUNCTION public.record_ton_testnet_observation_check(pg_catalog.text, pg_catalog.text, pg_catalog.text)
  OWNER TO bankster_rls_definer;
REVOKE CREATE ON SCHEMA public FROM bankster_rls_definer;
REVOKE ALL ON FUNCTION public.record_ton_testnet_observation_check(pg_catalog.text, pg_catalog.text, pg_catalog.text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_ton_testnet_observation_check(pg_catalog.text, pg_catalog.text, pg_catalog.text) TO bankster_runtime;
REVOKE bankster_rls_definer FROM CURRENT_USER;

COMMIT;
