import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const revalidate = 0;

const TONCENTER = "https://toncenter.com/api/v2";

function normalizeTonAddress(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const rawMatch = value.match(/^(-?\d+):([0-9a-fA-F]{64})$/);
  if (rawMatch) {
    const workchain = Number(rawMatch[1]);
    if (!Number.isSafeInteger(workchain) || workchain < -2147483648 || workchain > 2147483647) return null;
    return `${workchain}:${rawMatch[2].toLowerCase()}`;
  }
  if (!/^[A-Za-z0-9_-]{48}$/.test(value)) return null;

  const bytes = Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64");
  if (bytes.length !== 36 || (bytes[0] !== 0x11 && bytes[0] !== 0x51)) return null;
  let crc = 0;
  for (const byte of bytes.subarray(0, 34)) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc & 0x8000) !== 0 ? (crc << 1) ^ 0x1021 : crc << 1;
      crc &= 0xffff;
    }
  }
  if (bytes[34] !== (crc >> 8) || bytes[35] !== (crc & 0xff)) return null;
  const workchain = bytes[1] > 127 ? bytes[1] - 256 : bytes[1];
  return `${workchain}:${bytes.subarray(2, 34).toString("hex")}`;
}

export async function GET(request: NextRequest) {
  const addressInput = request.nextUrl.searchParams.get("address")?.trim() ?? "";
  const address = normalizeTonAddress(addressInput);
  if (!address) {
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
    const usdtMasterRaw = normalizeTonAddress("EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs");
    const matchingUsdtWallet = Array.isArray(jettonWallets)
      ? jettonWallets.find((wallet: { jetton?: unknown; balance?: unknown }) => normalizeTonAddress(wallet?.jetton) === usdtMasterRaw)
      : null;
    // The endpoint is filtered by the USDT master; still verify the returned master before trusting its balance.
    const usdtBalance = Array.isArray(jettonWallets)
      ? jettonWallets.length === 0
        ? "0"
        : matchingUsdtWallet && /^\d+$/.test(String(matchingUsdtWallet.balance))
          ? String(matchingUsdtWallet.balance)
          : null
      : null;

    if (!balanceData.ok || !transactionsData.ok || typeof balanceData.result !== "string" || !/^\d+$/.test(balanceData.result) || !Array.isArray(transactionsData.result)) {
      return NextResponse.json({ error: "TON data could not be verified." }, { status: 502 });
    }

    const transactions = Array.isArray(transactionsData.result)
      ? transactionsData.result.map((tx: {
          utime?: unknown;
          transaction_id?: { hash?: unknown; lt?: unknown };
          in_msg?: { value?: unknown; source?: unknown };
          out_msgs?: Array<{ value?: unknown; destination?: unknown }>;
        }) => {
          const safeNano = (value: unknown) =>
            typeof value === "string" && /^\d+$/.test(value) ? value : "0";
          return {
            hash: typeof tx.transaction_id?.hash === "string" ? tx.transaction_id.hash : null,
            logicalTime: typeof tx.transaction_id?.lt === "string" ? tx.transaction_id.lt : null,
            timestamp: typeof tx.utime === "number" && Number.isFinite(tx.utime) && tx.utime > 0 ? tx.utime : null,
            incomingNano: safeNano(tx.in_msg?.value),
            incomingFrom: typeof tx.in_msg?.source === "string" ? tx.in_msg.source : null,
            outgoing: Array.isArray(tx.out_msgs) ? tx.out_msgs.map((message) => ({
              nano: safeNano(message?.value),
              destination: typeof message?.destination === "string" ? message.destination : null
            })) : []
          };
        })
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
