import { db } from "sdk";
import { sql } from "sdk/db";
import { importBanksterOrganizationFromNeon } from "../lib/bankster-neon-import.js";

export default async function () {
  const suffix = crypto.randomUUID().replace(/-/g, "");
  const organizationId = "migration_import_smoke_" + suffix;
  const ownerId = "tg_migration_owner_" + suffix;
  const memberId = "tg_migration_member_" + suffix;
  const now = new Date().toISOString();
  const exported = {
    schemaVersion: 1,
    organization: {
      id: organizationId, name: "Migration Import Smoke", owner_user_id: ownerId,
      created_at: now, updated_at: now
    },
    tables: {
      app_users: [
        { id: ownerId, auth_subject: "telegram:987654321", email: null, display_name: "Smoke Owner", created_at: now, updated_at: now },
        { id: memberId, auth_subject: "telegram:member_" + suffix, email: null, display_name: "Smoke Member", created_at: now, updated_at: now }
      ],
      organization_memberships: [
        { organization_id: organizationId, user_id: ownerId, role: "owner", invited_by_user_id: null, joined_at: now, created_at: now },
        { organization_id: organizationId, user_id: memberId, role: "accountant", invited_by_user_id: ownerId, joined_at: now, created_at: now }
      ],
      business_customers: [
        { id: "customer_" + suffix, organization_id: organizationId, name: "Smoke Customer", email: suffix + "@example.invalid", created_by_user_id: ownerId, created_at: now, updated_at: now }
      ],
      business_invoices: [
        { id: "invoice_" + suffix, organization_id: organizationId, customer_id: "customer_" + suffix,
          amount: "12.340000", currency: "TON", status: "draft", description: "Smoke invoice",
          created_by_user_id: ownerId, created_at: now, updated_at: now, due_date: "2027-01-31" }
      ],
      organization_audit_events: [
        { id: "audit_" + suffix, organization_id: organizationId, actor_user_id: ownerId,
          event_type: "smoke.imported", subject_type: "organization", subject_id: organizationId,
          metadata: { smoke: true }, created_at: now }
      ],
      organization_invitations: [
        { id: "invite_" + suffix, organization_id: organizationId, token_hash: suffix.padEnd(64, "0").slice(0, 64),
          role: "viewer", created_by_user_id: ownerId, created_at: now, expires_at: now,
          accepted_at: null, accepted_by_user_id: null, revoked_at: null }
      ],
      asset_accounts: [],
      asset_ledger_transactions: [],
      asset_ledger_entries: [],
      asset_chain_watch_addresses: [],
      asset_chain_observations: [],
      asset_chain_observation_checks: [],
      asset_chain_verified_proofs: [],
      asset_deposits: [],
      asset_receive_addresses: [],
      asset_staking_positions: []
    }
  };
  exported.counts = Object.fromEntries(Object.entries(exported.tables).map(([name, rows]) => [name, rows.length]));
  const cleanup = async () => {
    await db.run(sql`DELETE FROM bankster_migration_runs WHERE id = ${organizationId}`);
    await db.run(sql`DELETE FROM organization_invitations WHERE organization_id = ${organizationId}`);
    await db.run(sql`DELETE FROM organization_audit_events WHERE organization_id = ${organizationId}`);
    await db.run(sql`DELETE FROM business_invoices WHERE organization_id = ${organizationId}`);
    await db.run(sql`DELETE FROM business_customers WHERE organization_id = ${organizationId}`);
    await db.run(sql`DELETE FROM organization_memberships WHERE organization_id = ${organizationId}`);
    await db.run(sql`DELETE FROM organizations WHERE id = ${organizationId}`);
    await db.run(sql`DELETE FROM app_users WHERE id IN (${ownerId}, ${memberId})`);
  };
  try {
  const fetchFixture = async () => ({
    ok: true, status: 200, json: async () => ({ identity: { telegramUserId: 987654321 }, data: exported })
  });
  const result = await importBanksterOrganizationFromNeon({
    organizationId, initData: "signed-test-fixture", telegramUserId: 987654321,
    fetch: fetchFixture, db, sql
  });
  if (result.status !== 200 || result.payload?.imported !== true) {
    throw new Error("BANKSTER_IMPORT_SMOKE_FAILED:" + JSON.stringify(result));
  }
  const parity = await db.get(sql`SELECT
    (SELECT count(*) FROM app_users WHERE id IN (${ownerId}, ${memberId})) AS users,
    (SELECT count(*) FROM organization_memberships WHERE organization_id = ${organizationId}) AS members,
    (SELECT count(*) FROM business_customers WHERE organization_id = ${organizationId}) AS customers,
    (SELECT count(*) FROM business_invoices WHERE organization_id = ${organizationId}) AS invoices,
    (SELECT count(*) FROM organization_audit_events WHERE organization_id = ${organizationId}) AS audit_events,
    (SELECT count(*) FROM organization_invitations WHERE organization_id = ${organizationId}) AS invitations`);
  if (Number(parity.users) !== 2 || Number(parity.members) !== 2 ||
      Number(parity.customers) !== 1 || Number(parity.invoices) !== 1 ||
      Number(parity.audit_events) !== 1 || Number(parity.invitations) !== 1) {
    throw new Error("BANKSTER_IMPORT_SMOKE_PARITY_FAILED:" + JSON.stringify(parity));
  }
  const repeated = await importBanksterOrganizationFromNeon({
    organizationId, initData: "signed-test-fixture", telegramUserId: 987654321,
    fetch: fetchFixture, db, sql
  });
  if (repeated.status !== 200 || repeated.payload?.alreadyCurrent !== true) {
    throw new Error("BANKSTER_IMPORT_SMOKE_IDEMPOTENCY_FAILED:" + JSON.stringify(repeated));
  }
  await db.run(sql`DELETE FROM bankster_migration_runs WHERE id = ${organizationId}`);
  await db.run(sql`DELETE FROM organization_invitations WHERE organization_id = ${organizationId}`);
  await db.run(sql`DELETE FROM organization_audit_events WHERE organization_id = ${organizationId}`);
  await db.run(sql`DELETE FROM business_invoices WHERE organization_id = ${organizationId}`);
  await db.run(sql`DELETE FROM business_customers WHERE organization_id = ${organizationId}`);
  await db.run(sql`DELETE FROM organization_memberships WHERE organization_id = ${organizationId}`);
  await db.run(sql`DELETE FROM organizations WHERE id = ${organizationId}`);
  await db.run(sql`DELETE FROM app_users WHERE id IN (${ownerId}, ${memberId})`);
  return { ok: true, importedRows: 8, parity: true, idempotent: true, cleaned: true };
  } finally {
    await cleanup();
  }
}
