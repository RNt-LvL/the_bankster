import { db } from "sdk";
import { sql } from "sdk/db";

const REQUIRED_TABLES = Object.freeze([
  "app_users",
  "organizations",
  "organization_memberships",
  "business_customers",
  "business_invoices",
  "organization_audit_events",
  "organization_invitations",
  "asset_accounts",
  "asset_ledger_transactions",
  "asset_ledger_entries",
  "asset_chain_watch_addresses",
  "asset_chain_observations",
  "asset_chain_observation_checks",
  "asset_chain_verified_proofs",
  "asset_deposits",
  "asset_receive_addresses",
  "asset_staking_positions",
  "ton_keyblock_checkpoints",
  "bankster_migration_runs"
]);

export default async function () {
  const rows = await db.all(sql`SELECT name FROM sqlite_master WHERE type = 'table'`);
  const present = new Set(rows.map((row) => row.name));
  const missing = REQUIRED_TABLES.filter((name) => !present.has(name));
  if (missing.length) {
    throw new Error("BANKSTER_SCHEMA_INCOMPLETE:" + missing.join(","));
  }
  return {
    ok: true,
    schemaVersion: 3,
    requiredTables: REQUIRED_TABLES.length,
    missing: []
  };
}
