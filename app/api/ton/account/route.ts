import { NextRequest, NextResponse } from "next/server";
import { normalizeTonAddress } from "../../../../lib/ton-address";
import { consumeTonAccountRequest } from "../../../../lib/ton-inbound-rate-limit";
import { withProviderRateLimit } from "../../../../lib/ton-provider-rate-limit";
import { createAsyncRequestDeduper } from "../../../../lib/async-request-dedupe";
import { withFallbackTimeout } from "../../../../lib/with-fallback-timeout";
import { readBoundedJson } from "../../../../lib/read-bounded-json";
import {
  parseJettonBalanceResponse,
  parseTonApiBalanceResponse,
  parseTonApiJettonBalanceResponse,
  parseTonApiTransactionsResponse,
  parseTonBalanceResponse,
  parseTonTransactionsResponse
} from "../../../../lib/ton-account";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const TONCENTER = "https://toncenter.com/api/v2";
const TONAPI = "https://tonapi.io/v2";
const USDT_MASTER = "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs";

const ACCOUNT_CACHE_TTL_MS = 30_000;
const ACCOUNT_FAILURE_CACHE_TTL_MS = 60_000;
const JETTON_CACHE_TTL_MS = 5 * 60_000;
const JETTON_FAILURE_CACHE_TTL_MS = 5 * 60_000;
const accountCache = new Map<string, { expiresAt: number; payload: Record<string, unknown> }>();
const accountFailureCache = new Map<string, number>();
const jettonCache = new Map<string, { expiresAt: number; balance: string | null }>();
let marketPriceCache: { expiresAt: number; prices: { ton: number | null; usdt: number | null } } | null = null;

async function fetchMarketPrices(): Promise<{ ton: number | null; usdt: number | null }> {
  if (marketPriceCache && marketPriceCache.expiresAt > Date.now()) return marketPriceCache.prices;
  let ton: number | null = null;
  let usdt: number | null = null;

  // Coinbase is a lightweight public spot-price endpoint; try it before
  // CoinGecko so shared-host rate limits do not delay the normal path.
  const coinbase = await fetchJson("coinbase-ton-price", "https://api.coinbase.com/v2/prices/TON-USD/spot", {
    headers: { accept: "application/json" }
  }, 5000);
  const coinbaseAmount = (coinbase as any)?.data?.amount;
  const coinbasePrice = typeof coinbaseAmount === "string" || typeof coinbaseAmount === "number" ? Number(coinbaseAmount) : NaN;
  if (Number.isFinite(coinbasePrice) && coinbasePrice > 0) ton = coinbasePrice;

  if (ton === null || usdt === null) {
    const coingecko = await fetchJson("coingecko-prices", "https://api.coingecko.com/api/v3/simple/price?ids=the-open-network,tether&vs_currencies=usd", {
      headers: { accept: "application/json", ...(process.env.COINGECKO_DEMO_API_KEY ? { "x-cg-demo-api-key": process.env.COINGECKO_DEMO_API_KEY } : {}) }
    }, 5000);
    const cgTon = (coingecko as any)?.["the-open-network"]?.usd;
    const cgUsdt = (coingecko as any)?.tether?.usd;
    if (ton === null && typeof cgTon === "number" && Number.isFinite(cgTon) && cgTon > 0) ton = cgTon;
    if (typeof cgUsdt === "number" && Number.isFinite(cgUsdt) && cgUsdt > 0) usdt = cgUsdt;
  }

  if (ton === null) {
    const kraken = await fetchJson("kraken-ton-price", "https://api.kraken.com/0/public/Ticker?pair=TONUSD", { headers: { accept: "application/json" } }, 5000);
    const result = (kraken as any)?.result;
    const ticker = result && typeof result === "object" ? Object.values(result)[0] as any : null;
    const parsed = Number(ticker?.c?.[0]);
    if (Number.isFinite(parsed) && parsed > 0) ton = parsed;
  }

  // USDT normally tracks USD closely, but display a live provider quote when
  // available instead of silently assuming a fixed $1.00 peg.
  if (usdt === null) {
    const coinbaseUsdt = await fetchJson("coinbase-usdt-price", "https://api.coinbase.com/v2/prices/USDT-USD/spot", {
      headers: { accept: "application/json" }
    }, 5000);
    const amount = (coinbaseUsdt as any)?.data?.amount;
    const parsed = typeof amount === "string" || typeof amount === "number" ? Number(amount) : NaN;
    if (Number.isFinite(parsed) && parsed > 0) usdt = parsed;
  }

  if (usdt === null) {
    const krakenUsdt = await fetchJson("kraken-usdt-price", "https://api.kraken.com/0/public/Ticker?pair=USDTUSD", {
      headers: { accept: "application/json" }
    }, 5000);
    const result = (krakenUsdt as any)?.result;
    const ticker = result && typeof result === "object" ? Object.values(result)[0] as any : null;
    const parsed = Number(ticker?.c?.[0]);
    if (Number.isFinite(parsed) && parsed > 0) usdt = parsed;
  }

  const prices = { ton, usdt };
  marketPriceCache = { prices, expiresAt: Date.now() + 60_000 };
  return prices;
}
function apiError(message: string, status: number) {
  return NextResponse.json(
    { error: message },
    { status, headers: { "Cache-Control": "no-store, max-age=0" } }
  );
}


