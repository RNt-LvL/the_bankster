import { db } from "sdk";
import { sql } from "sdk/db";

const REQUIRED_TRIGGERS = Object.freeze(["bankster_org_owner_membership", "bankster_org_owner_transfer", "bankster_customer_invoice_guard", "bankster_customer_created", "bankster_customer_updated", "bankster_customer_deleted", "bankster_invoice_created", "bankster_invoice_voided", "bankster_membership_created", "bankster_membership_role_changed", "bankster_membership_removed", "bankster_invitation_created", "bankster_invitation_accepted", "bankster_invitation_revoked"]);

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
  if (missing.length) throw new Error("BANKSTER_SCHEMA_INCOMPLETE:" + missing.join(","));
  const triggers = await db.all(sql`SELECT name FROM sqlite_master WHERE type = 'trigger'`);
  const installed = new Set(triggers.map((row) => row.name));
  const missingTriggers = REQUIRED_TRIGGERS.filter((name) => !installed.has(name));
  if (missingTriggers.length) throw new Error("BANKSTER_TRIGGERS_INCOMPLETE:" + missingTriggers.join(","));
  return {
    ok: true,
    schemaVersion: 4,
    requiredTables: REQUIRED_TABLES.length,
    requiredTriggers: REQUIRED_TRIGGERS.length,
    missing: [],
    missingTriggers: []
  };
}
