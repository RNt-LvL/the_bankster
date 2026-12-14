-- Allow the canonical masterchain zero-state as an initial trust anchor.
-- Existing positive-seqno checkpoints remain valid and unchanged.
BEGIN;
GRANT bankster_ton_checkpoint_owner TO CURRENT_USER WITH SET TRUE, INHERIT TRUE;
SET ROLE bankster_ton_checkpoint_owner;

ALTER TABLE public.ton_keyblock_checkpoints
  DROP CONSTRAINT ton_keyblock_checkpoints_masterchain_seqno_check;
ALTER TABLE public.ton_keyblock_checkpoints
  ADD CONSTRAINT ton_keyblock_checkpoints_masterchain_seqno_check
  CHECK (masterchain_seqno >= 0);

CREATE OR REPLACE FUNCTION public.advance_ton_keyblock_checkpoint(
  p_network TEXT,
  p_expected_seqno BIGINT,
  p_expected_root_hash BYTEA,
  p_expected_file_hash BYTEA,
  p_next_seqno BIGINT,
  p_next_root_hash BYTEA,
  p_next_file_hash BYTEA
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = on
AS $function$
BEGIN
  IF p_network NOT IN ('ton-mainnet', 'ton-testnet')
     OR p_expected_seqno < 0 OR p_next_seqno <= p_expected_seqno
     OR pg_catalog.octet_length(p_expected_root_hash) <> 32
     OR pg_catalog.octet_length(p_expected_file_hash) <> 32
     OR pg_catalog.octet_length(p_next_root_hash) <> 32
     OR pg_catalog.octet_length(p_next_file_hash) <> 32 THEN
    RAISE EXCEPTION 'INVALID_TON_CHECKPOINT_ADVANCE' USING ERRCODE = '22023';
  END IF;

  UPDATE public.ton_keyblock_checkpoints
     SET masterchain_seqno = p_next_seqno,
         root_hash = p_next_root_hash,
         file_hash = p_next_file_hash,
         updated_at = pg_catalog.now()
   WHERE network = p_network
     AND workchain = -1
     AND shard = -9223372036854775808
     AND masterchain_seqno = p_expected_seqno
     AND root_hash = p_expected_root_hash
     AND file_hash = p_expected_file_hash;
  RETURN FOUND;
END;
$function$;

RESET ROLE;
REVOKE bankster_ton_checkpoint_owner FROM CURRENT_USER;
COMMIT;
