import test from "node:test";
import assert from "node:assert/strict";
import { normalizeTonAddress } from "../lib/ton-address.ts";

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
  assert.equal(normalizeTonAddress(`2147483648:${"a".repeat(64)}`), null);
  assert.equal(normalizeTonAddress(`-2147483649:${"a".repeat(64)}`), null);
});

test("normalizes the known TON USDT master address to its canonical raw form", () => {
  assert.equal(
    normalizeTonAddress("EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs"),
    "0:b113a994b5024a16719f69139328eb759596c38a25f59028b146fecdc3621dfe"
  );
});
