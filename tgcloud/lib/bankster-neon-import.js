import { utf8Encode } from "./encoding.js";
import { BANKSTER_BACKEND } from "./backend-config.js";
const SOURCE_TABLES = Object.freeze({
  business_customers: ["id", "organization_id", "name", "email", "created_by_user_id", "updated_by_user_id", "deleted_at", "deleted_by_user_id", "created_at", "updated_at"],
  business_invoices: ["id", "organization_id", "customer_id", "amount", "currency", "status", "description", "due_date", "created_by_user_id", "created_at", "updated_at", "voided_by_user_id"],
  organization_audit_events: ["id", "organization_id", "actor_user_id", "event_type", "subject_type", "subject_id", "metadata", "created_at"],
  organization_invitations: ["id", "organization_id", "token_hash", "role", "created_by_user_id", "created_at", "expires_at", "accepted_at", "accepted_by_user_id", "revoked_at", "revoked_by_user_id"],
  asset_accounts: ["id", "organization_id", "owner_user_id", "asset_code", "network", "account_kind", "created_at"],
  asset_ledger_transactions: ["id", "organization_id", "idempotency_key", "operation_type", "reference", "metadata", "created_at"],
  asset_ledger_entries: ["id", "organization_id", "transaction_id", "account_id", "asset_code", "network", "direction", "amount_atomic", "created_at"],
  asset_chain_watch_addresses: ["id", "organization_id", "network", "address", "first_seen_at", "last_seen_at", "history_cursor_lt", "history_cursor_hash", "history_cursor_updated_at", "history_backfill_complete"],
  asset_chain_observations: ["id", "organization_id", "watch_address_id", "network", "transaction_hash", "logical_time", "source_address", "destination_address", "amount_atomic", "block_utime", "observed_at", "finality_status"],
  asset_chain_observation_checks: ["id", "organization_id", "observation_id", "provider", "check_result", "checked_at"],
  asset_chain_verified_proofs: ["id", "organization_id", "asset_code", "network", "transaction_hash", "logical_time", "destination_address", "amount_atomic", "shard_block_root_hash", "masterchain_root_hash", "masterchain_seqno", "proof_digest", "verifier_version", "verified_at"],
  asset_deposits: ["id", "organization_id", "account_id", "asset_code", "network", "deposit_address", "transaction_hash", "message_index", "amount_atomic", "confirmations", "status", "ledger_transaction_id", "observed_at", "updated_at", "verified_proof_id"],
  asset_receive_addresses: ["id", "organization_id", "account_id", "network", "address", "derivation_reference", "created_at"],
  asset_staking_positions: ["id", "organization_id", "account_id", "asset_code", "network", "principal_atomic", "reward_atomic", "status", "starts_at", "unbonding_ends_at", "created_at", "updated_at"]
});

const TIMESTAMP_COLUMNS = new Set([
  "created_at", "updated_at", "joined_at", "expires_at", "accepted_at", "revoked_at", "deleted_at",
  "first_seen_at", "last_seen_at", "history_cursor_updated_at", "observed_at",
  "checked_at", "verified_at", "starts_at", "unbonding_ends_at"
]);
const JSON_COLUMNS = new Set(["metadata"]);
const BOOL_COLUMNS = new Set(["history_backfill_complete"]);

function convert(column, value) {
  if (value === undefined || value === null) return null;
  if (TIMESTAMP_COLUMNS.has(column)) {
    const millis = typeof value === "number" ? value : Date.parse(value);
    if (!Number.isFinite(millis)) throw new Error("INVALID_SOURCE_TIMESTAMP:" + column);
    return Math.floor(millis / 1000);
  }
  if (JSON_COLUMNS.has(column)) return typeof value === "string" ? value : JSON.stringify(value ?? {});
  if (BOOL_COLUMNS.has(column)) return value === true || value === 1 ? 1 : 0;
  if (column === "amount" || column === "amount_atomic" || column === "principal_atomic" || column === "reward_atomic") {
    return String(value);
  }
  return value;
}

function comparable(column, value) {
  if (value === null || value === undefined) return null;
  if (JSON_COLUMNS.has(column)) {
    if (typeof value === "string") {
      try { return JSON.stringify(JSON.parse(value)); } catch { return value; }
    }
    try { return JSON.stringify(value); } catch { return String(value); }
  }
  if (column === "amount" || column === "amount_atomic" || column === "principal_atomic" || column === "reward_atomic") return String(value);
  if (TIMESTAMP_COLUMNS.has(column)) return Number(value);
  if (BOOL_COLUMNS.has(column)) return value === true || value === 1 ? 1 : 0;
  if (typeof value === "number" || typeof value === "bigint") return String(value);
  return value;
}

