import { EndpointError, fetch } from "sdk";
import { normalizeTonAddress } from "../lib/ton-address.js";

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

function parseTransactions(payload) {
  if (!payload || typeof payload !== "object" || !Array.isArray(payload.transactions)) return [];
  return payload.transactions.slice(0, MAX_TRANSACTIONS).map((transaction) => {
    const hash = typeof transaction?.hash === "string" ? transaction.hash : null;
    const lt = transaction?.lt;
    const logicalTime = typeof lt === "string" || typeof lt === "number" ? String(lt) : null;
    const utime = transaction?.utime;
    const timestamp = Number.isSafeInteger(utime) && utime > 0 ? utime : null;
    const incoming = transaction?.in_msg;
    const incomingNano = typeof incoming?.value === "string" && /^\d+$/.test(incoming.value)
      ? incoming.value
      : "0";
    const source = incoming?.source;
    const incomingFrom = typeof source === "string"
      ? source
      : typeof source?.address === "string" ? source.address : null;
    const outgoing = Array.isArray(transaction?.out_msgs)
      ? transaction.out_msgs.slice(0, 10).map((message) => {
          const destination = message?.destination;
          return {
            nano: typeof message?.value === "string" && /^\d+$/.test(message.value) ? message.value : "0",
            destination: typeof destination === "string"
              ? destination
              : typeof destination?.address === "string" ? destination.address : null
          };
        })
      : [];
    return { hash, logicalTime, timestamp, incomingNano, incomingFrom, outgoing };
  });
}

function parseUsdtBalance(payload) {
  if (!payload || typeof payload !== "object" || !Array.isArray(payload.balances)) return null;
  const expectedMaster = normalizeTonAddress(USDT_MASTER);
  if (!expectedMaster) return null;
  const wallet = payload.balances.find((item) =>
    item && typeof item === "object" && item.jetton &&
    normalizeTonAddress(item.jetton.address) === expectedMaster
  );
  if (!wallet) return "0";
  return typeof wallet.balance === "string" && /^\d+$/.test(wallet.balance)
    ? wallet.balance
    : null;
}

async function getMarketPrices() {
  const payload = await getJson(
    "https://api.coingecko.com/api/v3/simple/price?ids=the-open-network,tether&vs_currencies=usd"
  );
  const ton = payload?.["the-open-network"]?.usd;
  const usdt = payload?.tether?.usd;
  return {
    ton: typeof ton === "number" && Number.isFinite(ton) && ton > 0 ? ton : null,
    usdt: typeof usdt === "number" && Number.isFinite(usdt) && usdt > 0 ? usdt : null
  };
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
    balanceNano: account.balance,
    priceUsd: prices.ton,
    usdtBalance: parseUsdtBalance(jettonPayload),
    usdtPriceUsd: prices.usdt,
    transactions: parseTransactions(transactionPayload),
    fetchedAt: new Date().toISOString()
  };
}
