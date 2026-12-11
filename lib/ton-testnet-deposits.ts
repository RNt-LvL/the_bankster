import { normalizeTonAddress } from "./ton-address.ts";

export type TestnetTransactionCursor = { lt: string; hash: string };

export type TestnetIncomingTransfer = {
  transactionHash: string;
  logicalTime: string | null;
  timestamp: number | null;
  source: string | null;
  destination: string;
  amountNano: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Extract only native TON inbound messages whose destination exactly matches
 * the requested wallet. This is observation data, never a balance or credit.
 */
export function parseTestnetIncomingTransfers(
  payload: unknown,
  requestedAddress: string
): TestnetIncomingTransfer[] | null {
  const expectedAddress = normalizeTonAddress(requestedAddress);
  if (!expectedAddress || !isRecord(payload) || payload.ok !== true || !Array.isArray(payload.result)) {
    return null;
  }

  const transfers: TestnetIncomingTransfer[] = [];
  const seenTransactions = new Set<string>();
  for (const candidate of payload.result.slice(0, 100)) {
    if (!isRecord(candidate)) continue;
    const transactionId = isRecord(candidate.transaction_id) ? candidate.transaction_id : null;
    const message = isRecord(candidate.in_msg) ? candidate.in_msg : null;
    if (!transactionId || !message) continue;

    const hash = transactionId.hash;
    const value = message.value;
    const destination = normalizeTonAddress(message.destination);
    if (
      typeof hash !== "string" ||
      hash.length < 16 ||
      hash.length > 128 ||
      !/^[A-Za-z0-9_+/=-]+$/.test(hash) ||
      typeof value !== "string" && !(typeof value === "number" && Number.isSafeInteger(value)) ||
      !/^\d+$/.test(String(value)) ||
      BigInt(String(value)) <= 0n ||
      destination !== expectedAddress
    ) continue;

    // A provider page can contain repeated rows; expose each chain transaction once.
    if (seenTransactions.has(hash)) continue;
    seenTransactions.add(hash);

    const source = normalizeTonAddress(message.source);
    const rawLogicalTime = transactionId.lt;
    const logicalTime = (typeof rawLogicalTime === "string" && /^\d{1,24}$/.test(rawLogicalTime)) ||
      (typeof rawLogicalTime === "number" && Number.isSafeInteger(rawLogicalTime) && rawLogicalTime >= 0)
      ? String(rawLogicalTime)
      : null;
    const timestamp = typeof candidate.utime === "number" &&
      Number.isSafeInteger(candidate.utime) && candidate.utime > 0
      ? candidate.utime
      : null;

    transfers.push({
      transactionHash: hash,
      logicalTime,
      timestamp,
      source,
      destination: expectedAddress,
      amountNano: String(value)
    });
  }

  return transfers;
}

/**
 * Return the TON Center pagination cursor for the oldest raw transaction in
 * a newest-first page. This uses all transactions, not only inbound transfers,
 * so outgoing/empty-message transactions cannot break historical pagination.
 */
export function getTestnetTransactionPageCursor(payload: unknown): {
  transactionCount: number;
  cursor: TestnetTransactionCursor | null;
} | null {
  if (!isRecord(payload) || payload.ok !== true || !Array.isArray(payload.result)) return null;
  const page = payload.result.slice(0, 100);
  if (page.length === 0) return { transactionCount: 0, cursor: null };
  const oldest = page[page.length - 1];
  if (!isRecord(oldest) || !isRecord(oldest.transaction_id)) return null;
  const lt = oldest.transaction_id.lt;
  const hash = oldest.transaction_id.hash;
  if (
    !(typeof lt === "string" && /^\d{1,24}$/.test(lt)) ||
    typeof hash !== "string" ||
    hash.length < 16 ||
    hash.length > 128 ||
    !/^[A-Za-z0-9_+/=-]+$/.test(hash)
  ) return null;
  return { transactionCount: page.length, cursor: { lt, hash } };
}

/**
 * Match a provider response to one exact account transaction. null means the
 * provider payload itself was invalid; false is only a non-match, not proof
 * that the transaction was removed from canonical chain history.
 */
export function matchesTestnetTransaction(
  payload: unknown,
  expectedLogicalTime: string,
  expectedHash: string
): boolean | null {
  if (!isRecord(payload) || payload.ok !== true || !Array.isArray(payload.result)) return null;
  return payload.result.some((candidate) => {
    if (!isRecord(candidate) || !isRecord(candidate.transaction_id)) return false;
    const hash = candidate.transaction_id.hash;
    const lt = candidate.transaction_id.lt;
    return typeof hash === "string" && hash.toLowerCase() === expectedHash.toLowerCase() &&
      (typeof lt === "string" || typeof lt === "number") && String(lt) === expectedLogicalTime;
  });
}
