import test from "node:test";
import assert from "node:assert/strict";
import { getTestnetTransactionPageCursor, matchesTestnetTransaction, parseTestnetIncomingTransfers } from "../neon-functions/bankster-api/ton-testnet.mjs";
import { normalizeTonAddress } from "../neon-functions/bankster-api/ton-address.mjs";

const WALLET = "0:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const SENDER = "0:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const HASH = "A".repeat(64);

test("normalizes raw TON testnet addresses", () => {
  assert.equal(normalizeTonAddress(WALLET), WALLET);
  assert.equal(normalizeTonAddress("not-an-address"), null);
});

test("extracts only positive inbound native TON transfers to the requested address", () => {
  const parsed = parseTestnetIncomingTransfers({
    ok: true,
    result: [
      { transaction_id: { hash: HASH, lt: "123456" }, utime: 1796800000, in_msg: { source: SENDER, destination: WALLET, value: "1000000000" } },
      { transaction_id: { hash: "B".repeat(64) }, in_msg: { source: SENDER, destination: "0:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc", value: "200" } },
      { transaction_id: { hash: HASH, lt: "123456" }, utime: 1796800000, in_msg: { source: SENDER, destination: WALLET, value: "1000000000" } },
      { transaction_id: { hash: "C".repeat(64) }, in_msg: { source: SENDER, destination: WALLET, value: "0" } }
    ]
  }, WALLET);
  assert.deepEqual(parsed, [{
    transactionHash: HASH, logicalTime: "123456", timestamp: 1796800000,
    source: SENDER, destination: WALLET, amountNano: "1000000000"
  }]);
});

test("rejects malformed provider payloads, hashes and amounts", () => {
  assert.equal(parseTestnetIncomingTransfers(null, WALLET), null);
  assert.equal(parseTestnetIncomingTransfers({ ok: false, result: [] }, WALLET), null);
  assert.equal(parseTestnetIncomingTransfers({ ok: true, result: [] }, "not-an-address"), null);
  assert.deepEqual(parseTestnetIncomingTransfers({
    ok: true,
    result: [
      { transaction_id: { hash: "bad hash" }, in_msg: { destination: WALLET, value: "100" } },
      { transaction_id: { hash: "D".repeat(64) }, in_msg: { destination: WALLET, value: 9007199254740992 } },
      { transaction_id: { hash: "E".repeat(64) }, in_msg: { destination: WALLET, value: "1.5" } }
    ]
  }, WALLET), []);
});

test("pagination uses the oldest raw transaction including non-inbound rows", () => {
  const page = { ok: true, result: [
    { transaction_id: { lt: "300", hash: "C".repeat(64) }, in_msg: null },
    { transaction_id: { lt: "200", hash: "B".repeat(64) }, in_msg: { destination: WALLET, value: "10" } },
    { transaction_id: { lt: "100", hash: "A".repeat(64) }, in_msg: null }
  ] };
  assert.deepEqual(getTestnetTransactionPageCursor(page), {
    transactionCount: 3, cursor: { lt: "100", hash: "A".repeat(64) }
  });
  assert.equal(getTestnetTransactionPageCursor({ ok: false, result: [] }), null);
  assert.deepEqual(getTestnetTransactionPageCursor({ ok: true, result: [] }), { transactionCount: 0, cursor: null });
});

test("reconciliation matches only the exact hash and logical time", () => {
  const payload = { ok: true, result: [
    { transaction_id: { hash: HASH, lt: "123" } },
    { transaction_id: { hash: "B".repeat(64), lt: "456" } }
  ] };
  assert.equal(matchesTestnetTransaction(payload, "123", HASH), true);
  assert.equal(matchesTestnetTransaction(payload, "124", HASH), false);
  assert.equal(matchesTestnetTransaction(payload, "123", "C".repeat(64)), false);
  assert.equal(matchesTestnetTransaction({ ok: false, result: [] }, "123", HASH), null);
});
