import { NextRequest, NextResponse } from "next/server";
import { normalizeTonAddress } from "../../../../lib/ton-address";
import { parseJettonBalanceResponse, parseTonApiJettonBalanceResponse, parseTonBalanceResponse, parseTonTransactionsResponse } from "../../../../lib/ton-account";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const TONCENTER = "https://toncenter.com/api/v2";
const USDT_MASTER = "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs";

function apiError(message: string, status: number) {
  return NextResponse.json(
    { error: message },
    { status, headers: { "Cache-Control": "no-store, max-age=0" } }
  );
}

export async function GET(request: NextRequest) {
  const addressInput = request.nextUrl.searchParams.get("address")?.trim() ?? "";
  const address = normalizeTonAddress(addressInput);
  if (!address) return apiError("A valid TON wallet address is required.", 400);

  try {
    const [balanceResponse, transactionsResponse, jettonResponse, tonApiJettonResponse, pricesResponse] = await Promise.all([
      fetch(`${TONCENTER}/getAddressBalance?address=${encodeURIComponent(address)}`, {
        headers: { accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(10000)
      }),
      fetch(`${TONCENTER}/getTransactions?address=${encodeURIComponent(address)}&limit=10`, {
        headers: { accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(10000)
      }),
      fetch(`https://toncenter.com/api/v3/jetton/wallets?owner_address=${encodeURIComponent(address)}&jetton_address=${USDT_MASTER}&limit=1`, {
        headers: { accept: "application/json", ...(process.env.TONCENTER_API_KEY ? { "X-API-Key": process.env.TONCENTER_API_KEY } : {}) },
        cache: "no-store", signal: AbortSignal.timeout(7000)
      }).then(async (response) => response.ok ? response.json() : null).catch(() => null),
      fetch(`https://tonapi.io/v2/accounts/${encodeURIComponent(address)}/jettons`, {
        headers: { accept: "application/json", ...(process.env.TONAPI_KEY ? { Authorization: `Bearer ${process.env.TONAPI_KEY}` } : {}) },
        cache: "no-store", signal: AbortSignal.timeout(7000)
      }).then(async (response) => response.ok ? response.json() : null).catch(() => null),
      fetch("https://api.coingecko.com/api/v3/simple/price?ids=the-open-network,tether&vs_currencies=usd", {
        headers: { accept: "application/json", ...(process.env.COINGECKO_DEMO_API_KEY ? { "x-cg-demo-api-key": process.env.COINGECKO_DEMO_API_KEY } : {}) },
        next: { revalidate: 60 }, signal: AbortSignal.timeout(5000)
      }).then(async (response) => {
        if (!response.ok) return null;
        const data = await response.json();
        const ton = data?.["the-open-network"]?.usd;
        const usdt = data?.tether?.usd;
        return { ton: typeof ton === "number" && Number.isFinite(ton) ? ton : null, usdt: typeof usdt === "number" && Number.isFinite(usdt) ? usdt : null };
      }).catch(() => null)
    ]);

    if (!balanceResponse.ok || !transactionsResponse.ok) {
      return apiError("TON data provider is temporarily unavailable.", 502);
    }

    const [balanceData, transactionsData] = await Promise.all([balanceResponse.json(), transactionsResponse.json()]);
    const balanceNano = parseTonBalanceResponse(balanceData);
    const transactions = parseTonTransactionsResponse(transactionsData);
    const tonCenterUsdt = parseJettonBalanceResponse(jettonResponse, USDT_MASTER);
    const tonApiUsdt = parseTonApiJettonBalanceResponse(tonApiJettonResponse, USDT_MASTER);
    // Prefer a verified non-zero result from either indexer. A zero from one indexer
    // must not hide a non-zero balance returned by the other.
    const usdtBalance = tonCenterUsdt && tonCenterUsdt !== "0"
      ? tonCenterUsdt
      : tonApiUsdt && tonApiUsdt !== "0"
        ? tonApiUsdt
        : tonCenterUsdt ?? tonApiUsdt;

    if (balanceNano === null || transactions === null) {
      return apiError("TON data could not be verified.", 502);
    }

    return NextResponse.json({
      address,
      balanceNano,
      priceUsd: pricesResponse?.ton ?? null,
      usdtBalance,
      usdtPriceUsd: pricesResponse?.usdt ?? null,
      transactions,
      fetchedAt: new Date().toISOString()
    }, { headers: { "Cache-Control": "no-store, max-age=0" } });
  } catch {
    return apiError("Could not reach the TON data provider. Please retry.", 502);
  }
}
