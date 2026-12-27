import test from "node:test";
import assert from "node:assert/strict";
import { receiveLink } from "../lib/receive-link.ts";

const address = "UQDYzZmfsrGzhObKJUw4gzdeIxEai3jAFbiGKGwxvxHinf4K";
const prefix = `https://app.tonkeeper.com/transfer/${address}?`;
test("payment requests preserve exact amounts and pin the official USDT master", () => {
  assert.equal(receiveLink(address, "-239", "USDT", "0,005"), prefix + "jetton=EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs&amount=5000");
  assert.equal(receiveLink(address, "-239", "TON", "1.000000001"), prefix + "amount=1000000001");
});
test("rejects testnet, invalid recipients, zero and excess precision", () => {
  assert.equal(receiveLink(address, "-3", "USDT", "1"), null);
  assert.equal(receiveLink(address + "?", "-239", "TON", "1"), null);
  for (const amount of ["", "-1", "0", "1.0000001", "1e3", "1,2.3", "1&amount=4"]) {
    assert.equal(receiveLink(address, "-239", "USDT", amount), null);
  }
});
