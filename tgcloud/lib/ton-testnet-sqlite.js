import { normalizeTonAddress } from "./ton-address.js";

function isRecord(value) { return value !== null && typeof value === "object" && !Array.isArray(value); }

export function parseTonTestnetPage(payload, address) {
  const expected = normalizeTonAddress(address);
  if (!expected || !isRecord(payload) || payload.ok !== true || !Array.isArray(payload.result) || payload.result.length > 100) return null;
  const transfers = [];
  const seen = new Set();
  for (const candidate of payload.result) {
    if (!isRecord(candidate) || !isRecord(candidate.transaction_id) || !isRecord(candidate.in_msg)) continue;
    const hash = candidate.transaction_id.hash;
    const value = candidate.in_msg.value;
    const destination = normalizeTonAddress(candidate.in_msg.destination);
    if (typeof hash !== "string" || hash.length < 16 || hash.length > 128 || !/^[A-Za-z0-9_+/=-]+$/.test(hash) ||
        (typeof value !== "string" && !(typeof value === "number" && Number.isSafeInteger(value))) ||
        !/^\d+$/.test(String(value)) || BigInt(String(value)) <= 0n || destination !== expected || seen.has(hash)) continue;
    seen.add(hash);
    const rawLt = candidate.transaction_id.lt;
    const logicalTime = (typeof rawLt === "string" && /^\d{1,24}$/.test(rawLt)) ||
      (typeof rawLt === "number" && Number.isSafeInteger(rawLt) && rawLt >= 0) ? String(rawLt) : null;
    const timestamp = Number.isSafeInteger(candidate.utime) && candidate.utime > 0 ? candidate.utime : null;
    transfers.push({ transactionHash: hash, logicalTime, timestamp, source: normalizeTonAddress(candidate.in_msg.source), destination: expected, amountNano: String(value) });
  }
  const last = payload.result.at(-1);
  let cursor = null;
  if (payload.result.length > 0 && isRecord(last) && isRecord(last.transaction_id) &&
      typeof last.transaction_id.lt === "string" && /^\d{1,24}$/.test(last.transaction_id.lt) &&
      typeof last.transaction_id.hash === "string" && /^[A-Za-z0-9_+/=-]{16,128}$/.test(last.transaction_id.hash)) {
    cursor = { lt: last.transaction_id.lt, hash: last.transaction_id.hash };
  }
  return { transfers, transactionCount: payload.result.length, cursor };
}

