import { BANKSTER_BACKEND } from "./backend-config.js";
import { utf8Encode } from "./encoding.js";

const RETRY_DELAYS = [5, 15, 30, 60, 120];
const NEON_API = BANKSTER_BACKEND.baseUrl;

function validInput(input) {
  return input && typeof input === "object" &&
    typeof input.jobId === "string" && /^[0-9a-f-]{36}$/i.test(input.jobId) &&
    typeof input.organizationId === "string" && input.organizationId.length > 0 && input.organizationId.length <= 128 &&
    typeof input.address === "string" && input.address.length >= 20 && input.address.length <= 76;
}

async function getLockKey(input) {
  const digest = await crypto.subtle.digest("SHA-256", utf8Encode(input.organizationId + ":" + input.address));
  const suffix = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return "bankster:sync:lock:" + suffix;
}

async function enqueueAgain(input, delay, consecutiveFailures, tasks) {
  await tasks.enqueue("syncTonTestnetObservations", {
    jobId: input.jobId,
    organizationId: input.organizationId,
    address: input.address,
    consecutiveFailures
  }, { delay });
}

export async function runTonTestnetSync(input, dependencies) {
  const { cache, fetch, tasks } = dependencies;
  if (!validInput(input)) return { status: "ignored", reason: "invalid_input" };

  const secretKey = "bankster:sync:initData:" + input.jobId;
  const initData = await cache.get(secretKey);
  if (typeof initData !== "string" || initData.length < 1 || initData.length > 8192) {
    return { status: "ignored", reason: "missing_init_data" };
  }

  const failures = Number.isSafeInteger(input.consecutiveFailures) && input.consecutiveFailures >= 0
    ? input.consecutiveFailures : 0;
  const lockKey = await getLockKey(input);
  if (!await cache.add(lockKey, input.jobId, { ttl: 60 })) {
    await enqueueAgain(input, 5, failures, tasks);
    return { status: "requeued", reason: "lock_busy" };
  }

  try {
    let response;
    try {
      response = await fetch(NEON_API + "/v1/b2b/dispatch", {
        method: "POST",
        headers: { "content-type": "application/json", "accept": "application/json" },
        body: JSON.stringify({
          initData,
          route: "tonTestnetDeposits",
          method: "POST",
          query: {},
          body: { organizationId: input.organizationId, address: input.address }
        })
      });
    } catch {
      if (failures < RETRY_DELAYS.length) {
        await enqueueAgain(input, RETRY_DELAYS[failures], failures + 1, tasks);
        return { status: "requeued", reason: "network_error" };
      }
      await cache.delete(secretKey);
      return { status: "failed", reason: "retry_limit" };
    }

    if (!response.ok) {
      if ([429, 502, 503].includes(response.status)) {
        if (failures < RETRY_DELAYS.length) {
          await enqueueAgain(input, RETRY_DELAYS[failures], failures + 1, tasks);
          return { status: "requeued", reason: "retryable_http_status" };
        }
        await cache.delete(secretKey);
        return { status: "failed", reason: "retry_limit" };
      }
      await cache.delete(secretKey);
      return { status: "failed", reason: "non_retryable_http_status" };
    }

    let payload;
    try {
      payload = await response.json();
    } catch {
      if (failures < RETRY_DELAYS.length) {
        await enqueueAgain(input, RETRY_DELAYS[failures], failures + 1, tasks);
        return { status: "requeued", reason: "invalid_json" };
      }
      await cache.delete(secretKey);
      return { status: "failed", reason: "retry_limit" };
    }

    if (payload?.data?.historyPageComplete === false) {
      await enqueueAgain({ ...input, consecutiveFailures: 0 }, 2, 0, tasks);
      return { status: "requeued", reason: "more_history" };
    }

    await cache.delete(secretKey);
    return { status: "completed" };
  } finally {
    try { await cache.delete(lockKey); } catch {}
  }
}
