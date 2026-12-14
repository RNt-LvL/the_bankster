-- Enforce immutable, balanced double-entry ledger postings.
-- Corrections must be recorded as new reversal transactions, never edits.
-- The application runtime remains read-only; this protects future reviewed writers.

BEGIN;

CREATE OR REPLACE FUNCTION public.reject_asset_ledger_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'Asset ledger rows are immutable; create a reversal transaction instead'
    USING ERRCODE = '55000';
END;
$$;

REVOKE ALL ON FUNCTION public.reject_asset_ledger_mutation() FROM PUBLIC;

DROP TRIGGER IF EXISTS asset_ledger_transactions_immutable
  ON public.asset_ledger_transactions;
CREATE TRIGGER asset_ledger_transactions_immutable
  BEFORE UPDATE OR DELETE ON public.asset_ledger_transactions
  FOR EACH ROW EXECUTE FUNCTION public.reject_asset_ledger_mutation();

DROP TRIGGER IF EXISTS asset_ledger_entries_immutable
  ON public.asset_ledger_entries;
CREATE TRIGGER asset_ledger_entries_immutable
  BEFORE UPDATE OR DELETE ON public.asset_ledger_entries
  FOR EACH ROW EXECUTE FUNCTION public.reject_asset_ledger_mutation();

CREATE OR REPLACE FUNCTION public.assert_asset_ledger_transaction_balanced()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  target_transaction_id TEXT;
  target_organization_id TEXT;
  entry_count BIGINT;
BEGIN
  IF TG_TABLE_NAME = 'asset_ledger_transactions' THEN
    target_transaction_id := NEW.id;
    target_organization_id := NEW.organization_id;
  ELSE
    target_transaction_id := NEW.transaction_id;
    target_organization_id := NEW.organization_id;
  END IF;

  SELECT count(*)
    INTO entry_count
    FROM public.asset_ledger_entries
   WHERE transaction_id = target_transaction_id
     AND organization_id = target_organization_id;

  IF entry_count < 2 THEN
    RAISE EXCEPTION 'Ledger transaction % must contain at least two entries', target_transaction_id
      USING ERRCODE = '23514';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM public.asset_ledger_entries
     WHERE transaction_id = target_transaction_id
       AND organization_id = target_organization_id
     GROUP BY asset_code, network
    HAVING COALESCE(sum(amount_atomic) FILTER (WHERE direction = 'debit'), 0) <= 0
        OR COALESCE(sum(amount_atomic) FILTER (WHERE direction = 'credit'), 0) <= 0
        OR COALESCE(sum(amount_atomic) FILTER (WHERE direction = 'debit'), 0)
           <> COALESCE(sum(amount_atomic) FILTER (WHERE direction = 'credit'), 0)
  ) THEN
    RAISE EXCEPTION 'Ledger transaction % is not balanced per asset and network', target_transaction_id
      USING ERRCODE = '23514';
  END IF;

  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.assert_asset_ledger_transaction_balanced() FROM PUBLIC;

DROP TRIGGER IF EXISTS asset_ledger_transactions_balanced
  ON public.asset_ledger_transactions;
CREATE CONSTRAINT TRIGGER asset_ledger_transactions_balanced
  AFTER INSERT OR UPDATE ON public.asset_ledger_transactions
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.assert_asset_ledger_transaction_balanced();

DROP TRIGGER IF EXISTS asset_ledger_entries_balanced
  ON public.asset_ledger_entries;
CREATE CONSTRAINT TRIGGER asset_ledger_entries_balanced
  AFTER INSERT OR UPDATE ON public.asset_ledger_entries
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.assert_asset_ledger_transaction_balanced();

COMMIT;
