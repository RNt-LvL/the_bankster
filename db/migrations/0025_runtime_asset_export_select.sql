-- Permit the tenant-scoped runtime role to export asset rows during owner-authorized
-- Neon -> Telegram Serverless migration. FORCE RLS and organization policies remain
-- in force; this adds SELECT only and no write privileges.
GRANT SELECT ON TABLE
  public.asset_accounts,
  public.asset_ledger_transactions,
  public.asset_ledger_entries,
  public.asset_chain_verified_proofs,
  public.asset_deposits,
  public.asset_receive_addresses
TO bankster_runtime;
