import test from "node:test";
import assert from "node:assert/strict";
import {
  TONDepositPolicyError,
  validateTONTestnetDepositObservation
} from "../tgcloud/lib/ton-deposit-policy.js";

const accountHash = "11".repeat(32);
const txHash = "22".repeat(32);
const rootHash = "33".repeat(32);
const fileHash = "44".repeat(32);

function fixture(overrides = {}) {
  return {
    network: "ton-testnet",
    verificationMethod: "secure-liteserver-proved-account-history",
    transaction: {
      accountWorkchain: 0,
      accountHashHex: accountHash,
      transactionHashHex: txHash,
      logicalTime: 123456,
      inbound: {
        kind: "internal",
        destinationWorkchain: 0,
        destinationHashHex: accountHash,
        bounced: false,
        amountNano: "1000000000"
      },
      description: {
        type: "ordinary",
        aborted: false,
        bouncePhasePresent: false,
        actionPhasePresent: true,
        actionPhaseSuccess: true
      }
    },
    masterchain: {
      network: "ton-testnet",
      seqno: 900000,
      rootHashHex: rootHash,
      fileHashHex: fileHash
    },
    ...overrides
  };
}

const policy = {
  destination: { workchain: 0, accountHashHex: accountHash },
  minimumAmountNano: "100000000"
};

test("accepts only a well-formed testnet observation and never authorizes credit", () => {
  const result = validateTONTestnetDepositObservation(fixture(), policy);
  assert.equal(result.network, "ton-testnet");
  assert.equal(result.amountNano, "1000000000");
  assert.equal(result.creditAuthorized, false);
  assert.equal(result.transactionHashHex, txHash);
});

test("rejects wrong network and untrusted/indexer verification methods", () => {
  assert.throws(() => validateTONTestnetDepositObservation(
    fixture({ network: "ton-mainnet" }), policy
  ), (error) => error instanceof TONDepositPolicyError && error.code === "wrong_network");

  assert.throws(() => validateTONTestnetDepositObservation(
    fixture({ verificationMethod: "tonapi-indexed-transaction" }), policy
  ), (error) => error.code === "untrusted_verification_method");
});

test("rejects account, transaction and masterchain identity mismatches", () => {
  const cases = [
    fixture({ transaction: { ...fixture().transaction, accountHashHex: "55".repeat(32) } }),
    fixture({ transaction: { ...fixture().transaction, logicalTime: 0 } }),
    fixture({ masterchain: { ...fixture().masterchain, rootHashHex: "bad" } }),
    fixture({ masterchain: { ...fixture().masterchain, network: "ton-mainnet" } })
  ];
  for (const observation of cases) {
    assert.throws(() => validateTONTestnetDepositObservation(observation, policy));
  }
});

test("rejects bounced, external, wrong-destination, aborted and failed transactions", () => {
  const base = fixture();
  const bad = [
    { ...base.transaction, inbound: { ...base.transaction.inbound, kind: "external" } },
    { ...base.transaction, inbound: { ...base.transaction.inbound, bounced: true } },
    { ...base.transaction, inbound: { ...base.transaction.inbound, destinationHashHex: "66".repeat(32) } },
    { ...base.transaction, description: { ...base.transaction.description, aborted: true } },
    { ...base.transaction, description: { ...base.transaction.description, bouncePhasePresent: true } },
    { ...base.transaction, description: { ...base.transaction.description, actionPhaseSuccess: false } },
    { ...base.transaction, description: { ...base.transaction.description, type: "tick-tock" } }
  ];
  for (const transaction of bad) {
    assert.throws(() => validateTONTestnetDepositObservation(
      { ...base, transaction }, policy
    ));
  }
});

test("uses integer nano-TON arithmetic and rejects malformed or insufficient amounts", () => {
  for (const amountNano of ["", "-1", "1.5", "01", "1e9", "99999999"]) {
    const base = fixture();
    const transaction = {
      ...base.transaction,
      inbound: { ...base.transaction.inbound, amountNano }
    };
    assert.throws(() => validateTONTestnetDepositObservation(
      { ...base, transaction }, policy
    ));
  }
});

test("rejects a policy without an explicit valid minimum or destination", () => {
  assert.throws(() => validateTONTestnetDepositObservation(fixture(), {
    ...policy, minimumAmountNano: "0"
  }));
  assert.throws(() => validateTONTestnetDepositObservation(fixture(), {
    minimumAmountNano: "1"
  }));
});
