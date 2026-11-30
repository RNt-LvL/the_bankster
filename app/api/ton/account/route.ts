import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const revalidate = 0;

const TONCENTER = "https://toncenter.com/api/v2";

function validTonAddress(value: string) {
  return /^(?:-?\d+:[0-9a-fA-F]{64}|[A-Za-z0-9_-]{48})$/.test(value);
}

export async function GET(request: NextRequest) {
  const address = request.nextUrl.searchParams.get("address")?.trim() ?? "";
  if (!validTonAddress(address)) {
    return NextResponse.json({ error: "A valid TON wallet address is required." }, { status: 400 });
  }

  try {
    const [balanceResponse, transactionsResponse, jettonResponse, pricesResponse] = await Promise.all([
      fetch(`${TONCENTER}/getAddressBalance?address=${encodeURIComponent(address)}`, {
        headers: { accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(10000)
      }),
      fetch(`${TONCENTER}/getTransactions?address=${encodeURIComponent(address)}&limit=10`, {
        headers: { accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(10000)
      }),
      fetch(`https://toncenter.com/api/v3/jetton/wallets?owner_address=${encodeURIComponent(address)}&jetton_address=EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs&limit=1`, {
        headers: { accept: "application/json", ...(process.env.TONCENTER_API_KEY ? { "X-API-Key": process.env.TONCENTER_API_KEY } : {}) },
        next: { revalidate: 60 }, signal: AbortSignal.timeout(7000)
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
      return NextResponse.json({ error: "TON data provider is temporarily unavailable." }, { status: 502 });
    }

    const [balanceData, transactionsData] = await Promise.all([balanceResponse.json(), transactionsResponse.json()]);
    const jettonWallets = jettonResponse?.jetton_wallets;
    const jettonWallet = Array.isArray(jettonWallets) ? jettonWallets[0] : null;
    // Keep provider errors and unexpected response shapes distinct from a verified zero balance.
    const usdtBalance = Array.isArray(jettonWallets)
      ? jettonWallets.length === 0
        ? "0"
        : jettonWallet?.jetton === "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs" && /^\\d+$/.test(String(jettonWallet.balance))
          ? String(jettonWallet.balance)
          : null
      : null;

    if (!balanceData.ok || !transactionsData.ok || typeof balanceData.result !== "string" && typeof balanceData.result !== "number") {
      return NextResponse.json({ error: "TON data could not be verified." }, { status: 502 });
    }

    const transactions = Array.isArray(transactionsData.result)
      ? transactionsData.result.map((tx: {
          utime?: number;
          transaction_id?: { hash?: string; lt?: string };
          in_msg?: { value?: string; source?: string; destination?: string; message?: string };
          out_msgs?: Array<{ value?: string; source?: string; destination?: string }>;
        }) => ({
          hash: tx.transaction_id?.hash ?? null,
          logicalTime: tx.transaction_id?.lt ?? null,
          timestamp: typeof tx.utime === "number" ? tx.utime : null,
          incomingNano: tx.in_msg?.value ?? "0",
          incomingFrom: tx.in_msg?.source ?? null,
          outgoing: (tx.out_msgs ?? []).map((message) => ({
            nano: message.value ?? "0",
            destination: message.destination ?? null
          }))
        }))
      : [];

    return NextResponse.json({
      address,
      balanceNano: String(balanceData.result),
      priceUsd: pricesResponse?.ton ?? null,
      usdtBalance,
      usdtPriceUsd: pricesResponse?.usdt ?? null,
      transactions,
      fetchedAt: new Date().toISOString()
    }, {
      headers: { "Cache-Control": "no-store, max-age=0" }
    });
  } catch {
    return NextResponse.json({ error: "Could not reach the TON data provider. Please retry." }, { status: 502 });
  }
}
