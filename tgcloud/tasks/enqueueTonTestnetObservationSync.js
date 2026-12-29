import { cache, db, tasks } from "sdk";

const LOCK_KEY = "bankster:ton:testnet-observation-sweep";
const MAX_PER_SWEEP = 10;
const MIN_AGE_SECONDS = 240;

export default async function () {
  // An import marker does not establish current membership in Neon.
  const mode = await db.get("SELECT config_value FROM bankster_runtime_config WHERE config_key='backend_mode' LIMIT 1", {});
  if (mode?.config_value !== "sqlite_only") return { status: "skipped", reason: "sqlite_not_active", enqueued: 0 };
  if (!await cache.add(LOCK_KEY, 1, { ttl: 240 })) {
    return { status: "skipped", reason: "sweep_already_running", enqueued: 0 };
  }
  try {
    const rows = await db.all(
      "SELECT w.organization_id,w.address,MIN(u.auth_subject) AS auth_subject " +
      "FROM asset_chain_watch_addresses w " +
      "INNER JOIN bankster_migration_runs r ON r.id=w.organization_id AND r.status='complete' " +
      "INNER JOIN organization_memberships m ON m.organization_id=w.organization_id AND m.role IN ('owner','admin','accountant') AND m.deleted_at IS NULL " +
      "INNER JOIN app_users u ON u.id=m.user_id " +
      // Include incomplete backfills as well as completed watches. If a worker
      // exits after persisting observations/cursor but before enqueueing the
      // next page, the next scheduled sweep must rediscover this address.
      "WHERE w.network='ton-testnet' " +
      "AND w.last_seen_at <= unixepoch()-:age AND u.auth_subject GLOB 'telegram:[0-9]*' " +
      "GROUP BY w.organization_id,w.address ORDER BY MIN(w.last_seen_at) ASC,w.organization_id,w.address LIMIT :limit",
      { ":age": MIN_AGE_SECONDS, ":limit": MAX_PER_SWEEP }
    );
    let enqueued = 0;
    for (const row of rows) {
      const telegramUserId = Number(row.auth_subject.slice("telegram:".length));
      if (!Number.isSafeInteger(telegramUserId) || telegramUserId <= 0) continue;
      await tasks.enqueue("syncTonTestnetObservations", {
        organizationId: row.organization_id,
        address: row.address,
        telegramUserId,
        consecutiveFailures: 0
      }, { delay: 0 });
      enqueued += 1;
    }
    return { status: "completed", candidates: rows.length, enqueued };
  } finally {
    try { await cache.delete(LOCK_KEY); } catch {}
  }
}
