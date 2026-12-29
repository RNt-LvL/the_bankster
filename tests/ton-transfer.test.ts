import test from "node:test";
import assert from "node:assert/strict";
import { isTonAddress, parseTonAmountToNano, tonConnectRecipient } from "../lib/ton-transfer.ts";

test("TON address validation accepts raw addresses and checksum-valid friendly addresses", () => {
  assert.equal(isTonAddress("0:" + "a".repeat(64)), true);
  assert.equal(isTonAddress("-1:" + "F".repeat(64)), true);
  assert.equal(isTonAddress("UQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJKZ"), true);
  assert.equal(isTonAddress("EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM9c"), true);
  assert.equal(isTonAddress("not-a-wallet"), false);
  assert.equal(isTonAddress("0:" + "a".repeat(63)), false);
  assert.equal(isTonAddress("1:" + "a".repeat(64)), false);
});

function withTestnetOnlyFlag(address: string): string {
  const bytes = Buffer.from(address, "base64url");
  bytes[0] |= 0x80;
  let crc = 0;
  for (const byte of bytes.subarray(0, 34)) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  bytes[34] = crc >> 8;
  bytes[35] = crc & 0xff;
  return bytes.toString("base64url");
}

test("friendly TON addresses with bad checksum, tag, or workchain are rejected", () => {
  assert.equal(isTonAddress(withTestnetOnlyFlag("UQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJKZ")), false);
  assert.equal(isTonAddress("UQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJKA"), false);
  assert.equal(isTonAddress("0QAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJKZ"), false);
  assert.equal(isTonAddress("UwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJKZ"), false);
});

test("TON amounts convert exactly to nanoTON", () => {
  assert.equal(parseTonAmountToNano("1"), 1_000_000_000n);
  assert.equal(parseTonAmountToNano("0.000000001"), 1n);
  assert.equal(parseTonAmountToNano("12.340000009"), 12_340_000_009n);
  assert.equal(parseTonAmountToNano(" 2.5 "), 2_500_000_000n);
});

test("TON amount validation rejects zero, negatives, excess precision, malformed and uint64 overflow values", () => {
  for (const value of ["0", "0.000000000", "-1", "1.0000000001", "1e-9", "01", ".5", "1.", "NaN", "", "18446744073.709551616"]) {
    assert.equal(parseTonAmountToNano(value), null, value);
  }
  assert.equal(parseTonAmountToNano("18446744073.709551615"), 18_446_744_073_709_551_615n);
});


test("converts raw destinations to TON Connect friendly form; keeps explicit bounceability", () => {
  assert.equal(tonConnectRecipient("0:"+"0".repeat(64)),"EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM9c");
  assert.equal(tonConnectRecipient("  UQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJKZ  "),"UQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJKZ");
  assert.equal(tonConnectRecipient("-1:"+"f".repeat(64))?.slice(0,2),"Ef");
  assert.equal(tonConnectRecipient(withTestnetOnlyFlag("UQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJKZ")),null);
  assert.equal(tonConnectRecipient("0:"+"x".repeat(64)),null);
});
