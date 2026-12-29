import test from "node:test";
import assert from "node:assert/strict";
import { normalizeTonAddress } from "../tgcloud/lib/ton-address.js";
import {
  acquireProviderSlot,
  consumeTonAccountRateLimit,
  parseMarketPrices,
  parseTonCenterBalance,
  parseTonCenterJettonBalance,
  parseTonCenterTransactions,
  parseTonApiBalance,
  parseTonApiTransactions,
  parseTonApiUsdtBalance,
  readBoundedJson
} from "../tgcloud/lib/ton-account.js";

const USDT_MASTER = "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs";
const USDT_RAW = "0:b113a994b5024a16719f69139328eb759596c38a25f59028b146fecdc3621dfe";

test("normalizes raw TON addresses", () => {
  const raw = "0:" + "A".repeat(64);
  assert.equal(normalizeTonAddress(raw), "0:" + "a".repeat(64));
});

test("validates friendly TON address checksum and workchain", () => {
  assert.equal(normalizeTonAddress(USDT_MASTER), USDT_RAW);
  assert.equal(normalizeTonAddress("EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDt"), null);
  assert.equal(normalizeTonAddress("not-an-address"), null);
});

test("rejects malformed raw and oversized addresses", () => {
  assert.equal(normalizeTonAddress("0:" + "g".repeat(64)), null);
  assert.equal(normalizeTonAddress("0:" + "a".repeat(63)), null);
  assert.equal(normalizeTonAddress(null), null);
  assert.equal(normalizeTonAddress("x".repeat(77)), null);
});


test("parses TON Center fallback balance only from a valid success response", () => {
  assert.equal(parseTonCenterBalance({ ok: true, result: "123456789" }), "123456789");
  assert.equal(parseTonCenterBalance({ ok: false, result: "123456789" }), null);
  assert.equal(parseTonCenterBalance({ ok: true, result: "-1" }), null);
  assert.equal(parseTonCenterBalance(null), null);
});


test("maps TON Center transactions into the UI-safe shape", () => {
  const transactions = parseTonCenterTransactions({
    ok: true,
    result: [{
      transaction_id: { hash: "center-hash", lt: "42" },
      utime: 1700000000,
      in_msg: { value: "500", source: "0:sender" },
      out_msgs: [{ value: "200", destination: "0:recipient" }]
    }]
  });
  assert.equal(transactions?.length, 1);
  assert.equal(transactions?.[0].hash, "center-hash");
  assert.equal(transactions?.[0].logicalTime, "42");
  assert.equal(transactions?.[0].incomingNano, "500");
  assert.equal(transactions?.[0].incomingFrom, "0:sender");
  assert.equal(transactions?.[0].outgoing[0].destination, "0:recipient");
  assert.equal(parseTonCenterTransactions({ ok: false, result: [] }), null);
  assert.equal(parseTonCenterTransactions({ ok: true, result: [{ in_msg: { value: "-1" } }] }), null);
});

test("accepts TON Center USDT only for the configured jetton master", () => {
  assert.equal(parseTonCenterJettonBalance({
    jetton_wallets: [{ jetton: USDT_MASTER, balance: "12345" }]
  }, USDT_MASTER), "12345");
  assert.equal(parseTonCenterJettonBalance({ jetton_wallets: [] }, USDT_MASTER), "0");
  assert.equal(parseTonCenterJettonBalance({
    jetton_wallets: [{ jetton: "0:" + "a".repeat(64), balance: "12345" }]
  }, USDT_MASTER), null);
  assert.equal(parseTonCenterJettonBalance(null, USDT_MASTER), null);
});

test("parses exact TON balances from decimal strings and safe numeric integers", () => {
  assert.equal(parseTonApiBalance({ balance: "123456789" }), "123456789");
  assert.equal(parseTonApiBalance({ balance: 12 }), "12");
  assert.equal(parseTonApiBalance({ balance: 9007199254740992 }), null);
  assert.equal(parseTonApiBalance({ balance: 1.5 }), null);
  assert.equal(parseTonApiBalance({ balance: "-1" }), null);
  assert.equal(parseTonApiBalance(null), null);
});

test("maps TonAPI transactions into the UI contract with bounded messages", () => {
  const tx = parseTonApiTransactions({ transactions: [{
    hash: "abc",
    lt: 123,
    utime: 1700000000,
    in_msg: { value: "500", source: { address: "0:source" } },
    out_msgs: Array.from({ length: 15 }, (_, i) => ({ value: String(i), destination: { address: "0:dest" } }))
  }] });
  assert.ok(tx);
  assert.equal(tx.length, 1);
  assert.equal(tx[0].hash, "abc");
  assert.equal(tx[0].logicalTime, "123");
  assert.equal(tx[0].incomingNano, "500");
  assert.equal(tx[0].incomingFrom, "0:source");
  assert.equal(tx[0].outgoing.length, 10);
  assert.equal(parseTonApiTransactions(null), null);
});

test("accepts only USDT jetton balances matching the configured master", () => {
  assert.equal(parseTonApiUsdtBalance({ balances: [{ jetton: { address: USDT_MASTER }, balance: "987654" }] }, USDT_MASTER), "987654");
  assert.equal(parseTonApiUsdtBalance({ balances: [{ jetton: { address: "0:" + "a".repeat(64) }, balance: "99" }] }, USDT_MASTER), "0");
  assert.equal(parseTonApiUsdtBalance({ balances: [] }, USDT_MASTER), "0");
  assert.equal(parseTonApiUsdtBalance(null, USDT_MASTER), null);
});

