import { normalizeTonAddress } from "./ton-address.ts";

const MAX_TRANSACTIONS = 10;
const MAX_OUTGOING_MESSAGES_PER_TRANSACTION = 10;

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

function isValidNano(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === "string") return /^\d+$/.test(value);
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function safeNano(value: unknown): string {
  if (typeof value === "string" && /^\d+$/.test(value)) return value;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return String(value);
  return "0";
}

function nestedAddress(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (isRecord(value) && typeof value.address === "string") return value.address;
  return null;
}

/** Parse and validate the TON Center v2 balance response. */
export function parseTonBalanceResponse(value: unknown): string | null {
  if (!isRecord(value) || value.ok !== true || typeof value.result !== "string" || !/^\d+$/.test(value.result)) {
    return null;
  }
  return value.result;
}

/** Parse the TonAPI account balance response (nanoTON). */
export function parseTonApiBalanceResponse(value: unknown): string | null {
  if (!isRecord(value)) return null;
  const balance = value.balance;
  if (typeof balance === "string" && /^\d+$/.test(balance)) return balance;
  if (typeof balance === "number" && Number.isSafeInteger(balance) && balance >= 0) return String(balance);
  return null;
}

/** Validate and map the TON Center v2 transaction response into the UI-safe shape. */
export function parseTonTransactionsResponse(value: unknown): TonTransaction[] | null {
  if (!isRecord(value) || value.ok !== true || !Array.isArray(value.result)) return null;

  const transactions = value.result.slice(0, MAX_TRANSACTIONS).map((item): TonTransaction | null => {
    const tx = isRecord(item) ? item : {};
    const transactionId = isRecord(tx.transaction_id) ? tx.transaction_id : {};
    const inMessage = isRecord(tx.in_msg) ? tx.in_msg : {};
    const outMessages = Array.isArray(tx.out_msgs) ? tx.out_msgs.slice(0, MAX_OUTGOING_MESSAGES_PER_TRANSACTION) : [];
    if (!isValidNano(inMessage.value) || outMessages.some((message) =>
      isRecord(message) && !isValidNano(message.value)
    )) return null;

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
  return transactions.some((transaction) => transaction === null)
    ? null
    : transactions as TonTransaction[];
}

/** Parse TonAPI's blockchain transaction format into the UI-safe shape. */
export function parseTonApiTransactionsResponse(value: unknown): TonTransaction[] | null {
  if (!isRecord(value) || !Array.isArray(value.transactions)) return null;

  const transactions = value.transactions.slice(0, MAX_TRANSACTIONS).map((item): TonTransaction | null => {
    const tx = isRecord(item) ? item : {};
    const inMessage = isRecord(tx.in_msg) ? tx.in_msg : {};
    const outMessages = Array.isArray(tx.out_msgs) ? tx.out_msgs.slice(0, MAX_OUTGOING_MESSAGES_PER_TRANSACTION) : [];
    const lt = tx.lt;
    if (!isValidNano(inMessage.value) || outMessages.some((message) =>
      isRecord(message) && !isValidNano(message.value)
    )) return null;

    return {
      hash: typeof tx.hash === "string" ? tx.hash : null,
      logicalTime: typeof lt === "string" || typeof lt === "number" ? String(lt) : null,
      timestamp: typeof tx.utime === "number" && Number.isFinite(tx.utime) && tx.utime > 0 ? tx.utime : null,
      incomingNano: safeNano(inMessage.value),
      incomingFrom: nestedAddress(inMessage.source),
      outgoing: outMessages.map((message) => {
        const msg = isRecord(message) ? message : {};
        return {
          nano: safeNano(msg.value),
          destination: nestedAddress(msg.destination)
        };
      })
    };
  });
  return transactions.some((transaction) => transaction === null)
    ? null
    : transactions as TonTransaction[];
}

/** Read a jetton balance only when the returned wallet identifies the expected master contract. */
export function parseJettonBalanceResponse(value: unknown, expectedMaster: string): string | null {
  if (!isRecord(value) || !Array.isArray(value.jetton_wallets)) return null;
  const wallets = value.jetton_wallets;
  const expected = normalizeTonAddress(expectedMaster);
  if (!expected) return null;
  if (wallets.length === 0) return "0";

  const matchingWallet = wallets.find((item) => {
    if (!isRecord(item)) return false;
    return normalizeTonAddress(item.jetton) === expected;
  });

  if (!isRecord(matchingWallet) || typeof matchingWallet.balance !== "string" || !/^\d+$/.test(matchingWallet.balance)) {
    return null;
  }
  return matchingWallet.balance;
}

/** Parse TonAPI's account jetton list, verifying the master contract before accepting a balance. */
export function parseTonApiJettonBalanceResponse(value: unknown, expectedMaster: string): string | null {
  if (!isRecord(value) || !Array.isArray(value.balances)) return null;
  const expected = normalizeTonAddress(expectedMaster);
  if (!expected) return null;
  const matching = value.balances.find((item) => {
    if (!isRecord(item) || !isRecord(item.jetton)) return false;
    return normalizeTonAddress(item.jetton.address) === expected;
  });
  if (!matching) return "0";
  if (!isRecord(matching) || typeof matching.balance !== "string" || !/^\d+$/.test(matching.balance)) return null;
  return matching.balance;
}
