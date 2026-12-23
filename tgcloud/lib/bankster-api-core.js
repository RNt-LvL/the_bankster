import { getVerifiedTelegramUserId, matchesVerifiedTelegramIdentity } from "./authorization.js";
import { BANKSTER_BACKEND } from "./backend-config.js";
import { importBanksterOrganizationFromNeon } from "./bankster-neon-import.js";
import { readB2BFromSQLite } from "./bankster-sqlite-b2b.js";
import { writeB2BToSQLite } from "./bankster-sqlite-b2b-write.js";
import { handleTonTestnetSQLite } from "./ton-testnet-sqlite.js";
import { readB2BFromSQLite } from "./bankster-sqlite-b2b.js";
import { writeB2BToSQLite } from "./bankster-sqlite-b2b-write.js";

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

  if (route.startsWith("b2b") && route !== "b2bMigrationImport" && input.method === "GET") {
    const localResult = await readB2BFromSQLite({ route, query, telegramUserId: verifiedUserId, db });
    if (localResult !== null) return localResult;
  }
  if (route.startsWith("b2b") && route !== "b2bMigrationImport" && input.method !== "GET") {
    const localResult = await writeB2BToSQLite({
      route, method: input.method, query, body, telegramUserId: verifiedUserId, db
    });
    if (localResult !== null) return localResult;
  }

  if (route === "b2bMigrationImport") {
    return await importBanksterOrganizationFromNeon({
      organizationId: body.organizationId,
      initData: input.initData,
      telegramUserId: verifiedUserId,
      fetch,
      db,
      sql
    });
  }

  if (db && route.startsWith("b2b") && route !== "b2bMigrationImport") {
    const localQuery = input.method === "GET" ? query : body;
    const organizationId = typeof localQuery.organizationId === "string" ? localQuery.organizationId : "";
    const marker = organizationId ? await db.get(
      "SELECT id FROM bankster_migration_runs WHERE id = :id",
      { ":id": organizationId }
    ) : null;
    const invitationHash = route === "b2bAcceptInvitation" && typeof body.token === "string"
      ? Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body.token))),
          (byte) => byte.toString(16).padStart(2, "0")).join("")
      : null;
    const invitationMigrated = invitationHash ? await db.get(
      "SELECT i.id FROM organization_invitations i INNER JOIN bankster_migration_runs r ON r.id=i.organization_id WHERE i.token_hash=:hash LIMIT 1",
      { ":hash": invitationHash }
    ) : null;
    const shouldUseLocal = marker !== null || invitationMigrated !== null || (
      (route === "b2bOrganizations" || route === "b2bWorkspace") &&
      (await db.get(
        "SELECT 1 AS found FROM organization_memberships m INNER JOIN app_users u ON u.id=m.user_id " +
        "INNER JOIN bankster_migration_runs r ON r.id=m.organization_id WHERE u.auth_subject=:subject LIMIT 1",
        { ":subject": "telegram:" + verifiedUserId }
      )) !== null
    );
    if (shouldUseLocal) {
      if (input.method === "GET") {
        const local = await readB2BFromSQLite({ route, query, telegramUserId: verifiedUserId, db });
        if (local !== null) return local;
      } else {
        return await writeB2BToSQLite({ route, method: input.method, query, body, telegramUserId: verifiedUserId, db });
      }
    }
  }


  if (db && (route === "tonTestnetDeposits" || route === "tonTestnetObservations")) {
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
    if (route === "tonTestnetDeposits" && input.method === "POST" && upstream.ok &&
        payload?.data?.historyPageComplete === false) {
      let cacheKey = null;
      try {
        const jobId = crypto.randomUUID();
        cacheKey = "bankster:sync:initData:" + jobId;
        await cache.set(cacheKey, input.initData, { ttl: 86400 });
        await tasks.enqueue("syncTonTestnetObservations", {
          jobId,
          organizationId: body.organizationId,
          address: payload.data.address,
          consecutiveFailures: 0
        }, { delay: 2 });
        payload.data.backgroundSyncQueued = true;
      } catch {
        if (cacheKey) {
          try { await cache.delete(cacheKey); } catch {}
        }
        payload.data.backgroundSyncQueued = false;
      }
    }
    return response(upstream.status, payload);
  } catch {
    return response(503, { error: "backend_unavailable" });
  }
}
