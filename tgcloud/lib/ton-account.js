import { utf8Decode } from "./encoding.js";
import { normalizeTonAddress } from "./ton-address.js";

export async function consumeTonAccountRateLimit(cache, telegramUserId) {
  if (!Number.isSafeInteger(telegramUserId) || telegramUserId <= 0) return false;
  try {
    return await cache.add("bankster:rate:ton-account:" + telegramUserId, 1, { ttl: 3 });
  } catch {
    // Cache is a best-effort edge throttle; verified identity and bounded provider requests remain mandatory.
    return true;
  }
}


export async function acquireProviderSlot(cache, host, intervalSeconds) {
  if (!host || !Number.isSafeInteger(intervalSeconds) || intervalSeconds < 1) return false;
  const key = "bankster:provider-rate:" + host;
  try {
    return await cache.add(key, 1, { ttl: intervalSeconds });
  } catch {
    // Preserve read availability if the optional distributed limiter is down.
    return true;
  }
}

export async function readBoundedJson(response, maxBytes = 1_048_576) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) {
    throw new TypeError("A positive safe JSON byte limit is required.");
  }
  const contentLength = response?.headers?.get?.("content-length");
  if (contentLength && /^\d+$/.test(contentLength.trim()) && Number(contentLength) > maxBytes) {
    await response.body?.cancel?.();
    throw new RangeError("JSON response exceeds the configured byte limit.");
  }
  const body = response?.body;
  if (!body) throw new TypeError("JSON response has no readable body.");
  const chunks = [];
  let totalBytes = 0;
  function collect(value) {
    if (!(value instanceof Uint8Array)) throw new TypeError("Invalid upstream response chunk.");
    totalBytes += value.byteLength;
    if (totalBytes > maxBytes) throw new RangeError("JSON response exceeds the configured byte limit.");
    chunks.push(value);
  }
  if (typeof body[Symbol.asyncIterator] === "function") {
    for await (const value of body) collect(value);
  } else if (typeof body.getReader === "function") {
    const reader = body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        collect(value);
      }
    } catch (error) {
      try { await reader.cancel(); } catch { /* preserve the original error */ }
      throw error;
    } finally { reader.releaseLock(); }
  } else throw new TypeError("JSON response has no readable body.");
  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(utf8Decode(bytes));
}

export function parseTonCenterBalance(payload) {
  return payload && payload.ok === true && typeof payload.result === "string" && /^\d+$/.test(payload.result)
    ? payload.result
    : null;
}

function belongsTo(value, address) {
  return address === undefined || value === undefined || normalizeTonAddress(value) === address;
}

export function parseTonApiBalance(payload, address) {
  if (!belongsTo(payload?.address, address)) return null;
  return parseNanoAtomic(payload?.balance);
}

export function parseTonApiTransactions(payload, address) {
  if (!payload || typeof payload !== "object" || !Array.isArray(payload.transactions)) return null;
  const transactions = payload.transactions.slice(0, 10).map((transaction) => {
    if (!transaction || typeof transaction !== 'object' || Array.isArray(transaction) ||
        !belongsTo(transaction.account?.address, address) || !validMessages(transaction)) return null;
    const source = transaction?.in_msg?.source;
    const incomingFrom = typeof source === "string"
      ? source
      : typeof source?.address === "string" ? source.address : null;
    const outgoing = Array.isArray(transaction?.out_msgs)
      ? transaction.out_msgs.slice(0, 10).map((message) => {
          const destination = message?.destination;
          return {
            nano: parseNanoAtomic(message?.value) ?? "0",
            destination: typeof destination === "string"
              ? destination
              : typeof destination?.address === "string" ? destination.address : null
          };
        })
      : [];
    const lt = transaction?.lt;
    return {
      hash: typeof transaction?.hash === "string" ? transaction.hash : null,
      logicalTime: typeof lt === "string" || typeof lt === "number" ? String(lt) : null,
      timestamp: Number.isSafeInteger(transaction?.utime) && transaction.utime > 0 ? transaction.utime : null,
      incomingNano: parseNanoAtomic(transaction?.in_msg?.value) ?? "0",
      incomingFrom,
      outgoing
    };
  });
  return transactions.some(transaction => transaction === null) ? null : transactions;
}

