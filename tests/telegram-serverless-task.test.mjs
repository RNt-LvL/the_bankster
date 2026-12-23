import test from "node:test";
import assert from "node:assert/strict";
import { runTonTestnetSync } from "../tgcloud/lib/ton-testnet-sync-task.js";
import { BANKSTER_BACKEND } from "../tgcloud/lib/backend-config.js";

const input = {
  jobId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  organizationId: "org_stage2_test_20261223",
  address: "0:" + "a".repeat(64),
  consecutiveFailures: 0
};
const initData = "auth_date=1798000000&user=%7B%22id%22%3A987654321%7D&hash=" + "a".repeat(64);

function dependencies({ response, fetchError, lock = true } = {}) {
  const values = new Map([["bankster:sync:initData:" + input.jobId, initData]]);
  const queued = [];
  const calls = [];
  const cache = {
    async get(key) { return values.get(key) ?? null; },
    async add(key, value, options) {
      calls.push({ type: "add", key, value, options });
      if (!lock || values.has(key)) return false;
      values.set(key, value);
      return true;
    },
    async delete(key) { calls.push({ type: "delete", key }); values.delete(key); },
    values
  };
  const fetch = async (url, options) => {
    calls.push({ type: "fetch", url, options });
    if (fetchError) throw fetchError;
    return response ?? { ok: true, status: 200, async json() { return { data: { historyPageComplete: true } }; } };
  };
  const tasks = { async enqueue(name, payload, options) { queued.push({ name, payload, options }); } };
  return { cache, fetch, tasks, queued, calls };
}

test("ignores malformed task inputs and missing cached initData", async () => {
  const deps = dependencies();
  assert.deepEqual(await runTonTestnetSync({}, deps), { status: "ignored", reason: "invalid_input" });
  await deps.cache.delete("bankster:sync:initData:" + input.jobId);
  assert.deepEqual(await runTonTestnetSync(input, deps), { status: "ignored", reason: "missing_init_data" });
  assert.equal(deps.calls.some((item) => item.type === "fetch"), false);
});

test("requeues a duplicate task while the address lock is held", async () => {
  const deps = dependencies({ lock: false });
  assert.deepEqual(await runTonTestnetSync(input, deps), { status: "requeued", reason: "lock_busy" });
  assert.equal(deps.queued.length, 1);
  assert.equal(deps.queued[0].options.delay, 5);
  assert.equal(deps.queued[0].payload.jobId, input.jobId);
  assert.equal(deps.calls.some((item) => item.type === "fetch"), false);
});

test("continues an incomplete history page and retains the short-lived initData", async () => {
  const deps = dependencies({
    response: { ok: true, status: 200, async json() { return { data: { historyPageComplete: false } }; } }
  });
  assert.deepEqual(await runTonTestnetSync(input, deps), { status: "requeued", reason: "more_history" });
  assert.equal(deps.queued.length, 1);
  assert.equal(deps.queued[0].options.delay, 2);
  assert.equal(deps.queued[0].payload.consecutiveFailures, 0);
  assert.equal(deps.cache.values.get("bankster:sync:initData:" + input.jobId), initData);
  assert.equal([...deps.cache.values.keys()].some((key) => key.startsWith("bankster:sync:lock:")), false);
});

test("deletes cached initData after a completed backfill", async () => {
  const deps = dependencies();
  assert.deepEqual(await runTonTestnetSync(input, deps), { status: "completed" });
  const request = deps.calls.find((item) => item.type === "fetch");
  assert.equal(request.url, BANKSTER_BACKEND.baseUrl + "/v1/b2b/dispatch");
  assert.equal(request.url.includes("br-gentle-salad-bgd000mg"), false);
  assert.equal(deps.cache.values.has("bankster:sync:initData:" + input.jobId), false);
  assert.equal([...deps.cache.values.keys()].some((key) => key.startsWith("bankster:sync:lock:")), false);
});

test("retries retryable provider failures with bounded backoff", async () => {
  const deps = dependencies({ response: { ok: false, status: 503 } });
  assert.deepEqual(await runTonTestnetSync({ ...input, consecutiveFailures: 2 }, deps), {
    status: "requeued", reason: "retryable_http_status"
  });
  assert.equal(deps.queued[0].options.delay, 30);
  assert.equal(deps.queued[0].payload.consecutiveFailures, 3);
  assert.equal(deps.cache.values.has("bankster:sync:initData:" + input.jobId), true);
});

test("stops retrying after the configured limit and clears cached initData", async () => {
  const deps = dependencies({ response: { ok: false, status: 503 } });
  assert.deepEqual(await runTonTestnetSync({ ...input, consecutiveFailures: 5 }, deps), {
    status: "failed", reason: "retry_limit"
  });
  assert.equal(deps.queued.length, 0);
  assert.equal(deps.cache.values.has("bankster:sync:initData:" + input.jobId), false);
});

test("does not retry non-retryable HTTP errors", async () => {
  const deps = dependencies({ response: { ok: false, status: 403 } });
  assert.deepEqual(await runTonTestnetSync(input, deps), {
    status: "failed", reason: "non_retryable_http_status"
  });
  assert.equal(deps.queued.length, 0);
  assert.equal(deps.cache.values.has("bankster:sync:initData:" + input.jobId), false);
});

test("retries transient network failures", async () => {
  const deps = dependencies({ fetchError: new Error("network down") });
  assert.deepEqual(await runTonTestnetSync(input, deps), { status: "requeued", reason: "network_error" });
  assert.equal(deps.queued[0].options.delay, 5);
  assert.equal(deps.queued[0].payload.consecutiveFailures, 1);
});
