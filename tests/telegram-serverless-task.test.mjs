import test from "node:test";
import assert from "node:assert/strict";
import { runTonTestnetSQLiteSync as runTonTestnetSync } from "../tgcloud/lib/ton-testnet-sqlite.js";

const address = "0:" + "a".repeat(64);
const input = {
  organizationId: "org_stage2_test_20261223",
  address,
  telegramUserId: 987654321,
  consecutiveFailures: 0
};

function page(count) {
  return {
    ok: true,
    result: Array.from({ length: count }, (_, index) => ({
      transaction_id: { hash: index.toString(16).padStart(32, "0"), lt: String(10000 - index) },
      in_msg: { value: "1000000000", destination: address, source: "0:" + "b".repeat(64) },
      utime: 1760000000
    }))
  };
}

function dependencies({ provider = page(100), fetchError, lock = true, providerSlot = true, role = "owner" } = {}) {
  const calls = [];
  const queued = [];
  const db = {
    async get(query) {
      calls.push({ type: "db.get", query });
      if (query.includes("SELECT m.role")) return role ? { role, user_id: "user-1" } : null;
      if (query.includes("SELECT history_cursor_lt")) return {
        history_cursor_lt: null, history_cursor_hash: null, history_backfill_complete: 0
      };
      if (query.includes("SELECT id,history_backfill_complete")) return {
        id: "watch-1", history_backfill_complete: 0
      };
      return null;
    },
    async run(query, values) {
      calls.push({ type: "db.run", query, values });
      return { rowsAffected: query.includes("INSERT INTO asset_chain_observations") ? 50 : 1 };
    }
  };
  let addCount = 0;
  const cache = {
    async add(key, value, options) {
      calls.push({ type: "cache.add", key, value, options });
      addCount += 1;
      if (addCount === 1) return lock;
      if (key === "bankster:ton:provider:toncenter-testnet") return providerSlot;
      return true;
    },
    async delete(key) { calls.push({ type: "cache.delete", key }); }
  };
  const fetch = async (url) => {
    calls.push({ type: "fetch", url });
    if (fetchError) throw fetchError;
    return { ok: true, async json() { return provider; } };
  };
  const tasks = { async enqueue(name, payload, options) { queued.push({ name, payload, options }); } };
  return { db, cache, fetch, tasks, queued, calls };
}

test("ignores malformed task inputs", async () => {
  const deps = dependencies();
  assert.deepEqual(await runTonTestnetSync({}, deps), { status: "ignored", reason: "invalid_input" });
  assert.equal(deps.calls.length, 0);
});

test("rechecks current organization membership before processing", async () => {
  const deps = dependencies({ role: null });
  assert.deepEqual(await runTonTestnetSync(input, deps), { status: "ignored", reason: "access_revoked" });
  assert.equal(deps.calls.some((item) => item.type === "fetch"), false);
});

test("requeues a duplicate task while the address lock is held", async () => {
  const deps = dependencies({ lock: false });
  assert.deepEqual(await runTonTestnetSync(input, deps), { status: "requeued", reason: "lock_busy" });
  assert.equal(deps.queued.length, 1);
  assert.equal(deps.queued[0].options.delay, 5);
  assert.equal(deps.queued[0].payload.organizationId, input.organizationId);
  assert.equal(deps.calls.some((item) => item.type === "fetch"), false);
});

test("requeues when the shared provider rate slot is busy", async () => {
  const deps = dependencies({ providerSlot: false });
  assert.deepEqual(await runTonTestnetSync(input, deps), { status: "requeued", reason: "provider_rate_slot_busy" });
  assert.equal(deps.queued[0].options.delay, 2);
  assert.equal(deps.calls.some((item) => item.type === "fetch"), false);
});

test("continues an incomplete history page and releases the address lock", async () => {
  const deps = dependencies({ provider: page(100) });
  assert.deepEqual(await runTonTestnetSync(input, deps), {
    status: "requeued", observed: 100, inserted: 100, transactionCount: 100,
    historyPageComplete: false, nextCursor: { lt: "9901", hash: "00000000000000000000000000000063" }
  });
  assert.equal(deps.queued.length, 1);
  assert.equal(deps.queued[0].name, "syncTonTestnetObservations");
  assert.equal(deps.queued[0].options.delay, 2);
  assert.equal(deps.queued[0].payload.telegramUserId, input.telegramUserId);
  assert.ok(deps.calls.some((item) => item.type === "cache.delete" && item.key.startsWith("bankster:ton:sqlite:sync:")));
});

test("completes a short page without scheduling another historical page", async () => {
  const deps = dependencies({ provider: page(0) });
  const result = await runTonTestnetSync(input, deps);
  assert.equal(result.status, "completed");
  assert.equal(result.historyPageComplete, true);
  assert.equal(deps.queued.length, 0);
});

test("retries provider failures with bounded backoff", async () => {
  const deps = dependencies({ provider: null });
  const result = await runTonTestnetSync({ ...input, consecutiveFailures: 2 }, deps);
  assert.deepEqual(result, { status: "requeued", reason: "provider_unavailable" });
  assert.equal(deps.queued[0].options.delay, 30);
  assert.equal(deps.queued[0].payload.consecutiveFailures, 3);
});

test("stops retrying after the configured limit", async () => {
  const deps = dependencies({ fetchError: new Error("network down") });
  const result = await runTonTestnetSync({ ...input, consecutiveFailures: 5 }, deps);
  assert.deepEqual(result, { status: "failed", reason: "retry_limit" });
  assert.equal(deps.queued.length, 0);
});

test("uses a single bounded page and never writes a verified or credited state", async () => {
  const deps = dependencies({ provider: page(1) });
  const result = await runTonTestnetSync(input, deps);
  assert.equal(result.status, "completed");
  const insert = deps.calls.find((item) => item.type === "db.run" && item.query.includes("INSERT INTO asset_chain_observations"));
  assert.ok(insert.query.includes("'unverified'"));
  assert.equal(insert.query.includes("asset_deposits"), false);
  assert.equal(insert.query.includes("asset_ledger_transactions"), false);
});

test('scheduled sweep and previously queued jobs stop before using stale SQLite authority', async () => {
  const {registerHooks}=await import('node:module');
  const deps=dependencies();
  let mode='neon_fallback';
  globalThis.testnetFixture={...deps,db:{async get(q){
    assert.match(q,/bankster_runtime_config/);
    if(mode==='error') throw Error('mode unavailable');
    return mode ? {config_value:mode} : null;
  }}};
  const hooks=registerHooks({resolve(s,c,next){return s==='sdk' ? {shortCircuit:true,url:'data:text/javascript,export const {cache,db,tasks,fetch}=globalThis.testnetFixture'} : next(s,c)}});
  try {
    const {default:sweep}=await import('../tgcloud/tasks/enqueueTonTestnetObservationSync.js');
    const {default:sync}=await import('../tgcloud/tasks/syncTonTestnetObservations.js');
    for (mode of ['neon_fallback','neon',null,'unknown']) {
      assert.equal((await sweep()).reason,'sqlite_not_active');
      assert.equal((await sync(input)).reason,'sqlite_not_active');
    }
    mode='error';
    await assert.rejects(sweep(),/mode unavailable/);
    await assert.rejects(sync(input),/mode unavailable/);
    assert.deepEqual(deps.calls,[]);
    assert.deepEqual(deps.queued,[]);
  } finally {hooks.deregister();delete globalThis.testnetFixture;}
});
