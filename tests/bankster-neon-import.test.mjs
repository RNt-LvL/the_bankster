import test from "node:test";
import assert from "node:assert/strict";
import { digestBanksterExport } from "../tgcloud/lib/bankster-neon-import.js";

test("Neon export digest ignores the volatile export timestamp", async () => {
  const base = {
    schemaVersion: 1,
    organization: { id: "org-1", name: "Bankster", owner_user_id: "user-1" },
    tables: { app_users: [{ id: "user-1", auth_subject: "telegram:123" }], business_customers: [] },
    counts: { app_users: 1, business_customers: 0 },
    exportedAt: "2026-12-23T00:00:00.000Z"
  };
  const later = { ...base, exportedAt: "2026-12-23T12:00:00.000Z" };
  assert.equal(await digestBanksterExport(base), await digestBanksterExport(later));
});

test("Neon export digest changes when source rows change", async () => {
  const base = {
    schemaVersion: 1,
    organization: { id: "org-1", name: "Bankster", owner_user_id: "user-1" },
    tables: { app_users: [{ id: "user-1", auth_subject: "telegram:123" }], business_customers: [] },
    counts: { app_users: 1, business_customers: 0 },
    exportedAt: "2026-12-23T00:00:00.000Z"
  };
  const changed = {
    ...base,
    tables: { ...base.tables, business_customers: [{ id: "customer-1", name: "Acme" }] },
    counts: { app_users: 1, business_customers: 1 }
  };
  assert.notEqual(await digestBanksterExport(base), await digestBanksterExport(changed));
});

import { verifyOrganizationReplica } from "../tgcloud/lib/bankster-neon-import.js";
test("owner check compares content, denies mismatched identity, never writes or returns records", async () => {
  const organization = { id: "org", name: "Private", owner_user_id: "u" };
  const user = { id: "u", auth_subject: "telegram:42" };
  const membership = { organization_id: "org", user_id: "u", role: "owner" };
  const tables = { app_users: [user], organization_memberships: [membership], business_customers: [{ id: "c", organization_id: "org", name: "Client" }] };
  for (const name of ["business_invoices", "organization_audit_events", "organization_invitations", "asset_accounts", "asset_ledger_transactions", "asset_ledger_entries", "asset_chain_watch_addresses", "asset_chain_observations", "asset_chain_observation_checks", "asset_chain_verified_proofs", "asset_deposits", "asset_receive_addresses", "asset_staking_positions"]) tables[name] = [];
  let local = "Client";
  let marker = "complete";
  const db = { async get(query) {
    assert.match(query, /^SELECT /);
    if (query.includes("bankster_migration_runs")) return { status: marker };
    if (query.includes("count(*)")) return { total: tables[query.split(" FROM ")[1].split(" ")[0]].length };
    if (query.includes("FROM organizations ")) return organization;
    if (query.includes("FROM app_users ")) return user;
    if (query.includes("FROM organization_memberships ")) return { ...membership, id: "org:u" };
    if (query.includes("FROM business_customers ")) return { ...tables.business_customers[0], name: local };
    throw Error("unexpected read");
  } };
  const verify = telegramUserId => verifyOrganizationReplica({ organizationId: "org", initData: "signed", telegramUserId, db,
    fetch: async () => ({ ok: true, json: async () => ({ identity: { telegramUserId: 42 }, data: { schemaVersion: 1, organization, tables } }) }) });
  assert.equal((await verify(43)).status, 403);
  assert.deepEqual((await verify(42)).payload, { matches: true, organizationId: "org" });
  marker = "importing";
  assert.deepEqual((await verify(42)).payload, { error: "replica_not_ready" });
  marker = "complete";
  local = "Edited";
  assert.deepEqual((await verify(42)).payload, { error: "replica_mismatch" });
});


test("owner comparison distinguishes safe source failures without reading SQLite or leaking upstream details", async () => {
  for (const [status, error, expected] of [
    [401, "unauthorized", "replica_session_rejected"],
    [403, "owner_required", "owner_required"],
    [404, "route_not_supported", "replica_export_not_deployed"],
    [413, "migration_export_too_large", "replica_source_too_large"],
    [429, "too_many_requests", "retry_later"],
    [503, "internal error containing synthetic data", "replica_source_unavailable"],
  ]) {
    const result = await verifyOrganizationReplica({ organizationId: "org", initData: "signed", telegramUserId: 42,
      db: { async get() { assert.fail("A failed export must not read SQLite"); } },
      fetch: async () => Response.json({ error, table: "internal", secret: "synthetic" }, { status }) });
    assert.deepEqual(result.payload, { error: expected });
  }
});
