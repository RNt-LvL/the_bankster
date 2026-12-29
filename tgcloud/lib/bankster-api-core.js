import { guardTestnetWrites } from "./ton-testnet-write-guard.js";
import { getVerifiedTelegramUserId, matchesVerifiedTelegramIdentity } from "./authorization.js";
import { BANKSTER_BACKEND } from "./backend-config.js";
import { utf8Encode } from "./encoding.js";
import { readB2BFromSQLite } from "./bankster-sqlite-b2b.js";
import { writeB2BToSQLite } from "./bankster-sqlite-b2b-write.js";
import { handleTonTestnetSQLite } from "./ton-testnet-sqlite.js";

import { verifyOrganizationReplica } from "./bankster-neon-import.js";

const NEON_API = BANKSTER_BACKEND.baseUrl;
const ALLOWED_METHODS = Object.freeze({
  b2bWorkspace: ["GET", "POST"],
  b2bOrganizations: ["GET"],
  b2bCustomers: ["GET", "POST", "PATCH", "DELETE"],
  b2bInvoices: ["GET", "POST", "PATCH"],
  b2bAudit: ["GET"],
  b2bMembers: ["GET", "PATCH", "DELETE"],
  b2bInvitations: ["GET", "POST", "DELETE"],
  b2bAcceptInvitation: ["POST"],
  b2bTransferOwnership: ["POST"],
  b2bMigrationImport: ["POST"],
  tonTestnetDeposits: ["GET", "POST"],
  tonTestnetObservations: ["GET"],
  tonTestnetObservationCheck: ["POST"]
});
const ROUTES = new Set(Object.keys(ALLOWED_METHODS));

function response(status, payload) {
  return { status, payload };
}

