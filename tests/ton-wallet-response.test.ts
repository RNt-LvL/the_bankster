import test from "node:test";
import assert from "node:assert/strict";
import { isCurrentTonWalletResponse } from "../lib/ton-wallet-response.ts";

const address = "0:" + "a".repeat(64);
const account = { address, balanceNano: "123456789", usdtBalance: null, transactions: [], fetchedAt: "2026-12-27T00:00:00Z" };

test("accepts decimal nanoTON strings including a real zero balance", () => {
  assert.ok(isCurrentTonWalletResponse(account, address.toUpperCase()));
  assert.ok(isCurrentTonWalletResponse({ ...account, balanceNano: "0", usdtBalance: "1000000" }, address));
});

test("rejects malformed or stale wallet data", () => {
  for (const balanceNano of ["", "-1", "12.3", "\\d", 1, null]) {
    assert.equal(isCurrentTonWalletResponse({ ...account, balanceNano }, address), false);
  }
  assert.equal(isCurrentTonWalletResponse(account, "0:" + "b".repeat(64)), false);
  assert.equal(isCurrentTonWalletResponse({ ...account, usdtBalance: "invalid" }, address), false);
  assert.equal(isCurrentTonWalletResponse({ ...account, fetchedAt: "invalid" }, address), false);
});
