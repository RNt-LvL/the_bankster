import { normalizeTonAddress } from "./ton-address.js";

function isRecord(value) { return value !== null && typeof value === "object" && !Array.isArray(value); }

function normalizeTestnetAddress(value) {
  if (typeof value !== "string" || value.length > 76) return null;
  const candidate = value.trim();
  const raw = candidate.match(/^(-?\d+):([0-9a-fA-F]{64})$/);
  if (raw) {
    const workchain = Number(raw[1]);
    if (!Number.isSafeInteger(workchain) || workchain < -2147483648 || workchain > 2147483647) return null;
    return workchain + ":" + raw[2].toLowerCase();
  }
  return normalizeTonAddress(candidate);
}

export function parseTonTestnetPage(payload, address) {
  const expected = normalizeTestnetAddress(address);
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
  const normalized = normalizeTestnetAddress(address);
  if (!normalized) return null;
  let url = "https://testnet.toncenter.com/api/v2/getTransactions?address=" +
    encodeURIComponent(normalized) + "&limit=100";
  if (cursor?.lt && cursor?.hash) {
    url += "&lt=" + encodeURIComponent(cursor.lt) + "&hash=" + encodeURIComponent(cursor.hash);
  }
  let response;
  try { response = await fetchImpl(url, { headers: { accept: "application/json" }, cache: "no-store" }); }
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
    "SELECT id,history_backfill_complete FROM asset_chain_watch_addresses WHERE organization_id=:org AND network='ton-testnet' AND address=:address LIMIT 1",
    { ":org": organizationId, ":address": normalized }
  );
  const watchId = existing?.id ?? crypto.randomUUID();
  if (!existing) await db.run(
    "INSERT INTO asset_chain_watch_addresses (id,organization_id,network,address,first_seen_at,last_seen_at,history_backfill_complete) VALUES (:id,:org,'ton-testnet',:address,unixepoch(),unixepoch(),0)",
    { ":id": watchId, ":org": organizationId, ":address": normalized }
  );
  let inserted = 0;
  for (let offset = 0; offset < page.transfers.length; offset += 50) {
    const chunk = page.transfers.slice(offset, offset + 50);
    const values = {};
    const tuples = chunk.map((transfer, index) => {
      const keys = ["id", "org", "watch", "hash", "lt", "source", "destination", "amount", "utime"];
      const row = {
        id: organizationId + ":" + normalized + ":" + transfer.transactionHash,
        org: organizationId,
        watch: watchId,
        hash: transfer.transactionHash,
        lt: transfer.logicalTime,
        source: transfer.source,
        destination: normalized,
        amount: transfer.amountNano,
        utime: transfer.timestamp
      };
      const placeholders = keys.map((name) => {
        const key = ":p" + index + "_" + name;
        values[key] = row[name] ?? null;
        return key;
      });
      return "(" + placeholders[0] + "," + placeholders[1] + "," + placeholders[2] +
        ",'ton-testnet'," + placeholders[3] + "," + placeholders[4] + "," + placeholders[5] +
        "," + placeholders[6] + "," + placeholders[7] + "," + placeholders[8] +
        ",unixepoch(),'unverified')";
    });
    const result = await db.run(
      "INSERT INTO asset_chain_observations (id,organization_id,watch_address_id,network,transaction_hash,logical_time,source_address,destination_address,amount_atomic,block_utime,observed_at,finality_status) " +
      "VALUES " + tuples.join(",") + " ON CONFLICT(organization_id,network,transaction_hash) DO NOTHING",
      values
    );
    inserted += Number(result?.rowsAffected ?? 0);
  }
  const complete = (existing?.history_backfill_complete === 1 || existing?.history_backfill_complete === true) || page.transactionCount < 100;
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
    if (!await cache.add("bankster:ton:provider:toncenter-testnet", 1, { ttl: 1 })) {
      await tasks.enqueue("syncTonTestnetObservations", input, { delay: 2 });
      return { status: "requeued", reason: "provider_rate_slot_busy" };
    }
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
  } finally { try { await cache.delete(lockKey); } catch {} }
}

