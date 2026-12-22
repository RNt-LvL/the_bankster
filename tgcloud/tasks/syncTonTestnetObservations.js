import { fetch, tasks } from "sdk";

const NEON_API = "https://br-gentle-salad-bgd000mg-banksterapi.compute.c-9.eu-central-1.aws.neon.tech";
const RETRY_DELAYS = [5, 15, 30, 60, 120];

function validInput(input) {
  return input && typeof input === "object" &&
    typeof input.initData === "string" && input.initData.length > 0 && input.initData.length <= 8192 &&
    typeof input.organizationId === "string" && input.organizationId.length > 0 && input.organizationId.length <= 128 &&
    typeof input.address === "string" && input.address.length >= 20 && input.address.length <= 76;
}

async function enqueueAgain(input, delay, consecutiveFailures = 0) {
  await tasks.enqueue("syncTonTestnetObservations", {
    initData: input.initData,
    organizationId: input.organizationId,
    address: input.address,
    consecutiveFailures
  }, { delay });
}

export default async function (input) {
  if (!validInput(input)) return;
  const failures = Number.isSafeInteger(input.consecutiveFailures) && input.consecutiveFailures >= 0
    ? input.consecutiveFailures : 0;

  let response;
  try {
    response = await fetch(NEON_API + "/v1/b2b/dispatch", {
      method: "POST",
      headers: { "content-type": "application/json", "accept": "application/json" },
      body: JSON.stringify({
        initData: input.initData,
        route: "tonTestnetDeposits",
        method: "POST",
        query: {},
        body: { organizationId: input.organizationId, address: input.address }
      })
    });
  } catch {
    if (failures < RETRY_DELAYS.length) await enqueueAgain(input, RETRY_DELAYS[failures], failures + 1);
    return;
  }

  if (!response.ok) {
    if ([429, 502, 503].includes(response.status) && failures < RETRY_DELAYS.length) {
      await enqueueAgain(input, RETRY_DELAYS[failures], failures + 1);
    }
    return;
  }

  let payload;
  try { payload = await response.json(); }
  catch {
    if (failures < RETRY_DELAYS.length) await enqueueAgain(input, RETRY_DELAYS[failures], failures + 1);
    return;
  }

  if (payload?.data?.historyPageComplete === false) {
    await enqueueAgain({ ...input, consecutiveFailures: 0 }, 2, 0);
  }
}