async function verifyRow(db, tableName, columns, row, keyColumns) {
  const values = {};
  const predicates = keyColumns.map((column, index) => {
    const key = ":k" + index;
    values[key] = convert(column, row[column]);
    return column + " = " + key;
  });
  const selected = await db.get(
    "SELECT " + columns.join(", ") + " FROM " + tableName + " WHERE " + predicates.join(" AND ") + " LIMIT 1",
    values
  );
  if (!selected) return false;
  return columns.every((column) =>
    comparable(column, selected[column]) === comparable(column, convert(column, row[column]))
  );
}

async function insertIgnore(db, tableName, columns, row) {
  const values = {};
  const placeholders = [];
  for (let i = 0; i < columns.length; i += 1) {
    const column = columns[i];
    const key = ":p" + i;
    placeholders.push(key);
    values[key] = convert(column, row[column]);
  }
  const query = "INSERT INTO " + tableName + " (" + columns.join(", ") + ") VALUES (" +
    placeholders.join(", ") + ") ON CONFLICT DO NOTHING";
  await db.run(query, values);
}

async function countFor(db, tableName, organizationId) {
  const row = await db.get(
    "SELECT count(*) AS total FROM " + tableName + " WHERE organization_id = :org",
    { ":org": organizationId }
  );
  return Number(row?.total ?? 0);
}

