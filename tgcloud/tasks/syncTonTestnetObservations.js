import { cache, fetch, tasks } from "sdk";

const NEON_API = "https://br-gentle-salad-bgd000mg-banksterapi.compute.c-9.eu-central-1.aws.neon.tech";
const RETRY_DELAYS = [5, 15, 30, 60, 120];

function validInput(input) {
  return input && typeof input === "object" &&
    typeof input.jobId === "string" && /^[0-9a-f-]{36}$/i.test(input.jobId) &&
    typeof input.organizationId === "string" && input.organizationId.length > 0 && input.organizationId.length <= 128 &&
    typeof input.address === "string" && input.address.length >= 20 && input.address.length <= 76;
}

async function getLockKey(input) {
  const bytes = new TextEncoder().encode(input.organizationId + ":" + input.address);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const suffix = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return "bankster:sync:lock:" + suffix;
}

async function enqueueAgain(input, delay, consecutiveFailures = 0) {
  await tasks.enqueue("syncTonTestnetObservations", {
    jobId: input.jobId,
    organizationId: input.organizationId,
    address: input.address,
    consecutiveFailures
  }, { delay });
}

export default async function (input) {
  if (!validInput(input)) return;
  const initData = await cache.get("bankster:sync:initData:" + input.jobId);
  if (typeof initData !== "string" || initData.length < 1 || initData.length > 8192) return;
  const failures = Number.isSafeInteger(input.consecutiveFailures) && input.consecutiveFailures >= 0
    ? input.consecutiveFailures : 0;
  const secretKey = "bankster:sync:initData:" + input.jobId;
  const lockKey = await getLockKey(input);
  if (!await cache.add(lockKey, input.jobId, { ttl: 60 })) {
    await enqueueAgain(input, 5, failures);
    return;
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
      if (failures < RETRY_DELAYS.length) await enqueueAgain(input, RETRY_DELAYS[failures], failures + 1);
      else await cache.delete(secretKey);
      return;
    }

    if (!response.ok) {
      if ([429, 502, 503].includes(response.status) && failures < RETRY_DELAYS.length) {
        await enqueueAgain(input, RETRY_DELAYS[failures], failures + 1);
      } else {
        await cache.delete(secretKey);
      }
      return;
    }

    let payload;
    try { payload = await response.json(); }
    catch {
      if (failures < RETRY_DELAYS.length) await enqueueAgain(input, RETRY_DELAYS[failures], failures + 1);
      else await cache.delete(secretKey);
      return;
    }

    if (payload?.data?.historyPageComplete === false) {
      await enqueueAgain({ ...input, consecutiveFailures: 0 }, 2, 0);
    } else {
      await cache.delete(secretKey);
    }
  } finally {
    await cache.delete(lockKey);
  }
}