export async function handleTonTestnetSQLite({ route, method, query, body, telegramUserId, db, fetch, tasks }) {
  if (route !== "tonTestnetDeposits" && route !== "tonTestnetObservations" && route !== "tonTestnetObservationCheck") return null;
  const source = method === "GET" ? query : body;
  const organizationId = typeof source.organizationId === "string" ? source.organizationId : "";
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(organizationId)) return { status: 400, payload: { error: "invalid_organization" } };
  const membership = await db.get(
    "SELECT m.user_id,m.role FROM organization_memberships m INNER JOIN app_users u ON u.id=m.user_id " +
    "INNER JOIN bankster_migration_runs r ON r.id=m.organization_id AND r.status='complete' " +
    "WHERE m.organization_id=:org AND m.deleted_at IS NULL AND u.auth_subject=:subject LIMIT 1",
    { ":org": organizationId, ":subject": "telegram:" + telegramUserId }
  );
  if (!membership) return { status: 404, payload: { error: "organization_not_found" } };

  if (route === "tonTestnetObservationCheck") {
    if (!["owner","admin","accountant"].includes(membership.role)) return { status: 403, payload: { error: "forbidden" } };
    const transactionHash = typeof body.transactionHash === "string" ? body.transactionHash.trim() : "";
    if (!/^[A-Za-z0-9_+/=-]{16,128}$/.test(transactionHash)) {
      return { status: 400, payload: { error: "invalid_testnet_observation_check" } };
    }
    const target = await db.get(
      "SELECT o.id,o.logical_time,w.address FROM asset_chain_observations o " +
      "INNER JOIN asset_chain_watch_addresses w ON w.id=o.watch_address_id AND w.organization_id=o.organization_id " +
      "WHERE o.organization_id=:org AND o.network='ton-testnet' AND o.transaction_hash=:hash LIMIT 1",
      { ":org": organizationId, ":hash": transactionHash }
    );
    if (!target?.logical_time) return { status: 404, payload: { error: "saved_observation_not_found" } };
    const url = "https://testnet.toncenter.com/api/v2/getTransactions?address=" + encodeURIComponent(target.address) +
      "&lt=" + encodeURIComponent(target.logical_time) + "&hash=" + encodeURIComponent(transactionHash) +
      "&limit=1&archival=true";
    let check = null;
    try {
      const response = await fetch(url, { headers: { accept: "application/json" }, cache: "no-store" });
      if (response.ok) {
        const text = await response.text();
        if (text.length <= 2097152) {
          const payload = JSON.parse(text);
          check = isRecord(payload) && payload.ok === true && Array.isArray(payload.result)
            ? payload.result.some((item) => isRecord(item) && isRecord(item.transaction_id) &&
                item.transaction_id.hash === transactionHash && String(item.transaction_id.lt) === target.logical_time)
            : null;
        }
      }
    } catch { check = null; }
    const checkResult = check === true ? "provider_seen" : check === false ? "provider_not_found" : "provider_unavailable";
    await db.run(
      "INSERT INTO asset_chain_observation_checks (id,organization_id,observation_id,provider,check_result,checked_at) " +
      "VALUES (:id,:org,:observation,'toncenter-v2-testnet',:result,unixepoch())",
      { ":id": crypto.randomUUID(), ":org": organizationId, ":observation": target.id, ":result": checkResult }
    );
    if (check === null) return { status: 502, payload: { error: "testnet_provider_unavailable", finalityStatus: "unverified" } };
    if (check === false) return { status: 200, payload: {
      network: "ton-testnet", transactionHash, checkResult: "inconclusive",
      finalityStatus: "unverified", observationOnly: true, ledgerCredited: false,
      message: "The provider did not return this transaction in the targeted lookup; this is not proof of non-inclusion."
    } };
    return { status: 200, payload: {
      network: "ton-testnet", transactionHash, checkResult: "provider_seen",
      finalityStatus: "unverified", observationOnly: true, ledgerCredited: false
    } };
  }

  if (route === "tonTestnetObservations") {
    const raw = typeof query.address === "string" ? query.address.trim() : "";
    const address = raw ? normalizeTestnetAddress(raw) : null;
    const limit = query.limit === undefined ? 100 : Number(query.limit);
    if ((raw && !address) || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) return { status: 400, payload: { error: "invalid_testnet_observation_query" } };
    const rows = await db.all(
      "SELECT transaction_hash,logical_time,source_address,destination_address,amount_atomic,block_utime,observed_at,finality_status " +
      "FROM asset_chain_observations WHERE organization_id=:org AND network='ton-testnet' AND (:address IS NULL OR destination_address=:address) " +
      "ORDER BY observed_at DESC,transaction_hash LIMIT :limit",
      { ":org": organizationId, ":address": address, ":limit": limit }
    );
    return { status: 200, payload: { network: "ton-testnet", observationOnly: true, ledgerCredited: false, finalityStatus: "unverified",
      observations: rows.map(row => ({ transactionHash: row.transaction_hash, logicalTime: row.logical_time,
        source: row.source_address, destination: row.destination_address, amountNano: String(row.amount_atomic),
        timestamp: row.block_utime === null ? null : Number(row.block_utime),
        observedAt: new Date(Number(row.observed_at) * 1000).toISOString(), finalityStatus: "unverified" })) } };
  }

  if (!["owner","admin","accountant"].includes(membership.role)) return { status: 403, payload: { error: "forbidden" } };
  const address = normalizeTestnetAddress(body.address);
  if (!address) return { status: 400, payload: { error: "invalid_testnet_address" } };
  const existing = await db.get(
    "SELECT id,history_cursor_lt,history_cursor_hash,history_backfill_complete FROM asset_chain_watch_addresses WHERE organization_id=:org AND network='ton-testnet' AND address=:address LIMIT 1",
    { ":org": organizationId, ":address": address }
  );
  if (!existing) await db.run(
    "INSERT INTO asset_chain_watch_addresses (id,organization_id,network,address,first_seen_at,last_seen_at,history_backfill_complete) VALUES (:id,:org,'ton-testnet',:address,unixepoch(),unixepoch(),0)",
    { ":id": crypto.randomUUID(), ":org": organizationId, ":address": address }
  );
  const cursor = existing?.history_cursor_lt && existing?.history_cursor_hash && !existing.history_backfill_complete
    ? { lt: existing.history_cursor_lt, hash: existing.history_cursor_hash } : null;
  const page = await fetchTonTestnetPage(address, cursor, fetch);
  if (!page) return { status: 502, payload: { error: "testnet_provider_invalid_response" } };
  const saved = await persistTonTestnetPage({ db, organizationId, address, page });
  let backgroundSyncQueued = false;
  if (!saved.historyPageComplete) {
    try {
      await tasks.enqueue("syncTonTestnetObservations", {
        organizationId, address, telegramUserId, consecutiveFailures: 0
      }, { delay: 2 });
      backgroundSyncQueued = true;
    } catch {}
  }
  return { status: 200, payload: { network: "ton-testnet", address, observed: saved.observed,
    pageTransactions: saved.transactionCount, newlyStored: saved.inserted, nextCursor: saved.nextCursor,
    historyPageComplete: saved.historyPageComplete, observationOnly: true, ledgerCredited: false,
    finalityStatus: "unverified", backgroundSyncQueued } };
}
