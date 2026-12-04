import test from "node:test";
import assert from "node:assert/strict";
import {
  parseJettonBalanceResponse,
  parseTonApiBalanceResponse,
  parseTonApiJettonBalanceResponse,
  parseTonTransactionsResponse,
  parseTonApiTransactionsResponse
} from "../lib/ton-account.ts";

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

test("TonAPI account parser accepts a numeric nanoTON balance", () => {
  assert.equal(parseTonApiBalanceResponse({ balance: 903441031 }), "903441031");
  assert.equal(parseTonApiBalanceResponse({ balance: "0" }), "0");
  assert.equal(parseTonApiBalanceResponse({ balance: -1 }), null);
  assert.equal(parseTonApiBalanceResponse(null), null);
});

test("TonAPI transactions parser maps incoming and outgoing messages", () => {
  assert.deepEqual(parseTonApiTransactionsResponse({
    transactions: [{
      hash: "abc123",
      lt: 120072522000007,
      utime: 1796042855,
      in_msg: {
        value: 898392488,
        source: { address: "0:sender" }
      },
      out_msgs: [{
        value: 111338088,
        destination: { address: "0:receiver" }
      }]
    }]
  }), [{
    hash: "abc123",
    logicalTime: "120072522000007",
    timestamp: 1796042855,
    incomingNano: "898392488",
    incomingFrom: "0:sender",
    outgoing: [{ nano: "111338088", destination: "0:receiver" }]
  }]);
  assert.deepEqual(parseTonApiTransactionsResponse({ transactions: [] }), []);
  assert.equal(parseTonApiTransactionsResponse({ transactions: "invalid" }), null);
  assert.equal(parseTonApiTransactionsResponse(null), null);
});


test("transaction parsers reject malformed nano amounts instead of displaying them as zero", async () => {
  const { parseTonTransactionsResponse } = await import("../lib/ton-account.ts");
  assert.equal(parseTonTransactionsResponse({
    ok: true,
    result: [{ in_msg: { value: "not-a-number" }, out_msgs: [] }]
  }), null);
  assert.equal(parseTonTransactionsResponse({
    ok: true,
    result: [{ in_msg: { value: "100" }, out_msgs: [{ value: -1 }] }]
  }), null);
  assert.equal(parseTonApiTransactionsResponse({
    transactions: [{ in_msg: { value: 1.5 }, out_msgs: [] }]
  }), null);
  assert.deepEqual(parseTonApiTransactionsResponse({
    transactions: [{ in_msg: {}, out_msgs: [] }]
  }), [{
    hash: null,
    logicalTime: null,
    timestamp: null,
    incomingNano: "0",
    incomingFrom: null,
    outgoing: []
  }]);
});

test("transaction parsers cap transaction and outgoing-message counts", () => {
  const outgoing = Array.from({ length: 25 }, (_, index) => ({ value: String(index + 1) }));
  const tonCenter = parseTonTransactionsResponse({
    ok: true,
    result: Array.from({ length: 25 }, (_, index) => ({
      transaction_id: { hash: String(index) },
      in_msg: { value: "1" },
      out_msgs: outgoing
    }))
  });
  const tonApi = parseTonApiTransactionsResponse({
    transactions: Array.from({ length: 25 }, (_, index) => ({
      hash: String(index),
      in_msg: { value: "1" },
      out_msgs: outgoing
    }))
  });

  assert.equal(tonCenter?.length, 10);
  assert.equal(tonApi?.length, 10);
  assert.equal(tonCenter?.[0].outgoing.length, 10);
  assert.equal(tonApi?.[0].outgoing.length, 10);
  assert.equal(tonCenter?.[9].hash, "9");
  assert.equal(tonApi?.[9].hash, "9");
});