test("parses only finite positive USD market prices", () => {
  assert.deepEqual(parseMarketPrices({
    "the-open-network": { usd: 2.5 },
    tether: { usd: 1 }
  }), { ton: 2.5, usdt: 1 });
  assert.deepEqual(parseMarketPrices({
    "the-open-network": { usd: -2 },
    tether: { usd: "1" }
  }), { ton: null, usdt: null });
});


test("spaces TON provider requests with a shared host cache key", async () => {
  const calls: Array<{ key: string; value: number; options: { ttl: number } }> = [];
  const cache = {
    async add(key: string, value: number, options: { ttl: number }) {
      calls.push({ key, value, options });
      return true;
    }
  };
  assert.equal(await acquireProviderSlot(cache, "tonapi.io", 5), true);
  assert.deepEqual(calls, [{
    key: "bankster:provider-rate:tonapi.io",
    value: 1,
    options: { ttl: 5 }
  }]);
});

test("fails open when provider limiter cache is unavailable", async () => {
  const cache = { async add() { throw new Error("cache unavailable"); } };
  assert.equal(await acquireProviderSlot(cache, "tonapi.io", 5), true);
});

test("rejects a provider slot when another request holds the shared lock", async () => {
  const cache = { async add() { return false; } };
  assert.equal(await acquireProviderSlot(cache, "tonapi.io", 5), false);
});

test("rate-limits TON account calls per verified Telegram user", async () => {
  const entries = new Map();
  const cache = {
    async add(key: string, value: number, options: { ttl: number }) {
      if (entries.has(key)) return false;
      entries.set(key, { value, options });
      return true;
    }
  };

  assert.equal(await consumeTonAccountRateLimit(cache, 123456), true);
  assert.equal(await consumeTonAccountRateLimit(cache, 123456), false);
  assert.equal(await consumeTonAccountRateLimit(cache, 654321), true);
  assert.equal(entries.get("bankster:rate:ton-account:123456").options.ttl, 3);
  assert.equal(await consumeTonAccountRateLimit(cache, 0), false);
});

test("fails open when the optional TON account edge cache is unavailable", async () => {
  const cache = { async add() { throw new Error("cache unavailable"); } };
  assert.equal(await consumeTonAccountRateLimit(cache, 123456), true);
});


test("reads bounded JSON provider responses", async () => {
  const response = new Response(JSON.stringify({ balance: "123" }), {
    headers: { "content-type": "application/json" }
  });
  assert.deepEqual(await readBoundedJson(response, 128), { balance: "123" });
});

test("rejects oversized JSON provider responses", async () => {
  const response = new Response(JSON.stringify({ value: "x".repeat(256) }), {
    headers: { "content-type": "application/json" }
  });
  await assert.rejects(readBoundedJson(response, 32), /exceeds the configured byte limit/);
});

test("rejects malformed JSON provider responses", async () => {
  const response = new Response("{invalid");
  await assert.rejects(readBoundedJson(response, 128), SyntaxError);
});


test("reads an iterable Telegram SDK response and stops at the byte limit", async () => {
  let closed = false;
  const response = { body: (async function* () {
    try { yield new TextEncoder().encode('{"balance":'); yield new TextEncoder().encode('1234}'); }
    finally { closed = true; }
  })() };
  await assert.rejects(() => readBoundedJson(response, 12), /byte limit/);
  assert.equal(closed, true);
  assert.deepEqual(await readBoundedJson({ body: (async function* () {
    yield new TextEncoder().encode('{"balance":'); yield new TextEncoder().encode('1234}');
  })() }, 64), { balance: 1234 });
});


test('malformed provider traffic cannot be displayed as zero TON or USDT', () => {
  for (const tx of [null, {}, {in_msg: {value: -1}}, {in_msg: {value: Number.MAX_SAFE_INTEGER + 1}},
    {in_msg: {value: '1'}, out_msgs: [null]}, {out_msgs: [{value: '1.2'}]}]) {
    assert.equal(parseTonApiTransactions({transactions:[tx]}), null);
    assert.equal(parseTonCenterTransactions({ok:true,result:[tx]}), null);
  }
  assert.equal(parseTonApiUsdtBalance({balances: [{}]}, USDT_MASTER), null);
  assert.equal(parseTonCenterJettonBalance({jetton_wallets: [null]}, USDT_MASTER), null);
});

test('rejects conflicting wallet identity, duplicate token wallets and wrong decimals', () => {
  const owner = '0:' + 'a'.repeat(64), foreign = '0:' + 'b'.repeat(64);
  const wallet = { jetton: USDT_MASTER, owner, balance: '42' };
  assert.equal(parseTonCenterJettonBalance({jetton_wallets:[wallet]}, USDT_MASTER, owner), '42');
  assert.equal(parseTonCenterJettonBalance({jetton_wallets:[wallet]}, USDT_MASTER, foreign), null);
  assert.equal(parseTonCenterJettonBalance({jetton_wallets:[wallet,wallet]}, USDT_MASTER, owner), null);
  const token = {jetton:{address:USDT_MASTER,decimals:6}, balance:'42'};
  assert.equal(parseTonApiUsdtBalance({balances:[token,token]}, USDT_MASTER), null);
  assert.equal(parseTonApiUsdtBalance({balances:[{...token,jetton:{address:USDT_MASTER,decimals:9}}]}, USDT_MASTER), null);
  assert.equal(parseTonApiBalance({address:foreign,balance:123}, owner), null);
  assert.equal(parseTonApiTransactions({transactions:[{account:{address:foreign},in_msg:{value:1}}]},owner),null);
  assert.equal(parseTonCenterTransactions({ok:true,result:[{address:{account_address:foreign},in_msg:{value:'1'}}]},owner),null);
});
