import test from "node:test";
import assert from "node:assert/strict";
import { MAX_PROOF_BOC_BYTES, TONBOCError, decodeSingleRootProofBOC } from "../tgcloud/lib/ton-boc.js";

const SIMPLE_CELL_BOC = "te6ccgEBAQEABgAACAAAACo=";

test("decodes a bounded single-root standard BOC", () => {
  const decoded = decodeSingleRootProofBOC(SIMPLE_CELL_BOC);
  assert.equal(decoded.rootIndex, 0);
  assert.equal(decoded.cells.length, 1);
  assert.equal(decoded.root.bitLength, 32);
  assert.equal(decoded.root.exotic, false);
  assert.deepEqual(Array.from(decoded.root.data), [0, 0, 0, 42]);
  assert.deepEqual(decoded.root.refs, []);
});

test("rejects empty, malformed, oversized and non-standard payloads", () => {
  const cases = [
    ["", "empty_boc"],
    ["not base64!", "invalid_boc_base64"],
    ["AB==", "invalid_boc_base64"],
    ["AAAAAAAAAAAAAAAA", "invalid_boc_magic"],
    ["te6ccgEBAQEABgAACAAAACo", "invalid_boc_base64"]
  ];
  for (const [value, code] of cases) {
    assert.throws(() => decodeSingleRootProofBOC(value),
      (error) => error instanceof TONBOCError && error.code === code);
  }
  assert.throws(() => decodeSingleRootProofBOC("A".repeat(Math.ceil(MAX_PROOF_BOC_BYTES / 3) * 4 + 8)),
    (error) => error.code === "boc_too_large");
});

test("rejects multiple roots and absent cells", () => {
  const multiRoot = "te6ccgEBAQIABgAACAAAACo=";
  assert.throws(() => decodeSingleRootProofBOC(multiRoot), (error) => error.code === "invalid_boc_counts");
});

test("rejects truncated BOC and truncated cell records", () => {
  assert.throws(() => decodeSingleRootProofBOC("te6ccgEBAQEABgAACAAA"),
    (error) => error.code === "truncated_boc" || error.code === "invalid_boc_size");
});

test("verifies CRC32C when the BOC declares a checksum", () => {
  const withCRC = "te6cckEBAQEABgAACAAAACoFpvBE";
  const decoded = decodeSingleRootProofBOC(withCRC);
  assert.equal(decoded.root.bitLength, 32);
  assert.throws(() => decodeSingleRootProofBOC("te6cckEBAQEABgAACAAAACoFpvBF"),
    (error) => error.code === "invalid_boc_crc32c");
});
