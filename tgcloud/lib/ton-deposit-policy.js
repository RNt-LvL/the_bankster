/**
 * TON testnet deposit policy gate for Telegram Serverless.
 *
 * This module validates the shape and business semantics of a result produced
 * by a separately trusted proof verifier. It does NOT verify TON BOCs,
 * masterchain signatures, validator transitions, shard inclusion, or finality.
 * Never pass raw TonAPI/TON Center transaction JSON here and never use this
 * function alone to authorize a ledger credit.
 */

const HASH_HEX = /^[0-9a-f]{64}$/i;
const DECIMAL_NANO = /^(0|[1-9][0-9]{0,29})$/;
const MAX_SEQNO = 0xffffffff;

export class TONDepositPolicyError extends Error {
  constructor(code) {
    super(code);
    this.name = "TONDepositPolicyError";
    this.code = code;
  }
}

function reject(code) {
  throw new TONDepositPolicyError(code);
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Validate an already proof-checked TON testnet observation.
 *
 * Required proof metadata is deliberately explicit so an adapter cannot
 * accidentally treat an indexed transaction as a verified deposit. The
 * metadata is still only an assertion by the caller; cryptographic trust must
 * be established by the verifier implementation before this function runs.
 */
export function validateTONTestnetDepositObservation(observation, policy) {
  if (!isRecord(observation) || !isRecord(policy)) reject("invalid_input");

  if (observation.network !== "ton-testnet") reject("wrong_network");
  if (observation.verificationMethod !== "secure-liteserver-proved-account-history") {
    reject("untrusted_verification_method");
  }

  const destination = policy.destination;
  const tx = observation.transaction;
  const anchor = observation.masterchain;

  if (!isRecord(destination) || !isRecord(tx) || !isRecord(anchor)) {
    reject("missing_proof_context");
  }

  if (!Number.isInteger(destination.workchain) ||
      !Number.isInteger(tx.accountWorkchain) ||
      destination.workchain !== tx.accountWorkchain ||
      !HASH_HEX.test(destination.accountHashHex ?? "") ||
      !HASH_HEX.test(tx.accountHashHex ?? "") ||
      destination.accountHashHex.toLowerCase() !== tx.accountHashHex.toLowerCase() ||
      !HASH_HEX.test(tx.transactionHashHex ?? "") ||
      !Number.isSafeInteger(tx.logicalTime) || tx.logicalTime <= 0) {
    reject("transaction_identity_mismatch");
  }

  if (anchor.network !== "ton-testnet" ||
      !Number.isInteger(anchor.seqno) || anchor.seqno <= 0 ||
      anchor.seqno > MAX_SEQNO ||
      !HASH_HEX.test(anchor.rootHashHex ?? "") ||
      !HASH_HEX.test(anchor.fileHashHex ?? "")) {
    reject("invalid_masterchain_anchor");
  }

  const inbound = tx.inbound;
  const description = tx.description;
  if (!isRecord(inbound) || !isRecord(description)) reject("missing_transaction_semantics");

  if (inbound.kind !== "internal" ||
      inbound.bounced !== false ||
      inbound.destinationWorkchain !== destination.workchain ||
      !HASH_HEX.test(inbound.destinationHashHex ?? "") ||
      inbound.destinationHashHex.toLowerCase() !== destination.accountHashHex.toLowerCase()) {
    reject("invalid_inbound_message");
  }

  if (!DECIMAL_NANO.test(inbound.amountNano ?? "")) reject("invalid_amount");
  const amount = BigInt(inbound.amountNano);
  const minimum = policy.minimumAmountNano;
  if (typeof minimum !== "string" || !DECIMAL_NANO.test(minimum)) {
    reject("invalid_minimum_amount");
  }
  if (BigInt(minimum) <= 0n) reject("invalid_minimum_amount");
  if (amount <= 0n || amount < BigInt(minimum)) reject("amount_below_minimum");

  if (description.type !== "ordinary" ||
      description.aborted !== false ||
      description.bouncePhasePresent !== false ||
      (description.actionPhasePresent === true && description.actionPhaseSuccess !== true)) {
    reject("transaction_not_creditable");
  }

  // This is a validated observation, not a ledger authorization token.
  return Object.freeze({
    network: "ton-testnet",
    destinationAccountHashHex: destination.accountHashHex.toLowerCase(),
    transactionHashHex: tx.transactionHashHex.toLowerCase(),
    logicalTime: tx.logicalTime,
    amountNano: amount.toString(),
    masterchainSeqno: anchor.seqno,
    verificationMethod: observation.verificationMethod,
    creditAuthorized: false
  });
}