export async function fetchTonTestnetPage(address, cursor, fetchImpl) {
  const normalized = normalizeTonAddress(address);
  if (!normalized) return null;
  const url = new URL("https://testnet.toncenter.com/api/v2/getTransactions");
  url.searchParams.set("address", normalized);
  url.searchParams.set("limit", "100");
  if (cursor?.lt && cursor?.hash) { url.searchParams.set("lt", cursor.lt); url.searchParams.set("hash", cursor.hash); }
  let response;
  try { response = await fetchImpl(url, { headers: { accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(8000) }); }
  catch { return null; }
  if (!response.ok) return null;
  let payload;
  try { payload = await response.json(); } catch { return null; }
  return parseTonTestnetPage(payload, normalized);
}

export async function persistTonTestnetPage({ db, organizationId, address, page }) {
  const normalized = normalizeTonAddress(address);
  if (!normalized || !page || !Array.isArray(page.transfers)) throw new Error("INVALID_TON_TESTNET_PAGE");
  const existing = await db.get(
    "SELECT id FROM asset_chain_watch_addresses WHERE organization_id=:org AND network='ton-testnet' AND address=:address LIMIT 1",
    { ":org": organizationId, ":address": normalized }
  );
  const watchId = existing?.id ?? crypto.randomUUID();
  if (!existing) await db.run(
    "INSERT INTO asset_chain_watch_addresses (id,organization_id,network,address,first_seen_at,last_seen_at,history_backfill_complete) VALUES (:id,:org,'ton-testnet',:address,unixepoch(),unixepoch(),0)",
    { ":id": watchId, ":org": organizationId, ":address": normalized }
  );
  let inserted = 0;
  for (const transfer of page.transfers) {
    const id = normalized + ":" + transfer.transactionHash;
    const result = await db.run(
      "INSERT INTO asset_chain_observations (id,organization_id,watch_address_id,network,transaction_hash,logical_time,source_address,destination_address,amount_atomic,block_utime,observed_at,finality_status) " +
      "VALUES (:id,:org,:watch,'ton-testnet',:hash,:lt,:source,:destination,:amount,:utime,unixepoch(),'unverified') ON CONFLICT(network,transaction_hash) DO NOTHING",
      { ":id": id, ":org": organizationId, ":watch": watchId, ":hash": transfer.transactionHash, ":lt": transfer.logicalTime,
        ":source": transfer.source, ":destination": normalized, ":amount": transfer.amountNano, ":utime": transfer.timestamp }
    );
    if (Number(result?.changes ?? 0) > 0) inserted += 1;
  }
  const complete = page.transactionCount < 100;
  const cursor = complete ? null : page.cursor;
  if (!complete && !cursor) throw new Error("TON_TESTNET_CURSOR_MISSING");
  await db.run(
    "UPDATE asset_chain_watch_addresses SET last_seen_at=unixepoch(),history_cursor_lt=:lt,history_cursor_hash=:hash,history_cursor_updated_at=unixepoch(),history_backfill_complete=:complete WHERE id=:id AND organization_id=:org",
    { ":lt": cursor?.lt ?? null, ":hash": cursor?.hash ?? null, ":complete": complete ? 1 : 0, ":id": watchId, ":org": organizationId }
  );
  return { observed: page.transfers.length, inserted, transactionCount: page.transactionCount, historyPageComplete: complete, nextCursor: cursor };
}

export async function runTonTestnetSQLiteSync(input, dependencies) {
  const { db, cache, fetch, tasks } = dependencies;
  if (!input || typeof input.organizationId !== "string" || typeof input.address !== "string" ||
      !Number.isSafeInteger(input.telegramUserId) || input.telegramUserId <= 0) return { status: "ignored", reason: "invalid_input" };
  const membership = await db.get(
    "SELECT m.role FROM organization_memberships m INNER JOIN app_users u ON u.id=m.user_id " +
    "INNER JOIN bankster_migration_runs r ON r.id=m.organization_id AND r.status='complete' " +
    "WHERE m.organization_id=:org AND m.deleted_at IS NULL AND u.auth_subject=:subject LIMIT 1",
    { ":org": input.organizationId, ":subject": "telegram:" + input.telegramUserId }
  );
  if (!membership || !["owner","admin","accountant"].includes(membership.role)) return { status: "ignored", reason: "access_revoked" };
  const lockKey = "bankster:ton:sqlite:sync:" + input.organizationId + ":" + input.address;
  if (!await cache.add(lockKey, 1, { ttl: 60 })) {
    await tasks.enqueue("syncTonTestnetObservations", input, { delay: 5 });
    return { status: "requeued", reason: "lock_busy" };
  }
  try {
    const watch = await db.get(
      "SELECT history_cursor_lt,history_cursor_hash,history_backfill_complete FROM asset_chain_watch_addresses WHERE organization_id=:org AND network='ton-testnet' AND address=:address LIMIT 1",
      { ":org": input.organizationId, ":address": normalizeTonAddress(input.address) }
    );
    const cursor = watch?.history_cursor_lt && watch?.history_cursor_hash && !watch.history_backfill_complete
      ? { lt: watch.history_cursor_lt, hash: watch.history_cursor_hash } : null;
    const page = await fetchTonTestnetPage(input.address, cursor, fetch);
    if (!page) {
      const failures = Number.isSafeInteger(input.consecutiveFailures) ? input.consecutiveFailures : 0;
      if (failures < 5) { await tasks.enqueue("syncTonTestnetObservations", { ...input, consecutiveFailures: failures + 1 }, { delay: [5,15,30,60,120][failures] }); return { status: "requeued", reason: "provider_unavailable" }; }
      return { status: "failed", reason: "retry_limit" };
    }
    const saved = await persistTonTestnetPage({ db, organizationId: input.organizationId, address: input.address, page });
    if (!saved.historyPageComplete) await tasks.enqueue("syncTonTestnetObservations", { ...input, consecutiveFailures: 0 }, { delay: 2 });
    return { status: saved.historyPageComplete ? "completed" : "requeued", ...saved };
  } finally { await cache.delete(lockKey); }
}
