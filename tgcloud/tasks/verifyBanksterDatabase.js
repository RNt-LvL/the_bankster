import { db } from "sdk";
import { sql } from "sdk/db";

const REQUIRED_TRIGGERS = Object.freeze(["bankster_org_local_migration_marker", "bankster_org_owner_membership", "bankster_org_owner_transfer", "bankster_customer_invoice_guard", "bankster_invoice_customer_guard_insert", "bankster_invoice_customer_guard_update", "bankster_customer_created", "bankster_customer_updated", "bankster_customer_deleted", "bankster_invoice_created", "bankster_invoice_voided", "bankster_membership_created", "bankster_membership_role_changed", "bankster_membership_removed", "bankster_invitation_created", "bankster_invitation_accepted", "bankster_invitation_revoked", "bankster_ton_credit_disabled_insert", "bankster_ton_credit_disabled_update", "bankster_ton_ledger_credit_disabled_insert", "bankster_ton_ledger_credit_disabled_update"]);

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
  "bankster_migration_runs",
  "bankster_runtime_config"
]);

const REQUIRED_COLUMNS = Object.freeze({
  asset_chain_watch_addresses: ["first_seen_at", "last_seen_at", "history_cursor_lt", "history_cursor_hash", "history_backfill_complete"],
  asset_chain_observations: ["observed_at", "finality_status"],
  asset_chain_observation_checks: ["checked_at", "provider", "check_result"],
  asset_chain_verified_proofs: ["verified_at", "proof_digest", "masterchain_root_hash"],
  asset_deposits: ["observed_at", "updated_at", "verified_proof_id"],
  organization_memberships: ["deleted_at", "deleted_by_user_id", "updated_by_user_id"],
  business_customers: ["deleted_at", "deleted_by_user_id", "updated_by_user_id"],
  business_invoices: ["voided_by_user_id"],
  organization_invitations: ["revoked_by_user_id"],
  organizations: ["updated_by_user_id"],
  ton_keyblock_checkpoints: ["trust_source", "trust_reference"]
});

export default async function () {
  const rows = await db.all(sql`SELECT name FROM sqlite_master WHERE type = 'table'`);
  const present = new Set(rows.map((row) => row.name));
  const missing = REQUIRED_TABLES.filter((name) => !present.has(name));
  if (missing.length) throw new Error("BANKSTER_SCHEMA_INCOMPLETE:" + missing.join(","));
  for (const [tableName, required] of Object.entries(REQUIRED_COLUMNS)) {
    const columns = await db.all("PRAGMA table_info(" + tableName + ")");
    const columnNames = new Set(columns.map((column) => column.name));
    const absent = required.filter((name) => !columnNames.has(name));
    if (absent.length) throw new Error("BANKSTER_COLUMNS_INCOMPLETE:" + tableName + ":" + absent.join(","));
  }
  const triggers = await db.all(sql`SELECT name FROM sqlite_master WHERE type = 'trigger'`);
  const installed = new Set(triggers.map((row) => row.name));
  const missingTriggers = REQUIRED_TRIGGERS.filter((name) => !installed.has(name));
  if (missingTriggers.length) throw new Error("BANKSTER_TRIGGERS_INCOMPLETE:" + missingTriggers.join(","));
  const testnetCheckpoint = await db.get(
    "SELECT masterchain_seqno, root_hash, file_hash, trust_source, trust_reference FROM ton_keyblock_checkpoints WHERE network='ton-testnet' LIMIT 1",
    {}
  );
  if (!testnetCheckpoint || Number(testnetCheckpoint.masterchain_seqno) !== 58834988 ||
      testnetCheckpoint.root_hash !== "8c711614c06a513e026dd1456f2f01a3b5b412f5a99ff1b050e23e9b103231d9" ||
      testnetCheckpoint.file_hash !== "898c25a4599a33bea0b442e80ec3877461eaac824b497ebbbc670f7d077925d7" ||
      testnetCheckpoint.trust_source !== "https://ton-blockchain.github.io/testnet-global.config.json" ||
      testnetCheckpoint.trust_reference !== "validator.init_block") {
    throw new Error("TON_TESTNET_TRUST_ANCHOR_MISSING_OR_CHANGED");
  }
  return {
    ok: true,
    schemaVersion: 6,
    requiredTables: REQUIRED_TABLES.length,
    requiredTriggers: REQUIRED_TRIGGERS.length,
    checkpointProvenanceColumns: 2,
    testnetTrustAnchorSeqno: 58834988,
    missing: [],
    missingTriggers: []
  };
}