export async function dispatchBanksterApiCore(route, input, ctx, dependencies) {
  const { cache, db, EndpointError, fetch, tasks } = dependencies;
  const verifiedUserId = getVerifiedTelegramUserId(ctx);
  if (verifiedUserId === null) {
    throw new EndpointError("A verified Telegram user is required.", { code: "TELEGRAM_USER_REQUIRED" });
  }
  if (!ROUTES.has(route) || !input || typeof input !== "object" || Array.isArray(input) ||
      !ALLOWED_METHODS[route].includes(input.method)) {
    return response(501, { error: "endpoint_not_migrated" });
  }
  if (typeof input.initData !== "string" || input.initData.length < 1 || input.initData.length > 8192) {
    return response(401, { error: "telegram_init_data_required" });
  }
  const query = input.query && typeof input.query === "object" && !Array.isArray(input.query) ? input.query : {};
  const body = input.body && typeof input.body === "object" && !Array.isArray(input.body) ? input.body : {};
  const backendMode = db ? await db.get(
    "SELECT config_value FROM bankster_runtime_config WHERE config_key='backend_mode' LIMIT 1",
    {}
  ) : null;
  const sqliteOnly = backendMode?.config_value === "sqlite_only";

  if (route === "b2bMigrationImport" && body.verifyOnly === true) {
    if (sqliteOnly) return response(409, { error: "sqlite_already_active" });
    try {
      if (!await cache.add("bankster:parity:" + verifiedUserId, "1", { ttl: 30 })) {
        return response(429, { error: "retry_later" });
      }
      return await verifyOrganizationReplica({ organizationId: body.organizationId, initData: input.initData, telegramUserId: verifiedUserId, fetch, db });
    } catch { return response(503, { error: "replica_verification_unavailable" }); }
  }
  if (sqliteOnly && route === "b2bMigrationImport") {
    return response(200, { imported: false, alreadyCurrent: true, source: "telegram_sqlite" });
  }

  if (sqliteOnly && route.startsWith("b2b")) {
    if (input.method === "GET") {
      const local = await readB2BFromSQLite({ route, query, telegramUserId: verifiedUserId, db });
      if (local !== null) return local;
      return response(503, { error: "sqlite_route_unavailable" });
    }
    const writeScope = typeof body.organizationId === "string" && body.organizationId
      ? body.organizationId
      : route === "b2bAcceptInvitation" ? "invitation" : "workspace";
    const writeLock = "bankster:b2b:sqlite-only:" + writeScope;
    if (!await cache.add(writeLock, verifiedUserId, { ttl: 60 })) {
      return response(409, { error: "organization_write_in_progress" });
    }
    try {
      const local = await writeB2BToSQLite({
        route, method: input.method, query, body, telegramUserId: verifiedUserId, db
      });
      return local ?? response(503, { error: "sqlite_route_unavailable" });
    } finally {
      try { await cache.delete(writeLock); } catch {}
    }
  }

  // Neon is the canonical B2B store in neon_fallback mode. Keep the legacy
  // import endpoint as a safe no-op so stale clients cannot copy records into
  // Telegram SQLite and create a second, divergent source of truth.
  if (route === "b2bMigrationImport") {
    return response(200, { imported: false, alreadyCurrent: true, source: "neon_primary" });
  }

  // SQLite is used only by the explicit sqlite_only mode above.

  if (route.startsWith("tonTestnet")) {
    const rateScope = String(query.organizationId ?? body.organizationId ?? "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32);
    const rateTarget = String(query.address ?? body.address ?? query.transactionHash ?? body.transactionHash ?? "").replace(/[^A-Za-z0-9_./:-]/g, "_").slice(-48);
    const rateKey = "bankster:rate:" + route + ":" + rateScope + ":" + rateTarget;
    try {
      if (!await cache.add(rateKey, 1, { ttl: 3 })) return response(429, { error: "too_many_requests" });
    } catch {
      // Cache is a best-effort edge throttle; backend authorization and bounds remain mandatory.
    }
  }

  if (sqliteOnly && (route === "tonTestnetDeposits" || route === "tonTestnetObservations" || route === "tonTestnetObservationCheck")) {
    const source = input.method === "GET" ? query : body;
    const organizationId = typeof source.organizationId === "string" ? source.organizationId : "";
    const localOrg = organizationId ? await db.get(
      "SELECT id FROM bankster_migration_runs WHERE id=:id AND status='complete'",
      { ":id": organizationId }
    ) : null;
    if (localOrg) {
      return await handleTonTestnetSQLite({
        route, method: input.method, query, body, telegramUserId: verifiedUserId,
        db: guardTestnetWrites(db, organizationId, verifiedUserId), fetch, tasks
      });
    }
    return response(503, { error: "sqlite_route_unavailable" });
  }

  try {
    const upstream = await fetch(NEON_API + "/v1/b2b/dispatch", {
      method: "POST",
      headers: { "content-type": "application/json", "accept": "application/json" },
      cache: "no-store",
      body: JSON.stringify({ initData: input.initData, route, method: input.method, query, body })
    });
    let payload;
    try { payload = await upstream.json(); }
    catch { return response(503, { error: "backend_unavailable" }); }
    const returnedId = payload?.identity?.telegramUserId;
    if (upstream.ok && (!matchesVerifiedTelegramIdentity(ctx, payload) || returnedId !== verifiedUserId)) {
      return response(401, { error: "telegram_identity_mismatch" });
    }
    // Neon wraps testnet results; the Mini App expects the same shape as SQLite.
    if (upstream.ok && route.startsWith("tonTestnet")) {
      const data = payload.data;
      if (!data || typeof data !== "object" || Array.isArray(data) ||
          data.observationOnly !== true || data.ledgerCredited !== false || data.network !== "ton-testnet") {
        return response(503, { error: "invalid_testnet_response" });
      }
      return response(upstream.status, { ...data, identity: payload.identity });
    }
    if (upstream.ok && typeof payload?.csv === "string") {
      return { csv: payload.csv, filename: payload.filename };
    }
    return response(upstream.status, payload);
  } catch {
    return response(503, { error: "backend_unavailable" });
  }
}
