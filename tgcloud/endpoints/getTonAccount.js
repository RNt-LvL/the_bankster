import { EndpointError, fetch } from "sdk";
import { normalizeTonAddress } from "../lib/ton-address.js";
import { parseMarketPrices, parseTonApiBalance, parseTonApiTransactions, parseTonApiUsdtBalance } from "../lib/ton-account.js";

const TONAPI = "https://tonapi.io/v2";
const USDT_MASTER = "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs";
const MAX_TRANSACTIONS = 10;

function fail(message, code) {
  throw new EndpointError(message, { code });
}

async function getJson(url) {
  try {
    const response = await fetch(url, { headers: { accept: "application/json" } });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

async function getMarketPrices() {
  const payload = await getJson(
    "https://api.coingecko.com/api/v3/simple/price?ids=the-open-network,tether&vs_currencies=usd"
  );
  return parseMarketPrices(payload);
}

export default async function (input, ctx) {
  if (!ctx?.initData?.user || !Number.isSafeInteger(ctx.initData.user.id) || ctx.initData.user.id <= 0) {
    fail("A verified Telegram Mini App user is required.", "TELEGRAM_USER_REQUIRED");
  }
  const address = normalizeTonAddress(input?.address);
  if (!address) fail("A valid TON wallet address is required.", "INVALID_TON_ADDRESS");

  const encoded = encodeURIComponent(address);
  const [account, transactionPayload, jettonPayload, prices] = await Promise.all([
    getJson(TONAPI + "/accounts/" + encoded),
    getJson(TONAPI + "/blockchain/accounts/" + encoded + "/transactions?limit=" + MAX_TRANSACTIONS),
    getJson(TONAPI + "/accounts/" + encoded + "/jettons"),
    getMarketPrices()
  ]);

  if (!account || typeof account.balance !== "string" || !/^\d+$/.test(account.balance)) {
    fail("TON balance could not be verified. Please retry later.", "TON_PROVIDER_UNAVAILABLE");
  }

  return {
    address,
    balanceNano,
    priceUsd: prices.ton,
    usdtBalance: parseTonApiUsdtBalance(jettonPayload, USDT_MASTER),
    usdtPriceUsd: prices.usdt,
    transactions: parseTonApiTransactions(transactionPayload),
    fetchedAt: new Date().toISOString()
  };
}
