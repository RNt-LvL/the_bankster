import test from "node:test";
import assert from "node:assert/strict";
import { parseJettonBalanceResponse, parseTonApiJettonBalanceResponse } from "../lib/ton-account.ts";

const USDT_MASTER = "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs";
const USDT_MASTER_RAW = "0:b113a994b5024a16719f69139328eb759596c38a25f59028b146fecdc3621dfe";

test("TON Center parser accepts verified USDT master in raw address form", () => {
  assert.equal(parseJettonBalanceResponse({
    jetton_wallets: [{ jetton: USDT_MASTER_RAW, balance: "1234567" }]
  }, USDT_MASTER), "1234567");
});

test("TON Center parser reports zero only for a valid empty result", () => {
  assert.equal(parseJettonBalanceResponse({ jetton_wallets: [] }, USDT_MASTER), "0");
  assert.equal(parseJettonBalanceResponse(null, USDT_MASTER), null);
});

test("TonAPI parser reads USDT balance and verifies master address", () => {
  assert.equal(parseTonApiJettonBalanceResponse({
    balances: [{ balance: "7654321", jetton: { address: USDT_MASTER_RAW } }]
  }, USDT_MASTER), "7654321");
});

test("TonAPI parser ignores other jettons and distinguishes an empty list", () => {
  assert.equal(parseTonApiJettonBalanceResponse({
    balances: [{ balance: "999", jetton: { address: "0:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" } }]
  }, USDT_MASTER), "0");
  assert.equal(parseTonApiJettonBalanceResponse({ balances: [] }, USDT_MASTER), "0");
  assert.equal(parseTonApiJettonBalanceResponse(null, USDT_MASTER), null);
});
