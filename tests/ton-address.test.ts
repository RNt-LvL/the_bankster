import test from "node:test";
import assert from "node:assert/strict";
import { normalizeTonAddress } from "../lib/ton-address.ts";
import { normalizeTonAddress as normalizeTonAddressV8 } from "../tgcloud/lib/ton-address.js";

function friendlyAddress(tag = 0x11, workchain = 0, seed = 7) {
  const bytes = Buffer.alloc(36);
  bytes[0] = tag;
  bytes[1] = workchain & 0xff;
  bytes.fill(seed, 2, 34);
  let crc = 0;
  for (const byte of bytes.subarray(0, 34)) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc & 0x8000) !== 0 ? (crc << 1) ^ 0x1021 : crc << 1;
      crc &= 0xffff;
    }
  }
  bytes[34] = crc >> 8;
  bytes[35] = crc & 0xff;
  return bytes.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

test("normalizes raw addresses and lowercases the account hash", () => {
  const hash = "ABCDEF".repeat(10) + "ABCD";
  assert.equal(normalizeTonAddress(`0:${hash}`), `0:${hash.toLowerCase()}`);
});

test("normalizes valid bounceable and non-bounceable friendly addresses", () => {
  const hash = "07".repeat(32);
  assert.equal(normalizeTonAddress(friendlyAddress(0x11)), `0:${hash}`);
  assert.equal(normalizeTonAddress(friendlyAddress(0x51, 0xff)), `-1:${hash}`);
  assert.equal(normalizeTonAddress(friendlyAddress(0x91)), `0:${hash}`);
  assert.equal(normalizeTonAddress(friendlyAddress(0xd1, 0xff)), `-1:${hash}`);
});

test("rejects friendly addresses with a bad checksum or unsupported tag", () => {
  const valid = friendlyAddress();
  const corrupt = `${valid.slice(0, -1)}${valid.endsWith("A") ? "B" : "A"}`;
  assert.equal(normalizeTonAddress(corrupt), null);
  assert.equal(normalizeTonAddress(friendlyAddress(0x01)), null);
});

test("rejects malformed values and out-of-range raw workchains", () => {
  assert.equal(normalizeTonAddress(null), null);
  assert.equal(normalizeTonAddress(123), null);
  assert.equal(normalizeTonAddress("not-an-address"), null);
  assert.equal(normalizeTonAddress("0:" + "a".repeat(1_000_000)), null);
  assert.equal(normalizeTonAddress("0".repeat(1_000_000) + ":" + "a".repeat(64)), null);
  assert.equal(normalizeTonAddress(`2147483648:${"a".repeat(64)}`), null);
  assert.equal(normalizeTonAddress(`-2147483649:${"a".repeat(64)}`), null);
});

test("normalizes the known TON USDT master address to its canonical raw form", () => {
  assert.equal(
    normalizeTonAddress("EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs"),
    "0:b113a994b5024a16719f69139328eb759596c38a25f59028b146fecdc3621dfe"
  );
});


import { parseJettonBalanceResponse, parseTonBalanceResponse, parseTonTransactionsResponse } from "../lib/ton-account.ts";

test("accepts only a valid TON Center balance payload", () => {
  assert.equal(parseTonBalanceResponse({ ok: true, result: "123456" }), "123456");
  assert.equal(parseTonBalanceResponse({ ok: true, result: 123456 }), null);
  assert.equal(parseTonBalanceResponse({ ok: false, result: "123456" }), null);
  assert.equal(parseTonBalanceResponse({ ok: true, result: "-1" }), null);
});

test("validates and safely maps TON Center transaction payloads", () => {
  assert.deepEqual(parseTonTransactionsResponse({ ok: true, result: [{
    utime: 1700000000,
    transaction_id: { hash: "abc", lt: "42" },
    in_msg: { value: "1000", source: "0:sender" },
    out_msgs: [{ value: "200", destination: "0:receiver" }]
  }] }), [{
    hash: "abc",
    logicalTime: "42",
    timestamp: 1700000000,
    incomingNano: "1000",
    incomingFrom: "0:sender",
    outgoing: [{ nano: "200", destination: "0:receiver" }]
  }]);
  assert.deepEqual(parseTonTransactionsResponse({ ok: true, result: [{}] }), [{
    hash: null, logicalTime: null, timestamp: null, incomingNano: "0", incomingFrom: null, outgoing: []
  }]);
  assert.equal(parseTonTransactionsResponse({ ok: false, result: [] }), null);
  assert.equal(parseTonTransactionsResponse({ ok: true, result: {} }), null);
});

test("trusts a jetton balance only for the expected master contract", () => {
  const master = "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs";
  assert.equal(parseJettonBalanceResponse({ jetton_wallets: [] }, master), "0");
  assert.equal(parseJettonBalanceResponse({ jetton_wallets: [{ jetton: master, balance: "500" }] }, master), "500");
  assert.equal(parseJettonBalanceResponse({ jetton_wallets: [{ jetton: "0:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", balance: "500" }] }, master), null);
  assert.equal(parseJettonBalanceResponse({ jetton_wallets: [{ jetton: master, balance: "-5" }] }, master), null);
  assert.equal(parseJettonBalanceResponse(null, master), null);
});

test("V8-friendly decoder accepts mainnet and testnet friendly tags", () => {
  const hash = "07".repeat(32);
  assert.equal(normalizeTonAddressV8(friendlyAddress(0x11)), `0:${hash}`);
  assert.equal(normalizeTonAddressV8(friendlyAddress(0x51, 0xff)), `-1:${hash}`);
  assert.equal(normalizeTonAddressV8(friendlyAddress(0x91)), `0:${hash}`);
  assert.equal(normalizeTonAddressV8(friendlyAddress(0xd1, 0xff)), `-1:${hash}`);
  assert.equal(normalizeTonAddressV8(friendlyAddress(0x01)), null);
});
