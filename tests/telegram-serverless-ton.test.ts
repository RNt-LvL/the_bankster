import test from "node:test";
import assert from "node:assert/strict";
import { normalizeTonAddress } from "../tgcloud/lib/ton-address.js";

test("normalizes raw TON addresses", () => {
  const raw = "0:" + "A".repeat(64);
  assert.equal(normalizeTonAddress(raw), "0:" + "a".repeat(64));
});

test("rejects malformed raw and friendly TON addresses", () => {
  assert.equal(normalizeTonAddress("0:" + "g".repeat(64)), null);
  assert.equal(normalizeTonAddress("0:" + "a".repeat(63)), null);
  assert.equal(normalizeTonAddress("not-an-address"), null);
  assert.equal(normalizeTonAddress(null), null);
  assert.equal(normalizeTonAddress("x".repeat(77)), null);
});

test("accepts only friendly addresses with valid CRC", () => {
  // A known-format address with a deliberately invalid checksum must fail.
  assert.equal(normalizeTonAddress("EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM9c"), null);
});
