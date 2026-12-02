import { NextRequest, NextResponse } from "next/server";
import { normalizeTonAddress } from "../../../../lib/ton-address";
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
const accountCache = new Map<string, { expiresAt: number; payload: Record<string, unknown> }>();

function apiError(message: string, status: number) {
  return NextResponse.json(
    { error: message },
    { status, headers: { "Cache-Control": "no-store, max-age=0" } }
  );
}

async function fetchJson(provider: string, url: string, init: RequestInit, timeoutMs: number): Promise<unknown | null> {
  try {
    const response = await fetch(url, {
      ...init,
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!response.ok) {
      console.warn("[ton-account] provider returned an error", { provider, status: response.status });
      return null;
    }
    return await response.json();
  } catch (error) {
    console.warn("[ton-account] provider request failed", {
      provider,
      error: error instanceof Error ? error.name : "unknown"
    });
    return null;
  }
}

export async function GET(request: NextRequest) {
  const addressInput = request.nextUrl.searchParams.get("address")?.trim() ?? "";
  const address = normalizeTonAddress(addressInput);
  if (!address) return apiError("A valid TON wallet address is required.", 400);

  const cached = accountCache.get(address);
  if (cached && cached.expiresAt > Date.now()) {
    return NextResponse.json(cached.payload, { headers: { "Cache-Control": "no-store, max-age=0" } });
  }
  if (cached) accountCache.delete(address);

  try {
    const [balanceData, transactionsData, jettonData, tonApiAccountData, tonApiTransactionsData, tonApiJettonData, pricesResponse] = await Promise.all([
      fetchJson("toncenter-balance", `${TONCENTER}/getAddressBalance?address=${encodeURIComponent(address)}`, {
        headers: { accept: "application/json" }
      }, 10000),
      fetchJson("toncenter-transactions", `${TONCENTER}/getTransactions?address=${encodeURIComponent(address)}&limit=10`, {
        headers: { accept: "application/json" }
      }, 10000),
      fetchJson("toncenter-usdt", `https://toncenter.com/api/v3/jetton/wallets?owner_address=${encodeURIComponent(address)}&jetton_address=${USDT_MASTER}&limit=1`, {
        headers: { accept: "application/json", ...(process.env.TONCENTER_API_KEY ? { "X-API-Key": process.env.TONCENTER_API_KEY } : {}) }
      }, 7000),
      fetchJson("tonapi-balance", `${TONAPI}/accounts/${encodeURIComponent(address)}`, {
        headers: { accept: "application/json", ...(process.env.TONAPI_KEY ? { Authorization: `Bearer ${process.env.TONAPI_KEY}` } : {}) }
      }, 10000),
      fetchJson("tonapi-transactions", `${TONAPI}/blockchain/accounts/${encodeURIComponent(address)}/transactions?limit=10`, {
        headers: { accept: "application/json", ...(process.env.TONAPI_KEY ? { Authorization: `Bearer ${process.env.TONAPI_KEY}` } : {}) }
      }, 10000),
      fetchJson("tonapi-usdt", `${TONAPI}/accounts/${encodeURIComponent(address)}/jettons`, {
        headers: { accept: "application/json", ...(process.env.TONAPI_KEY ? { Authorization: `Bearer ${process.env.TONAPI_KEY}` } : {}) }
      }, 7000),
      (async () => {
        try {
          const response = await fetch("https://api.coingecko.com/api/v3/simple/price?ids=the-open-network,tether&vs_currencies=usd", {
            headers: { accept: "application/json", ...(process.env.COINGECKO_DEMO_API_KEY ? { "x-cg-demo-api-key": process.env.COINGECKO_DEMO_API_KEY } : {}) },
            next: { revalidate: 60 },
            signal: AbortSignal.timeout(5000)
          });
          if (!response.ok) return null;
          const data = await response.json();
          const ton = data?.["the-open-network"]?.usd;
          const usdt = data?.tether?.usd;
          return {
            ton: typeof ton === "number" && Number.isFinite(ton) ? ton : null,
            usdt: typeof usdt === "number" && Number.isFinite(usdt) ? usdt : null
          };
        } catch {
          return null;
        }
      })()
    ]);

    // Use TON Center when available, and fall back to TonAPI for balance and
    // history so a temporary failure or rate limit at one indexer doesn't break the wallet view.
    const balanceNano = parseTonBalanceResponse(balanceData) ?? parseTonApiBalanceResponse(tonApiAccountData);
    const transactions = parseTonTransactionsResponse(transactionsData) ?? parseTonApiTransactionsResponse(tonApiTransactionsData);
    const tonCenterUsdt = parseJettonBalanceResponse(jettonData, USDT_MASTER);
    const tonApiUsdt = parseTonApiJettonBalanceResponse(tonApiJettonData, USDT_MASTER);
    const usdtBalance = tonCenterUsdt && tonCenterUsdt !== "0"
      ? tonCenterUsdt
      : tonApiUsdt && tonApiUsdt !== "0"
        ? tonApiUsdt
        : tonCenterUsdt ?? tonApiUsdt;

    if (balanceNano === null) {
      return apiError("TON balance could not be verified by either provider. Please retry.", 502);
    }

    // Recent activity is useful but should not prevent the wallet balance from
    // loading when both transaction indexers are temporarily unavailable.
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
