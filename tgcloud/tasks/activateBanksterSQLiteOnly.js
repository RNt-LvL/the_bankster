import { db } from "sdk";

const ORG_TABLES = [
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
  "asset_staking_positions"
];

function parseCounts(value) {
  if (typeof value === "string") {
    try { return JSON.parse(value); } catch { throw new Error("CUTOVER_INVALID_ROW_COUNTS"); }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("CUTOVER_INVALID_ROW_COUNTS");
  return value;
}

export default async function ({ expectedOrganizationCount, confirmation } = {}) {
  if (confirmation !== "ENABLE_SQLITE_ONLY") {
    return { ok: false, requiresConfirmation: true, expectedConfirmation: "ENABLE_SQLITE_ONLY" };
  }
  if (!Number.isInteger(expectedOrganizationCount) || expectedOrganizationCount < 1 || expectedOrganizationCount > 10000) {
    throw new Error("CUTOVER_EXPECTED_ORGANIZATION_COUNT_REQUIRED");
  }

  const organizations = await db.all("SELECT id, owner_user_id FROM organizations ORDER BY id", {});
  if (organizations.length !== expectedOrganizationCount) {
    throw new Error("CUTOVER_ORGANIZATION_COUNT_MISMATCH:" + organizations.length + ":" + expectedOrganizationCount);
  }
  const markers = await db.all(
    "SELECT id, source_version, source_digest, status, row_counts FROM bankster_migration_runs ORDER BY id",
    {}
  );
  if (markers.length !== organizations.length || markers.some((row) => row.status !== "complete" || Number(row.source_version) !== 1)) {
    throw new Error("CUTOVER_MIGRATION_MARKERS_INCOMPLETE");
  }

  const markerById = new Map(markers.map((row) => [row.id, row]));
  const parity = {};
  for (const organization of organizations) {
    const marker = markerById.get(organization.id);
    if (!marker || !marker.source_digest) throw new Error("CUTOVER_MISSING_SOURCE_DIGEST:" + organization.id);
    const expected = parseCounts(marker.row_counts);
    if (Number(expected.organizations) !== 1) throw new Error("CUTOVER_ORGANIZATION_ROW_COUNT_INVALID:" + organization.id);
    const localOrg = await db.get(
      "SELECT count(*) AS total FROM organizations WHERE id=:org AND owner_user_id=:owner",
      { ":org": organization.id, ":owner": organization.owner_user_id }
    );
    if (Number(localOrg?.total ?? 0) !== 1) throw new Error("CUTOVER_ORGANIZATION_OWNER_MISMATCH:" + organization.id);

    const counts = {};
    for (const tableName of ORG_TABLES) {
      const row = await db.get(
        "SELECT count(*) AS total FROM " + tableName + " WHERE organization_id=:org",
        { ":org": organization.id }
      );
      counts[tableName] = Number(row?.total ?? 0);
      if (counts[tableName] !== Number(expected[tableName] ?? 0)) {
        throw new Error("CUTOVER_ROW_COUNT_MISMATCH:" + organization.id + ":" + tableName);
      }
    }
    const ownerMembership = await db.get(
      "SELECT id FROM organization_memberships WHERE organization_id=:org AND user_id=:owner AND role='owner' AND deleted_at IS NULL LIMIT 1",
      { ":org": organization.id, ":owner": organization.owner_user_id }
    );
    if (!ownerMembership) throw new Error("CUTOVER_OWNER_MEMBERSHIP_MISSING:" + organization.id);
    parity[organization.id] = counts;
  }

  const userCounts = await db.get(
    "WITH referenced_users(user_id) AS (" +
    "SELECT owner_user_id FROM organizations UNION " +
    "SELECT user_id FROM organization_memberships UNION " +
    "SELECT invited_by_user_id FROM organization_memberships UNION " +
    "SELECT updated_by_user_id FROM organization_memberships UNION " +
    "SELECT deleted_by_user_id FROM organization_memberships UNION " +
    "SELECT created_by_user_id FROM business_customers UNION " +
    "SELECT updated_by_user_id FROM business_customers UNION " +
    "SELECT deleted_by_user_id FROM business_customers UNION " +
    "SELECT created_by_user_id FROM business_invoices UNION " +
    "SELECT voided_by_user_id FROM business_invoices UNION " +
    "SELECT actor_user_id FROM organization_audit_events UNION " +
    "SELECT created_by_user_id FROM organization_invitations UNION " +
    "SELECT accepted_by_user_id FROM organization_invitations UNION " +
    "SELECT revoked_by_user_id FROM organization_invitations UNION " +
    "SELECT owner_user_id FROM asset_accounts) " +
    "SELECT (SELECT count(*) FROM app_users) AS users, " +
    "(SELECT count(DISTINCT user_id) FROM referenced_users WHERE user_id IS NOT NULL) AS referenced",
    {}
  );
  if (Number(userCounts?.users ?? 0) !== Number(userCounts?.referenced ?? 0)) {
    throw new Error("CUTOVER_APP_USER_REFERENCE_PARITY_FAILED");
  }
  const orphanMemberships = await db.get(
    "SELECT count(*) AS total FROM organization_memberships m LEFT JOIN app_users u ON u.id=m.user_id WHERE u.id IS NULL",
    {}
  );
  if (Number(orphanMemberships?.total ?? 0) !== 0) throw new Error("CUTOVER_ORPHAN_MEMBERSHIPS");

  const creditGuards = await db.all(
    "SELECT name FROM sqlite_master WHERE type='trigger' AND name IN (" +
      "'bankster_ton_credit_disabled_insert','bankster_ton_credit_disabled_update'," +
      "'bankster_ton_ledger_credit_disabled_insert','bankster_ton_ledger_credit_disabled_update')",
    {}
  );
  if (creditGuards.length !== 4) throw new Error("CUTOVER_TON_CREDIT_GUARDS_INCOMPLETE");

  const unsafeTON = await db.get(
    "SELECT " +
    "(SELECT count(*) FROM asset_deposits WHERE status='credited') AS credited_deposits, " +
    "(SELECT count(*) FROM asset_ledger_entries WHERE asset_code='TON' OR network LIKE 'ton-%') AS ton_ledger_entries, " +
    "(SELECT count(*) FROM asset_chain_observations WHERE finality_status<>'unverified') AS non_unverified_observations",
    {}
  );
  if (Number(unsafeTON?.credited_deposits ?? 0) !== 0 ||
      Number(unsafeTON?.ton_ledger_entries ?? 0) !== 0 ||
      Number(unsafeTON?.non_unverified_observations ?? 0) !== 0) {
    throw new Error("CUTOVER_TON_SAFETY_CHECK_FAILED");
  }

  await db.run(
    "INSERT INTO bankster_runtime_config (config_key, config_value, updated_at) VALUES ('backend_mode', 'sqlite_only', unixepoch()) " +
    "ON CONFLICT(config_key) DO UPDATE SET config_value='sqlite_only', updated_at=excluded.updated_at",
    {}
  );
  return {
    ok: true,
    backendMode: "sqlite_only",
    organizationCount: organizations.length,
    parity,
    ton: {
      creditedDeposits: 0,
      tonLedgerEntries: 0,
      observationsRemainUnverified: true,
      mainnetCreditEnabled: false
    }
  };
}