const dedupeProviderRequest = createAsyncRequestDeduper<string, unknown | null>();

async function fetchJson(provider: string, url: string, init: RequestInit, timeoutMs: number): Promise<unknown | null> {
  const key = `${provider}:${url}`;
  return dedupeProviderRequest(key, async () => {
    try {
      const host = new URL(url).hostname;
      // Anonymous TonAPI allows one request per four seconds; TonCenter allows
      // one request per second. Keep keyed traffic conservative as well.
      const minimumIntervalMs = host === "tonapi.io"
        ? (process.env.TONAPI_KEY ? 1100 : 4100)
        : host === "toncenter.com"
          ? (process.env.TONCENTER_API_KEY ? 120 : 1100)
          : 0;

      // Queue waiting is not provider response time. Give queued work a bounded
      // admission window, then start a fresh timeout only when its slot opens.
      // Otherwise later requests in a serialized queue can time out before
      // they are even sent to the upstream provider.
      const queueSignal = AbortSignal.timeout(timeoutMs + (minimumIntervalMs > 0 ? 30_000 : 0));
      const execute = () => fetch(url, {
        ...init,
        cache: "no-store",
        signal: AbortSignal.timeout(timeoutMs)
      });
      const response = minimumIntervalMs > 0
        ? await withProviderRateLimit(host, minimumIntervalMs, execute, queueSignal)
        : await execute();
      if (!response.ok) {
        console.warn("[ton-account] provider returned an error", { provider, status: response.status });
        return null;
      }
      return await readBoundedJson(response, 1_048_576);
    } catch (error) {
      console.warn("[ton-account] provider request failed", {
        provider,
        error: error instanceof Error ? error.name : "unknown"
      });
      return null;
    }
  });
}

