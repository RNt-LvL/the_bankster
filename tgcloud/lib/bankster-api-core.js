import { getVerifiedTelegramUserId, matchesVerifiedTelegramIdentity } from "./authorization.js";
import { BANKSTER_BACKEND } from "./backend-config.js";
import { importBanksterOrganizationFromNeon } from "./bankster-neon-import.js";
import { utf8Encode } from "./encoding.js";
import { readB2BFromSQLite } from "./bankster-sqlite-b2b.js";
import { writeB2BToSQLite } from "./bankster-sqlite-b2b-write.js";
import { handleTonTestnetSQLite } from "./ton-testnet-sqlite.js";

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
  const { cache, db, EndpointError, fetch, sql, tasks } = dependencies;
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

  if (sqliteOnly && route === "b2bMigrationImport") {
    return response(200, { imported: false, alreadyCurrent: true, source: "telegram_sqlite" });
  }

  if (sqliteOnly && route.startsWith("b2b")) {
    if (input.method === "GET") {
      const local = await readB2BFromSQLite({ route, query, telegramUserId: verifiedUserId, db });
      if (local !== null) return local;
      if (route === "b2bOrganizations") return { data: [] };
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

  if (route === "b2bMigrationImport") {
    const organizationId = typeof body.organizationId === "string" ? body.organizationId : "";
    const importLock = "bankster:migration:import:" + organizationId;
    if (!await cache.add(importLock, verifiedUserId, { ttl: 600 })) {
      return response(409, { error: "migration_already_in_progress" });
    }
    try {
      return await importBanksterOrganizationFromNeon({
        organizationId,
        initData: input.initData,
        telegramUserId: verifiedUserId,
        fetch,
        db,
        sql
      });
    } finally {
      try { await cache.delete(importLock); } catch {}
    }
  }



  if (db && route.startsWith("b2b") && route !== "b2bMigrationImport") {
    const source = input.method === "GET" ? query : body;
    const organizationId = typeof source.organizationId === "string" ? source.organizationId : "";
    const marker = organizationId ? await db.get(
      "SELECT id FROM bankster_migration_runs WHERE id=:id AND status='complete'",
      { ":id": organizationId }
    ) : null;
    const invitationHash = route === "b2bAcceptInvitation" && typeof body.token === "string"
      ? Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", utf8Encode(body.token))),
          (byte) => byte.toString(16).padStart(2, "0")).join("")
      : null;
    const invitationMarker = invitationHash ? await db.get(
      "SELECT i.id, i.organization_id FROM organization_invitations i INNER JOIN bankster_migration_runs r ON r.id=i.organization_id AND r.status='complete' WHERE i.token_hash=:hash LIMIT 1",
      { ":hash": invitationHash }
    ) : null;
    // Organization lists and the default workspace stay on the complete legacy
    // source during per-organization migration. Only an explicitly selected,
    // fully imported organization is routed to SQLite.
    if (marker || invitationMarker) {
      if (input.method === "GET") {
        const local = await readB2BFromSQLite({ route, query, telegramUserId: verifiedUserId, db });
        if (local !== null) return local;
        // A completed organization must never fall back to Neon: doing so can
        // hide a SQLite parity defect and mix two sources of truth.
        if (marker) return response(503, { error: "sqlite_route_unavailable" });
      } else if (route === "b2bWorkspace" && input.method === "POST") {
        return await writeB2BToSQLite({ route, method: input.method, query, body, telegramUserId: verifiedUserId, db });
      } else {
        const writeOrganizationId = organizationId || invitationMarker?.organization_id || "";
        const writeLock = "bankster:b2b:write:" + writeOrganizationId;
        if (!writeOrganizationId || !await cache.add(writeLock, verifiedUserId, { ttl: 60 })) {
          return response(409, { error: "organization_write_in_progress" });
        }
        try {
          return await writeB2BToSQLite({ route, method: input.method, query, body, telegramUserId: verifiedUserId, db });
        } finally {
          try { await cache.delete(writeLock); } catch {}
        }
      }
    }
  }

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

  if (db && (route === "tonTestnetDeposits" || route === "tonTestnetObservations" || route === "tonTestnetObservationCheck")) {
    const source = input.method === "GET" ? query : body;
    const organizationId = typeof source.organizationId === "string" ? source.organizationId : "";
    const localOrg = organizationId ? await db.get(
      "SELECT id FROM bankster_migration_runs WHERE id=:id AND status='complete'",
      { ":id": organizationId }
    ) : null;
    if (localOrg) {
      return await handleTonTestnetSQLite({
        route, method: input.method, query, body, telegramUserId: verifiedUserId,
        db, fetch, tasks
      });
    }
    if (sqliteOnly) return response(503, { error: "sqlite_route_unavailable" });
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
    if (upstream.ok && typeof payload?.csv === "string") {
      return { csv: payload.csv, filename: payload.filename };
    }
    return response(upstream.status, payload);
  } catch {
    return response(503, { error: "backend_unavailable" });
  }
}
