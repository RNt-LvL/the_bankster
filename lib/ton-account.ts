import { normalizeTonAddress } from "./ton-address";

type TonTransaction = {
  hash: string | null;
  logicalTime: string | null;
  timestamp: number | null;
  incomingNano: string;
  incomingFrom: string | null;
  outgoing: Array<{ nano: string; destination: string | null }>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function safeNano(value: unknown): string {
  return typeof value === "string" && /^\\d+$/.test(value) ? value : "0";
}

/** Parse and validate the TON Center v2 balance response. */
export function parseTonBalanceResponse(value: unknown): string | null {
  if (!isRecord(value) || value.ok !== true || typeof value.result !== "string" || !/^\\d+$/.test(value.result)) {
    return null;
  }
  return value.result;
}

/** Validate and map the TON Center v2 transaction response into the UI-safe shape. */
export function parseTonTransactionsResponse(value: unknown): TonTransaction[] | null {
  if (!isRecord(value) || value.ok !== true || !Array.isArray(value.result)) return null;

  return value.result.map((item): TonTransaction => {
    const tx = isRecord(item) ? item : {};
    const transactionId = isRecord(tx.transaction_id) ? tx.transaction_id : {};
    const inMessage = isRecord(tx.in_msg) ? tx.in_msg : {};
    const outMessages = Array.isArray(tx.out_msgs) ? tx.out_msgs : [];

    return {
      hash: typeof transactionId.hash === "string" ? transactionId.hash : null,
      logicalTime: typeof transactionId.lt === "string" ? transactionId.lt : null,
      timestamp: typeof tx.utime === "number" && Number.isFinite(tx.utime) && tx.utime > 0 ? tx.utime : null,
      incomingNano: safeNano(inMessage.value),
      incomingFrom: typeof inMessage.source === "string" ? inMessage.source : null,
      outgoing: outMessages.map((message) => {
        const msg = isRecord(message) ? message : {};
        return {
          nano: safeNano(msg.value),
          destination: typeof msg.destination === "string" ? msg.destination : null
        };
      })
    };
  });
}

/** Read a jetton balance only when the returned wallet identifies the expected master contract. */
export function parseJettonBalanceResponse(value: unknown, expectedMaster: string): string | null {
  if (!isRecord(value) || !Array.isArray(value.jetton_wallets)) return null;
  const wallets = value.jetton_wallets;
  if (wallets.length === 0) return "0";

  const expected = normalizeTonAddress(expectedMaster);
  if (!expected) return null;

  const matchingWallet = wallets.find((item) => {
    if (!isRecord(item)) return false;
    return normalizeTonAddress(item.jetton) === expected;
  });

  if (!isRecord(matchingWallet) || typeof matchingWallet.balance !== "string" || !/^\\d+$/.test(matchingWallet.balance)) {
    return null;
  }
  return matchingWallet.balance;
}
