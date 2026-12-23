import { db } from "sdk";

export default async function () {
  const markers = await db.all(
    "SELECT id FROM bankster_migration_runs WHERE id LIKE 'ton_sqlite_smoke_%' OR id LIKE 'sqlite_smoke_org_%' OR id LIKE 'migration_import_smoke_%'",
    {}
  );
  const organizationIds = markers.map((row) => row.id);
  if (!organizationIds.length) return { ok: true, organizationsRemoved: 0, rowsRemoved: 0 };
  const params = Object.fromEntries(organizationIds.map((id, index) => [":org" + index, id]));
  const users = await db.all(
    "SELECT owner_user_id AS id FROM organizations WHERE id IN (" +
    organizationIds.map((_, index) => ":org" + index).join(",") + ") " +
    "UNION SELECT user_id AS id FROM organization_memberships WHERE organization_id IN (" +
    organizationIds.map((_, index) => ":org" + index).join(",") + ")",
    params
  );
  const tables = [
    "asset_chain_observation_checks", "asset_chain_observations", "asset_chain_watch_addresses",
    "asset_chain_verified_proofs", "asset_ledger_entries", "asset_ledger_transactions",
    "asset_deposits", "asset_accounts", "asset_receive_addresses", "asset_staking_positions",
    "business_invoices", "business_customers", "organization_invitations",
    "organization_audit_events", "organization_memberships"
  ];
  let rowsRemoved = 0;
  for (const table of tables) {
    const before = await db.get(
      "SELECT count(*) AS total FROM " + table + " WHERE organization_id IN (" +
      organizationIds.map((_, index) => ":org" + index).join(",") + ")",
      params
    );
    await db.run(
      "DELETE FROM " + table + " WHERE organization_id IN (" +
      organizationIds.map((_, index) => ":org" + index).join(",") + ")",
      params
    );
    rowsRemoved += Number(before?.total ?? 0);
  }
  await db.run(
    "DELETE FROM bankster_migration_runs WHERE id IN (" + organizationIds.map((_, index) => ":org" + index).join(",") + ")",
    params
  );
  await db.run(
    "DELETE FROM organizations WHERE id IN (" + organizationIds.map((_, index) => ":org" + index).join(",") + ")",
    params
  );
  for (const user of users) {
    if (typeof user.id === "string" && (user.id.startsWith("sqlite_smoke_") || user.id.startsWith("tg_900000") || user.id.startsWith("tg_migration_owner_") || user.id.startsWith("tg_migration_member_"))) {
      await db.run("DELETE FROM app_users WHERE id=:id", { ":id": user.id });
    }
  }
  return { ok: true, organizationsRemoved: organizationIds.length, rowsRemoved };
}
