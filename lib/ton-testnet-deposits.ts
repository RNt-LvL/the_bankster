import { normalizeTonAddress } from "./ton-address.ts";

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