export async function GET(request: NextRequest) {
  const addressInput = request.nextUrl.searchParams.get("address")?.trim() ?? "";
  const address = normalizeTonAddress(addressInput);
  if (!address) return apiError("A valid TON wallet address is required.", 400);

  const cached = accountCache.get(address);
  if (cached && cached.expiresAt > Date.now()) {
    return NextResponse.json(cached.payload, { headers: { "Cache-Control": "no-store, max-age=0" } });
  }

  const failedUntil = accountFailureCache.get(address);
  if (failedUntil && failedUntil > Date.now()) {
    return apiError("TON providers could not verify this balance. Please retry in about a minute.", 503);
  }
  if (failedUntil) accountFailureCache.delete(address);

  // Bound uncached requests before they fan out to multiple public providers.
  // This process-local guard is defense-in-depth, not a distributed edge limit.
  const admission = consumeTonAccountRequest("ton-account-global");
  if (!admission.allowed) {
    return NextResponse.json(
      { error: "Too many TON account requests. Please retry shortly." },
      {
        status: 429,
        headers: {
          "Cache-Control": "no-store, max-age=0",
          "Retry-After": String(admission.retryAfterSeconds)
        }
      }
    );
  }
  if (cached) accountCache.delete(address);

  const cachedJetton = jettonCache.get(address);
  const hasCachedJetton = Boolean(cachedJetton && cachedJetton.expiresAt > Date.now());
  if (cachedJetton && !hasCachedJetton) jettonCache.delete(address);

  try {
    // Use TonCenter for the normal request path. Cache token results separately
    // so provider rate limits do not trigger another pair of requests per page view.
    const preferTonCenter = Boolean(process.env.TONCENTER_API_KEY);
    const tonApiHeaders = { accept: "application/json", ...(process.env.TONAPI_KEY ? { Authorization: `Bearer ${process.env.TONAPI_KEY}` } : {}) };
    const tonCenterHeaders = { accept: "application/json", ...(process.env.TONCENTER_API_KEY ? { "X-API-Key": process.env.TONCENTER_API_KEY } : {}) };

    const [balanceData, transactionsData, jettonData, pricesResponse] = await Promise.all([
      preferTonCenter
        ? fetchJson("toncenter-balance", `${TONCENTER}/getAddressBalance?address=${encodeURIComponent(address)}`, { headers: tonCenterHeaders }, 10000)
        : fetchJson("tonapi-balance", `${TONAPI}/accounts/${encodeURIComponent(address)}`, { headers: tonApiHeaders }, 10000),
      preferTonCenter
        ? fetchJson("toncenter-transactions", `${TONCENTER}/getTransactions?address=${encodeURIComponent(address)}&limit=10`, { headers: tonCenterHeaders }, 10000)
        : fetchJson("tonapi-transactions", `${TONAPI}/blockchain/accounts/${encodeURIComponent(address)}/transactions?limit=10`, { headers: tonApiHeaders }, 10000),
      hasCachedJetton ? Promise.resolve(null) : preferTonCenter
        ? fetchJson("toncenter-usdt", `https://toncenter.com/api/v3/jetton/wallets?owner_address=${encodeURIComponent(address)}&jetton_address=${USDT_MASTER}&limit=1`, { headers: tonCenterHeaders }, 7000)
        : fetchJson("tonapi-usdt", `${TONAPI}/accounts/${encodeURIComponent(address)}/jettons`, { headers: tonApiHeaders }, 7000),
      withFallbackTimeout(fetchMarketPrices(), 2500, { ton: null, usdt: null })
    ]);

    let balanceNano = preferTonCenter
      ? parseTonBalanceResponse(balanceData)
      : parseTonApiBalanceResponse(balanceData);
    if (balanceNano === null) {
      const fallbackBalanceData = preferTonCenter
        ? await fetchJson("tonapi-balance", `${TONAPI}/accounts/${encodeURIComponent(address)}`, { headers: tonApiHeaders }, 10000)
        : await fetchJson("toncenter-balance", `${TONCENTER}/getAddressBalance?address=${encodeURIComponent(address)}`, { headers: tonCenterHeaders }, 10000);
      balanceNano = preferTonCenter
        ? parseTonApiBalanceResponse(fallbackBalanceData)
        : parseTonBalanceResponse(fallbackBalanceData);
    }

    let transactions = preferTonCenter
      ? parseTonTransactionsResponse(transactionsData)
      : parseTonApiTransactionsResponse(transactionsData);
    if (transactions === null) {
      const fallbackTransactionsData = preferTonCenter
        ? await fetchJson("tonapi-transactions", `${TONAPI}/blockchain/accounts/${encodeURIComponent(address)}/transactions?limit=10`, { headers: tonApiHeaders }, 10000)
        : await fetchJson("toncenter-transactions", `${TONCENTER}/getTransactions?address=${encodeURIComponent(address)}&limit=10`, { headers: tonCenterHeaders }, 10000);
      transactions = preferTonCenter
        ? parseTonApiTransactionsResponse(fallbackTransactionsData)
        : parseTonTransactionsResponse(fallbackTransactionsData);
    }

    let usdtBalance: string | null = hasCachedJetton
      ? cachedJetton!.balance
      : preferTonCenter
        ? parseJettonBalanceResponse(jettonData, USDT_MASTER)
        : parseTonApiJettonBalanceResponse(jettonData, USDT_MASTER);
    if (!hasCachedJetton && usdtBalance === null) {
      const fallbackJettonData = preferTonCenter
        ? await fetchJson("tonapi-usdt", `${TONAPI}/accounts/${encodeURIComponent(address)}/jettons`, { headers: tonApiHeaders }, 7000)
        : await fetchJson("toncenter-usdt", `https://toncenter.com/api/v3/jetton/wallets?owner_address=${encodeURIComponent(address)}&jetton_address=${USDT_MASTER}&limit=1`, { headers: tonCenterHeaders }, 7000);
      usdtBalance = preferTonCenter
        ? parseTonApiJettonBalanceResponse(fallbackJettonData, USDT_MASTER)
        : parseJettonBalanceResponse(fallbackJettonData, USDT_MASTER);
    }
    if (!hasCachedJetton) {
      jettonCache.set(address, {
        balance: usdtBalance,
        expiresAt: Date.now() + (usdtBalance === null ? JETTON_FAILURE_CACHE_TTL_MS : JETTON_CACHE_TTL_MS)
      });
      if (jettonCache.size > 500) {
        const oldestAddress = jettonCache.keys().next().value;
        if (oldestAddress) jettonCache.delete(oldestAddress);
      }
    }

    if (balanceNano === null) {
      accountFailureCache.set(address, Date.now() + ACCOUNT_FAILURE_CACHE_TTL_MS);
      if (accountFailureCache.size > 100) {
        const oldestAddress = accountFailureCache.keys().next().value;
        if (oldestAddress) accountFailureCache.delete(oldestAddress);
      }
      return apiError("TON balance could not be verified by either provider. Please retry in about a minute.", 502);
    }

    accountFailureCache.delete(address);
    // Optional history and token metadata must not block a verified balance.
    const payload = {
      address,
      balanceNano,
      priceUsd: pricesResponse?.ton ?? null,
      usdtBalance,
      usdtPriceUsd: pricesResponse?.usdt ?? null,
      transactions: transactions ?? [],
      fetchedAt: new Date().toISOString()
    };
    accountCache.set(address, { expiresAt: Date.now() + ACCOUNT_CACHE_TTL_MS, payload });
    if (accountCache.size > 100) {
      const oldestAddress = accountCache.keys().next().value;
      if (oldestAddress) accountCache.delete(oldestAddress);
    }
    return NextResponse.json(payload, { headers: { "Cache-Control": "no-store, max-age=0" } });
  } catch (error) {
    console.error("[ton-account] unexpected route failure", error instanceof Error ? error.name : "unknown");
    return apiError("Could not reach TON data providers. Please retry.", 502);
  }
}