async function digestExport(data) {
  const bytes = utf8Encode(JSON.stringify(data));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function digestBanksterExport(exported) {
  const { exportedAt: _exportedAt, ...stableExport } = exported;
  return digestExport(stableExport);
}

export async function importBanksterOrganizationFromNeon({ organizationId, initData, telegramUserId, fetch, db, sql }) {
  if (typeof organizationId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(organizationId) ||
      typeof initData !== "string" || initData.length < 1 || initData.length > 8192) {
    return { status: 400, payload: { error: "invalid_migration_request" } };
  }

  const response = await fetch(BANKSTER_BACKEND.baseUrl + "/v1/b2b/dispatch", {
    method: "POST",
    headers: { "content-type": "application/json", "accept": "application/json" },
    cache: "no-store",
    body: JSON.stringify({
      initData, route: "b2bMigrationExport", method: "GET",
      query: { organizationId }, body: {}
    })
  });
  let payload;
  try { payload = await response.json(); } catch { return { status: 503, payload: { error: "migration_export_unavailable" } }; }
  if (!response.ok || !payload?.data?.organization || !payload?.data?.tables || payload?.identity?.telegramUserId !== telegramUserId) {
    return { status: response.status || 503, payload: { error: payload?.error ?? "migration_export_unavailable" } };
  }

  const exported = payload.data;
  if (exported.schemaVersion !== 1 || exported.organization.id !== organizationId ||
      !Array.isArray(exported.tables.app_users) || !Array.isArray(exported.tables.organization_memberships)) {
    return { status: 502, payload: { error: "invalid_migration_export" } };
  }
  const ownerUser = exported.tables.app_users.find((row) => row.id === exported.organization.owner_user_id);
  const ownerMembership = exported.tables.organization_memberships.find((row) =>
    row.organization_id === organizationId && row.user_id === exported.organization.owner_user_id && row.role === "owner" && row.deleted_at == null);
  const userSubjects = exported.tables.app_users.map((row) => row.auth_subject);
  if (!ownerUser || ownerUser.auth_subject !== "telegram:" + telegramUserId || !ownerMembership ||
      new Set(userSubjects).size !== userSubjects.length) {
    return { status: 403, payload: { error: "migration_owner_identity_mismatch" } };
  }
  const digest = await digestBanksterExport(exported);
  const existing = await db.get(sql`SELECT source_digest, status FROM bankster_migration_runs WHERE id = ${organizationId}`);
  if (existing?.source_digest === digest && existing.status === "complete") {
    // A marker authenticates the old export, not the current local rows.
    if (!await matchesReplica(db, organizationId, exported)) {
      return { status: 409, payload: { error: "replica_mismatch" } };
    }
    return { status: 200, payload: { imported: false, alreadyCurrent: true, organizationId, counts: exported.counts } };
  }
  if (existing?.status === "complete" && existing.source_digest !== digest) {
    return { status: 409, payload: { error: "source_changed_after_migration" } };
  }
  if (existing?.status === "importing" && existing.source_digest !== digest) {
    return { status: 409, payload: { error: "source_changed_during_import" } };
  }
  if (existing && !["importing", "complete"].includes(existing.status)) {
    return { status: 409, payload: { error: "invalid_migration_marker_state" } };
  }

  if (!existing) {
    await db.run(sql`INSERT INTO bankster_migration_runs
      (id, source_version, source_digest, status, row_counts, imported_at)
      VALUES (${organizationId}, 1, ${digest}, 'importing', '{}', unixepoch()) ON CONFLICT(id) DO NOTHING`);
  }
  const activeMarker = await db.get(sql`SELECT source_digest,status FROM bankster_migration_runs WHERE id = ${organizationId}`);
  if (activeMarker?.status !== "importing" || activeMarker.source_digest !== digest) {
    return { status: 409, payload: { error: "migration_already_in_progress_or_changed" } };
  }

  const users = exported.tables.app_users;
  for (const row of users) {
    await insertIgnore(db, "app_users", ["id", "auth_subject", "email", "display_name", "created_at", "updated_at"], row);
    const local = await db.get(sql`SELECT id FROM app_users WHERE auth_subject = ${row.auth_subject}`);
    const userColumns = ["id", "auth_subject", "email", "display_name", "created_at", "updated_at"];
    if (!local || local.id !== row.id || !await verifyRow(db, "app_users", userColumns, row, ["id"])) {
      return { status: 409, payload: { error: "migration_user_identity_conflict" } };
    }
  }

  const organization = exported.organization;
  await insertIgnore(db, "organizations", ["id", "name", "owner_user_id", "updated_by_user_id", "created_at", "updated_at"], organization);
  const localOrg = await db.get(sql`SELECT owner_user_id FROM organizations WHERE id = ${organizationId}`);
  if (!localOrg || localOrg.owner_user_id !== organization.owner_user_id ||
      !await verifyRow(db, "organizations", ["id", "name", "owner_user_id", "updated_by_user_id", "created_at", "updated_at"], organization, ["id"])) {
    return { status: 409, payload: { error: "migration_organization_conflict" } };
  }

  for (const row of exported.tables.organization_memberships) {
    const membership = { ...row, id: row.organization_id + ":" + row.user_id };
    const columns = ["id", "organization_id", "user_id", "role", "invited_by_user_id", "joined_at", "updated_by_user_id", "deleted_at", "deleted_by_user_id", "created_at"];
    await insertIgnore(db, "organization_memberships", columns, membership);
    if (!await verifyRow(db, "organization_memberships", columns, membership, ["organization_id", "user_id"])) {
      return { status: 409, payload: { error: "migration_membership_parity_failed" } };
    }
  }
  for (const [tableName, columns] of Object.entries(SOURCE_TABLES)) {
    for (const row of exported.tables[tableName] ?? []) {
      await insertIgnore(db, tableName, columns, row);
      const keyColumns = ["id"];
      if (!await verifyRow(db, tableName, columns, row, keyColumns)) {
        return { status: 409, payload: { error: "migration_row_parity_failed", table: tableName } };
      }
    }
  }

  const expected = { ...(exported.counts ?? {}), organizations: 1 };
  const actual = {};
  actual.app_users = users.length;
  for (const tableName of Object.keys(SOURCE_TABLES)) {
    actual[tableName] = await countFor(db, tableName, organizationId);
  }
  actual.organization_memberships = await countFor(db, "organization_memberships", organizationId);
  actual.business_customers = await countFor(db, "business_customers", organizationId);
  actual.business_invoices = await countFor(db, "business_invoices", organizationId);
  actual.organization_audit_events = await countFor(db, "organization_audit_events", organizationId);
  actual.organization_invitations = await countFor(db, "organization_invitations", organizationId);
  actual.organizations = Number((await db.get(sql`SELECT count(*) AS total FROM organizations WHERE id = ${organizationId}`))?.total ?? 0);
  const mismatches = Object.entries(expected).filter(([name, count]) => {
    if (name === "app_users") return false;
    return actual[name] !== Number(count);
  });
  if (mismatches.length) {
    return { status: 409, payload: { error: "migration_count_mismatch", mismatches: mismatches.map(([table]) => table) } };
  }

  await db.run(sql`UPDATE bankster_migration_runs
    SET source_version = 1, source_digest = ${digest}, status = 'complete',
        row_counts = ${JSON.stringify(actual)}, imported_at = unixepoch()
    WHERE id = ${organizationId} AND status = 'importing' AND source_digest = ${digest}`);
  const completed = await db.get(sql`SELECT status,source_digest FROM bankster_migration_runs WHERE id = ${organizationId}`);
  if (completed?.status !== "complete" || completed.source_digest !== digest) {
    return { status: 409, payload: { error: "migration_completion_marker_failed" } };
  }
  return { status: 200, payload: { imported: true, organizationId, digest, counts: actual } };
}

// Read both stores without performing an import or exposing source records to the client.
export async function verifyOrganizationReplica({ organizationId, initData, telegramUserId, fetch, db }) {
  const mismatch = { status: 409, payload: { error: "replica_mismatch" } };
  if (typeof organizationId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(organizationId)) {
    return { status: 400, payload: { error: "invalid_organization" } };
  }
  let reply, result;
  try {
    reply = await fetch(BANKSTER_BACKEND.baseUrl + "/v1/b2b/dispatch", {
      method: "POST", headers: { "content-type": "application/json", "accept": "application/json" }, cache: "no-store",
      body: JSON.stringify({ initData, route: "b2bMigrationExport", method: "GET", query: { organizationId }, body: {} })
    });
    result = await reply.json();
  } catch { return { status: 503, payload: { error: "replica_source_unavailable" } }; }
  if (!reply.ok) {
    if (reply.status === 401 && result?.error === "unauthorized") return { status: 401, payload: { error: "replica_session_rejected" } };
    if (result?.error === "owner_required" || result?.error === "organization_not_found") return { status: 403, payload: { error: "owner_required" } };
    if (reply.status === 413) return { status: 413, payload: { error: "replica_source_too_large" } };
    if (reply.status === 429) return { status: 429, payload: { error: "retry_later" } };
    const code = result?.error === "route_not_supported" ? "replica_export_not_deployed" : "replica_source_unavailable";
    return { status: 503, payload: { error: code } };
  }
  const source = result?.data;
  const ownerId = source?.organization?.owner_user_id;
  const users = source?.tables?.app_users;
  const members = source?.tables?.organization_memberships;
  if (result?.identity?.telegramUserId !== telegramUserId || source?.schemaVersion !== 1 ||
      source.organization?.id !== organizationId || !ownerId || !Array.isArray(users) || !Array.isArray(members) ||
      !users.some(u => u.id === ownerId && u.auth_subject === "telegram:" + telegramUserId) ||
      !members.some(m => m.user_id === ownerId && m.role === "owner" && m.organization_id === organizationId && m.deleted_at == null)) {
    return { status: 403, payload: { error: "owner_required" } };
  }
  const marker = await db.get("SELECT status FROM bankster_migration_runs WHERE id=:org", { ":org": organizationId });
  if (marker?.status !== "complete") return { status: 409, payload: { error: "replica_not_ready" } };
  if (!await matchesReplica(db, organizationId, source)) return mismatch;
  return { status: 200, payload: { matches: true, organizationId } };
}

async function matchesReplica(db, organizationId, source) {
  const {app_users: users, organization_memberships: members} = source.tables;
  if (!await verifyRow(db, "organizations",
      ["id", "name", "owner_user_id", "updated_by_user_id", "created_at", "updated_at"], source.organization, ["id"])) return false;
  for (const user of users) {
    if (!await verifyRow(db, "app_users", ["id", "auth_subject", "email", "display_name", "created_at", "updated_at"], user, ["id"])) return false;
  }
  if (await countFor(db, "organization_memberships", organizationId) !== members.length) return false;
  for (const member of members) {
    const row = { ...member, id: organizationId + ":" + member.user_id };
    if (!await verifyRow(db, "organization_memberships", ["id", "organization_id", "user_id", "role", "invited_by_user_id", "joined_at", "updated_by_user_id", "deleted_at", "deleted_by_user_id", "created_at"], row, ["organization_id", "user_id"])) return false;
  }
  for (const [table, columns] of Object.entries(SOURCE_TABLES)) {
    const rows = source.tables[table];
    if (!Array.isArray(rows) || await countFor(db, table, organizationId) !== rows.length) return false;
    for (const row of rows) {
      if (row.organization_id !== organizationId || !await verifyRow(db, table, columns, row, ["id"])) return false;
    }
  }
  return true;
}
