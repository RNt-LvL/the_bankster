DO $$
DECLARE
  v_type text;
  v_nullable text;
BEGIN
  SELECT data_type, is_nullable
    INTO v_type, v_nullable
    FROM information_schema.columns
   WHERE table_schema = 'public'
     AND table_name = 'business_invoices'
     AND column_name = 'due_date';
  IF v_type IS DISTINCT FROM 'date' OR v_nullable IS DISTINCT FROM 'YES' THEN
    RAISE EXCEPTION 'business_invoices.due_date must be a nullable DATE column';
  END IF;
END;
$$;