export function parseTonApiUsdtBalance(payload, masterAddress) {
  if (!payload || typeof payload !== "object" || !Array.isArray(payload.balances)) return null;
  const expected = normalizeTonAddress(masterAddress);
  if (!expected) return null;
  if (payload.balances.some(item => !normalizeTonAddress(item?.jetton?.address))) return null;
  const wallets = payload.balances.filter((item) =>
    item && typeof item === "object" && item.jetton &&
    normalizeTonAddress(item.jetton.address) === expected
  );
  if (wallets.length === 0) return "0";
  const wallet = wallets[0];
  if (wallets.length !== 1 || (wallet.jetton.decimals !== undefined && wallet.jetton.decimals !== 6)) return null;
  return typeof wallet.balance === "string" && /^\d+$/.test(wallet.balance)
    ? wallet.balance
    : null;
}


function validMessages(tx) {
  const incoming = tx.in_msg;
  const outgoing = tx.out_msgs;
  const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  if (incoming != null && (!record(incoming) || (incoming.value != null && parseNanoAtomic(incoming.value) === null))) return false;
  if (outgoing != null && (!Array.isArray(outgoing) || outgoing.some(msg => !record(msg) || parseNanoAtomic(msg.value) === null))) return false;
  return incoming?.value != null || (outgoing?.length ?? 0) > 0;
}

function parseNanoAtomic(value) {
  if (typeof value === "string" && /^\d+$/.test(value)) return value;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return String(value);
  return null;
}

function safeNano(value) { return parseNanoAtomic(value) ?? "0"; }

export function parseTonCenterTransactions(payload, address) {
  if (!payload || payload.ok !== true || !Array.isArray(payload.result)) return null;
  const transactions = payload.result.slice(0, 10).map((item) => {
    const tx = item && typeof item === "object" && !Array.isArray(item) ? item : {};
    const transactionId = tx.transaction_id && typeof tx.transaction_id === "object" ? tx.transaction_id : {};
    const inMessage = tx.in_msg && typeof tx.in_msg === "object" ? tx.in_msg : {};
    const outMessages = Array.isArray(tx.out_msgs) ? tx.out_msgs.slice(0, 10) : [];
    if (!belongsTo(tx.address?.account_address, address) || !validMessages(tx)) return null;
    return {
      hash: typeof transactionId.hash === "string" ? transactionId.hash : null,
      logicalTime: typeof transactionId.lt === "string" ? transactionId.lt : null,
      timestamp: typeof tx.utime === "number" && Number.isFinite(tx.utime) && tx.utime > 0 ? tx.utime : null,
      incomingNano: safeNano(inMessage.value),
      incomingFrom: typeof inMessage.source === "string" ? inMessage.source : null,
      outgoing: outMessages.map((message) => {
        const msg = message && typeof message === "object" && !Array.isArray(message) ? message : {};
        return {
          nano: safeNano(msg.value),
          destination: typeof msg.destination === "string" ? msg.destination : null
        };
      })
    };
  });
  return transactions.some((transaction) => transaction === null) ? null : transactions;
}

export function parseTonCenterJettonBalance(payload, masterAddress, address) {
  if (!payload || typeof payload !== "object" || !Array.isArray(payload.jetton_wallets)) return null;
  const expected = normalizeTonAddress(masterAddress);
  if (!expected) return null;
  if (payload.jetton_wallets.length === 0) return "0";
  if (payload.jetton_wallets.some(item => !normalizeTonAddress(item?.jetton))) return null;
  const wallets = payload.jetton_wallets.filter((item) =>
    item && typeof item === "object" && normalizeTonAddress(item.jetton) === expected
  );
  if (wallets.length !== 1) return null;
  const wallet = wallets[0];
  if (!belongsTo(wallet.owner, address)) return null;
  return typeof wallet.balance === "string" && /^\d+$/.test(wallet.balance)
    ? wallet.balance
    : null;
}

export function parseMarketPrices(payload) {
  const ton = payload?.["the-open-network"]?.usd;
  const usdt = payload?.tether?.usd;
  return {
    ton: typeof ton === "number" && Number.isFinite(ton) && ton > 0 ? ton : null,
    usdt: typeof usdt === "number" && Number.isFinite(usdt) && usdt > 0 ? usdt : null
  };
}
