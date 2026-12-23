import { normalizeTonAddress } from "./ton-address.mjs";

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseTestnetIncomingTransfers(payload, requestedAddress) {
  const expectedAddress = normalizeTonAddress(requestedAddress);
  if (!expectedAddress || !isRecord(payload) || payload.ok !== true || !Array.isArray(payload.result)) return null;
  const transfers = [];
  const seenTransactions = new Set();
  for (const candidate of payload.result.slice(0, 100)) {
    if (!isRecord(candidate)) continue;
    const transactionId = isRecord(candidate.transaction_id) ? candidate.transaction_id : null;
    const message = isRecord(candidate.in_msg) ? candidate.in_msg : null;
    if (!transactionId || !message) continue;
    const hash = transactionId.hash;
    const value = message.value;
    const destination = normalizeTonAddress(message.destination);
    if (typeof hash !== "string" || hash.length < 16 || hash.length > 128 ||
        !/^[A-Za-z0-9_+/=-]+$/.test(hash) ||
        (typeof value !== "string" && !(typeof value === "number" && Number.isSafeInteger(value))) ||
        !/^\d+$/.test(String(value)) || BigInt(String(value)) <= 0n ||
        destination !== expectedAddress) continue;
    if (seenTransactions.has(hash)) continue;
    seenTransactions.add(hash);
    const source = normalizeTonAddress(message.source);
    const rawLogicalTime = transactionId.lt;
    const logicalTime = (typeof rawLogicalTime === "string" && /^\d{1,24}$/.test(rawLogicalTime)) ||
      (typeof rawLogicalTime === "number" && Number.isSafeInteger(rawLogicalTime) && rawLogicalTime >= 0)
      ? String(rawLogicalTime) : null;
    const timestamp = typeof candidate.utime === "number" && Number.isSafeInteger(candidate.utime) && candidate.utime > 0
      ? candidate.utime : null;
    transfers.push({ transactionHash: hash, logicalTime, timestamp, source, destination: expectedAddress, amountNano: String(value) });
  }
  return transfers;
}

export function getTestnetTransactionPageCursor(payload) {
  if (!isRecord(payload) || payload.ok !== true || !Array.isArray(payload.result)) return null;
  const page = payload.result.slice(0, 100);
  if (page.length === 0) return { transactionCount: 0, cursor: null };
  const oldest = page[page.length - 1];
  if (!isRecord(oldest) || !isRecord(oldest.transaction_id)) return null;
  const lt = oldest.transaction_id.lt;
  const hash = oldest.transaction_id.hash;
  if (!(typeof lt === "string" && /^\d{1,24}$/.test(lt)) ||
      typeof hash !== "string" || hash.length < 16 || hash.length > 128 ||
      !/^[A-Za-z0-9_+/=-]+$/.test(hash)) return null;
  return { transactionCount: page.length, cursor: { lt, hash } };
}

export function matchesTestnetTransaction(payload, expectedLogicalTime, expectedHash) {
  if (!isRecord(payload) || payload.ok !== true || !Array.isArray(payload.result)) return null;
  return payload.result.some((candidate) => {
    if (!isRecord(candidate) || !isRecord(candidate.transaction_id)) return false;
    const hash = candidate.transaction_id.hash;
    const lt = candidate.transaction_id.lt;
    return typeof hash === "string" && hash.toLowerCase() === expectedHash.toLowerCase() &&
      (typeof lt === "string" || typeof lt === "number") && String(lt) === expectedLogicalTime;
  });
}
