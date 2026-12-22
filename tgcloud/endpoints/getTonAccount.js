import { EndpointError, fetch } from "sdk";
import { normalizeTonAddress } from "../lib/ton-address.js";

const TONAPI = "https://tonapi.io/v2";
const MAX_TRANSACTIONS = 10;

function fail(message, code) {
  throw new EndpointError(message, { code });
}

function parseTransactions(payload) {
  if (!payload || typeof payload !== "object" || !Array.isArray(payload.transactions)) return null;
  return payload.transactions.slice(0, MAX_TRANSACTIONS).map((transaction) => {
    const id = transaction?.transaction_id?.hash;
    const hash = typeof id === "string" ? id : null;
    const utime = transaction?.utime;
    const timestamp = Number.isSafeInteger(utime) && utime > 0 ? utime : null;
    const incoming = transaction?.in_msg;
    const incomingNano = typeof incoming?.value === "string" && /^\d+$/.test(incoming.value)
      ? incoming.value
      : "0";
    const incomingFrom = typeof incoming?.source === "string" ? incoming.source : null;
    const outgoing = Array.isArray(transaction?.out_msgs)
      ? transaction.out_msgs.slice(0, 20).map((message) => ({
          nano: typeof message?.value === "string" && /^\d+$/.test(message.value) ? message.value : "0",
          destination: typeof message?.destination === "string" ? message.destination : null
        }))
      : [];
    return { hash, timestamp, incomingNano, incomingFrom, outgoing };
  });
}

export default async function (input, ctx) {
  if (!ctx?.initData?.user || !Number.isSafeInteger(ctx.initData.user.id) || ctx.initData.user.id <= 0) {
    fail("A verified Telegram Mini App user is required.", "TELEGRAM_USER_REQUIRED");
  }
  const address = normalizeTonAddress(input?.address);
  if (!address) fail("A valid TON wallet address is required.", "INVALID_TON_ADDRESS");

  const headers = { accept: "application/json" };
  const encoded = encodeURIComponent(address);
  const [accountResponse, transactionsResponse] = await Promise.all([
    fetch(TONAPI + "/accounts/" + encoded, { headers }),
    fetch(TONAPI + "/blockchain/accounts/" + encoded + "/transactions?limit=" + MAX_TRANSACTIONS, { headers })
  ]);
  if (!accountResponse.ok || !transactionsResponse.ok) {
    fail("TON data provider is temporarily unavailable. Please retry later.", "TON_PROVIDER_UNAVAILABLE");
  }
  const [account, transactionPayload] = await Promise.all([
    accountResponse.json(),
    transactionsResponse.json()
  ]);
  if (!account || typeof account.balance !== "string" || !/^\d+$/.test(account.balance)) {
    fail("TON provider returned an invalid account response.", "TON_PROVIDER_INVALID_RESPONSE");
  }
  const transactions = parseTransactions(transactionPayload);
  if (!transactions) fail("TON provider returned invalid transaction data.", "TON_PROVIDER_INVALID_RESPONSE");

  return {
    balanceNano: account.balance,
    priceUsd: null,
    usdtBalance: null,
    usdtPriceUsd: null,
    transactions,
    fetchedAt: new Date().toISOString()
  };
}
