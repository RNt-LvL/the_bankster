import test from "node:test";
import assert from "node:assert/strict";
import {
  isValidLedgerIdempotencyKey,
  parseAtomicAmount,
  validateBalancedLedgerLines,
  validateStakingPosition
} from "../lib/asset-ledger.ts";

test("atomic amounts use exact integer strings and reject zero or malformed values", () => {
  assert.equal(parseAtomicAmount("1"), 1n);
  assert.equal(parseAtomicAmount("9007199254740993123456789"), 9007199254740993123456789n);
  for (const value of ["0", "-1", "01", "1.0", "1e9", "", "9".repeat(79), 1]) {
    assert.equal(parseAtomicAmount(value), null);
  }
});

test("ledger requires balanced debit and credit for every asset and network", () => {
  assert.equal(validateBalancedLedgerLines([
    { accountId: "a", assetCode: "TON", network: "ton-mainnet", direction: "debit", amountAtomic: "100" },
    { accountId: "b", assetCode: "TON", network: "ton-mainnet", direction: "credit", amountAtomic: "100" }
  ]), true);
  assert.equal(validateBalancedLedgerLines([
    { accountId: "a", assetCode: "TON", network: "ton-mainnet", direction: "debit", amountAtomic: "100" },
    { accountId: "b", assetCode: "USDT", network: "ton-mainnet", direction: "credit", amountAtomic: "100" }
  ]), false);
  assert.equal(validateBalancedLedgerLines([
    { accountId: "a", assetCode: "TON", network: "ton-mainnet", direction: "debit", amountAtomic: "101" },
    { accountId: "b", assetCode: "TON", network: "ton-mainnet", direction: "credit", amountAtomic: "100" }
  ]), false);
  assert.equal(validateBalancedLedgerLines([]), false);
});

test("ledger rejects malformed or unsafe entries", () => {
  assert.equal(validateBalancedLedgerLines([
    { accountId: "a", assetCode: "TON", network: "ton-mainnet", direction: "debit", amountAtomic: "1" },
    { accountId: "b", assetCode: "TON", network: "ton-mainnet", direction: "credit", amountAtomic: "1", extra: true }
  ]), true);
  assert.equal(validateBalancedLedgerLines([
    { accountId: "a", assetCode: "TON", network: "ton-mainnet", direction: "debit", amountAtomic: "1" },
    { accountId: "b", assetCode: "TON", network: "ton-mainnet", direction: "credit", amountAtomic: "1.0" }
  ]), false);
});

test("staking lifecycle requires a positive principal and required dates", () => {
  assert.equal(validateStakingPosition({ principalAtomic: "100", status: "planned" }), true);
  assert.equal(validateStakingPosition({ principalAtomic: "100", status: "active", startsAt: "2026-01-01T00:00:00Z" }), true);
  assert.equal(validateStakingPosition({ principalAtomic: "100", status: "active" }), false);
  assert.equal(validateStakingPosition({ principalAtomic: "100", status: "unbonding", startsAt: "2026-01-01T00:00:00Z" }), false);
  assert.equal(validateStakingPosition({ principalAtomic: "0", status: "planned" }), false);
});

test("idempotency keys are bounded opaque identifiers", () => {
  assert.equal(isValidLedgerIdempotencyKey("deposit:123456"), true);
  assert.equal(isValidLedgerIdempotencyKey("short"), false);
  assert.equal(isValidLedgerIdempotencyKey(" leading-space"), false);
  assert.equal(isValidLedgerIdempotencyKey("bad\nkey"), false);
});
