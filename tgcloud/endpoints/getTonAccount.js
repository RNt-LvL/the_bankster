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

async function getJson(url, cacheKey, ttlSeconds) {
  try {
    const cached = await cache.get(cacheKey);
    if (cached !== null && cached !== undefined) return cached;
  } catch {
    // A cache miss must not make public read-only account data unavailable.
  }
  const host = new URL(url).hostname;
  const intervalSeconds = host === "tonapi.io" ? 5 : host === "toncenter.com" ? 2 : 0;
  if (intervalSeconds > 0 && !await acquireProviderSlot(cache, host, intervalSeconds)) {
    return null;
  }
  try {
    const response = await fetch(url, {
      headers: { accept: "application/json" },
      ...(typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function" ? { signal: AbortSignal.timeout(5_000) } : {})
    });
    if (!response.ok) return null;
    const payload = await readBoundedJson(response, 1_048_576);
    try {
      await cache.set(cacheKey, payload, { ttl: ttlSeconds });
    } catch {
      // Provider results remain usable when the optional response cache is unavailable.
    }
    return payload;
  } catch {
    return null;
  }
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
  // Reserve the first slot on each provider for the native balance. Without
  // this ordering, the parallel jetton request can starve the balance fallback.
  const [tonCenterBalance, prices] = await Promise.all([
    getJson(TONCENTER + "/getAddressBalance?address=" + encoded, "bankster:ton-account:toncenter-balance:" + address, 30),
    getMarketPrices()
  ]);
  let balanceNano = parseTonCenterBalance(tonCenterBalance);
  if (balanceNano === null) {
    const account = await getJson(TONAPI + "/accounts/" + encoded, "bankster:ton-account:balance:" + address, 30);
    balanceNano = parseTonApiBalance(account);
  }
  if (balanceNano === null) fail("TON balance could not be verified by the available providers. Please retry later.", "TON_PROVIDER_UNAVAILABLE");

  const jettonPayload = await getJson(TONAPI + "/accounts/" + encoded + "/jettons", "bankster:ton-account:jettons:" + address, 60);
  let usdtBalance = parseTonApiUsdtBalance(jettonPayload, USDT_MASTER);
  if (usdtBalance === null) {
    const fallback = await getJson(
      "https://toncenter.com/api/v3/jetton/wallets?owner_address=" + encoded +
        "&jetton_address=" + encodeURIComponent(USDT_MASTER) + "&limit=1",
      "bankster:ton-account:toncenter-jettons:" + address, 60
    );
    usdtBalance = parseTonCenterJettonBalance(fallback, USDT_MASTER);
  }
  const transactionPayload = await getJson(TONAPI + "/blockchain/accounts/" + encoded + "/transactions?limit=" + MAX_TRANSACTIONS,
    "bankster:ton-account:transactions:" + address, 30);
  let transactions = Array.isArray(transactionPayload?.transactions) ? parseTonApiTransactions(transactionPayload) : null;
  if (transactions === null) {
    const fallback = await getJson(TONCENTER + "/getTransactions?address=" + encoded + "&limit=" + MAX_TRANSACTIONS,
      "bankster:ton-account:toncenter-transactions:" + address, 30);
    transactions = parseTonCenterTransactions(fallback);
  }

  return {
    address,
    balanceNano,
    priceUsd: prices.ton,
    usdtBalance,
    usdtPriceUsd: prices.usdt,
    transactions: transactions ?? [],
    transactionsAvailable: transactions !== null,
    fetchedAt: new Date().toISOString()
  };
}
