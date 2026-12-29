import { cache, EndpointError, fetch, tasks } from "sdk";
import { normalizeTonAddress } from "../lib/ton-address.js";
import {
  acquireProviderSlot,
  consumeTonAccountRateLimit,
  parseMarketPrices,
  parseTonCenterBalance,
  parseTonCenterJettonBalance,
  parseTonCenterTransactions,
  parseTonApiBalance,
  parseTonApiTransactions,
  parseTonApiUsdtBalance,
  readBoundedJson
} from "../lib/ton-account.js";

const TONAPI = "https://tonapi.io/v2";
const TONCENTER = "https://toncenter.com/api/v2";
const USDT_MASTER = "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs";
const MAX_TRANSACTIONS = 10;
const PRICE_CACHE_KEY = "bankster:ton-market-prices";
const PRICE_REFRESH_LOCK_KEY = "bankster:ton-market-prices:refresh-queued";

function fail(message, code) {
  throw new EndpointError(message, { code });
}

// Cache only validated provider data, and retain the original observation time.
// A cache hit must not make an older balance appear newly fetched.
async function getJson(url, cacheKey, ttlSeconds, parse) {
  const key = cacheKey + ':v2';
  try {
    const cached = await cache.get(key);
    if (Number.isSafeInteger(cached?.at) && cached.at > 0) {
      const age = Date.now() - cached.at;
      if (age >= 0 && age < ttlSeconds * 1000) {
        const value = parse(cached.payload);
        if (value !== null) return { value, at: cached.at };
      }
    }
  } catch {
    // A cache miss must not make public read-only account data unavailable.
  }
  // Telegram Serverless runs in a V8 sandbox, not necessarily a browser.
  // Only accept the two fixed upstreams, without relying on a global URL.
  const host = url.startsWith(TONAPI + '/') ? 'tonapi.io' : url.startsWith('https://toncenter.com/api/') ? 'toncenter.com' : null;
  if (!host) return null;
  const intervalSeconds = host === "tonapi.io" ? 5 : host === "toncenter.com" ? 2 : 0;
  if (intervalSeconds > 0 && !await acquireProviderSlot(cache, host, intervalSeconds)) return null;
  try {
    const response = await fetch(url, {
      headers: { accept: "application/json" },
      ...(typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function" ? { signal: AbortSignal.timeout(5_000) } : {})
    });
    if (!response.ok) return null;
    const payload = await readBoundedJson(response, 1_048_576);
    const value = parse(payload);
    if (value === null) return null;
    const at = Date.now();
    try {
      await cache.set(key, {payload, at}, { ttl: ttlSeconds });
    } catch { /* Optional cache failure does not invalidate a provider response. */ }
    return { value, at };
  } catch { return null; }
}

async function getMarketPrices() {
  let cached = null;
  try {
    cached = await cache.get(PRICE_CACHE_KEY);
  } catch {
    // Market quotes are optional when the edge cache is unavailable.
  }
  if (cached && typeof cached === "object") {
    const prices = parseMarketPrices({
      "the-open-network": { usd: cached.ton },
      tether: { usd: cached.usdt }
    });
    if (prices.ton !== null || prices.usdt !== null) return prices;
  }

  // A short cache lock prevents concurrent Mini App requests from flooding the task queue.
  try {
    const queued = await cache.get(PRICE_REFRESH_LOCK_KEY);
    if (!queued) {
      await cache.set(PRICE_REFRESH_LOCK_KEY, true, { ttl: 45 });
      await tasks.enqueue("refreshTonMarketPrices", {});
    }
  } catch {
    // Quotes are optional; balance and transaction data remain available.
  }
  return { ton: null, usdt: null };
}

export default async function (input, ctx) {
  if (!ctx?.initData?.user || !Number.isSafeInteger(ctx.initData.user.id) || ctx.initData.user.id <= 0) {
    fail("A verified Telegram Mini App user is required.", "TELEGRAM_USER_REQUIRED");
  }
  if (!await consumeTonAccountRateLimit(cache, ctx.initData.user.id)) {
    fail("Too many TON account requests. Please retry shortly.", "TOO_MANY_REQUESTS");
  }
  const address = normalizeTonAddress(input?.address);
  if (!address) fail("A valid TON wallet address is required.", "INVALID_TON_ADDRESS");

  const encoded = encodeURIComponent(address);
  if (input.historyOnly === true) {
    const activity = await readActivity(encoded, address);
    return { address, transactions: activity?.value ?? [], transactionsAvailable: !!activity };
  }
  // Reserve the first slot on each provider for the native balance. Without
  // this ordering, the parallel jetton request can starve the balance fallback.
  let [balance, prices] = await Promise.all([
    getJson(TONCENTER + "/getAddressBalance?address=" + encoded, "bankster:ton-account:toncenter-balance:" + address, 30, parseTonCenterBalance),
    getMarketPrices()
  ]);
  if (!balance) {
    balance = await getJson(TONAPI + "/accounts/" + encoded, "bankster:ton-account:balance:" + address, 30, payload => parseTonApiBalance(payload, address));
  }


  let jettons = await getJson(TONAPI + "/accounts/" + encoded + "/jettons", "bankster:ton-account:jettons:" + address, 60,
    payload => parseTonApiUsdtBalance(payload, USDT_MASTER));
  if (!jettons) {
    jettons = await getJson(
      "https://toncenter.com/api/v3/jetton/wallets?owner_address=" + encoded +
        "&jetton_address=" + encodeURIComponent(USDT_MASTER) + "&limit=2",
      "bankster:ton-account:toncenter-jettons:" + address, 60,
      payload => parseTonCenterJettonBalance(payload, USDT_MASTER, address));
  }
  const activity = await readActivity(encoded, address);

  return {
    address,
    balanceNano: balance?.value ?? null,
    priceUsd: prices.ton,
    usdtBalance: jettons?.value ?? null,
    usdtPriceUsd: prices.usdt,
    transactions: activity?.value ?? [],
    transactionsAvailable: !!activity,
    fetchedAt: balance ? new Date(balance.at).toISOString() : null,
    usdtFetchedAt: jettons ? new Date(jettons.at).toISOString() : null
  };
}

async function readActivity(encoded, address) {
  let activity = await getJson(TONAPI + "/blockchain/accounts/" + encoded + "/transactions?limit=" + MAX_TRANSACTIONS,
    "bankster:ton-account:transactions:" + address, 30, payload => parseTonApiTransactions(payload, address));
  if (!activity) {
    activity = await getJson(TONCENTER + "/getTransactions?address=" + encoded + "&limit=" + MAX_TRANSACTIONS,
      "bankster:ton-account:toncenter-transactions:" + address, 30, payload => parseTonCenterTransactions(payload, address));
  }

  return activity;
}
