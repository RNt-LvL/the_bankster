import test from "node:test";
import assert from "node:assert/strict";
import { decodeSingleRootProofBOC } from "../tgcloud/lib/ton-boc.js";
import {
  computeTONBOCCellHashes,
  verifyTONMerkleProofRoot
} from "../tgcloud/lib/ton-cell-hash.js";

const proofBOC = "te6cckEBAgEALAAJRgMERL/g3txRBVEyFAc7KeMI8N0TZCUi8K2rnw7nJE6YmAAAAQAIAAAAKhLH2Z4=";
const trustedBodyHash = "0444bfe0dedc5105513214073b29e308f0dd13642522f0adab9f0ee7244e9898";

test("recomputes the canonical ordinary-cell representation hash", async () => {
  const decoded = decodeSingleRootProofBOC(proofBOC);
  const computed = await computeTONBOCCellHashes(decoded);
  assert.equal(computed.cells[1].hashes[0].reduce((hex, byte) => hex + byte.toString(16).padStart(2, "0"), ""), trustedBodyHash);
  assert.equal(computed.cells[1].depths[0], 0);
});

test("validates a Merkle proof against an independently supplied root hash", async () => {
  const result = await verifyTONMerkleProofRoot(proofBOC, trustedBodyHash);
  assert.equal(result.valid, true);
  assert.equal(result.rootHashHex, trustedBodyHash);
  assert.equal(result.rootDepth, 0);
});

test("rejects a proof against a different trusted root", async () => {
  await assert.rejects(
    () => verifyTONMerkleProofRoot(proofBOC, "ff".repeat(32)),
    (error) => error?.code === "trusted_merkle_root_mismatch"
  );
});

test("rejects ordinary roots where an exotic Merkle proof root is required", async () => {
  const ordinaryBOC = "te6cckEBAQEABgAACAAAACoFpvBE";
  await assert.rejects(
    () => verifyTONMerkleProofRoot(ordinaryBOC, trustedBodyHash),
    (error) => error?.code === "merkle_proof_root_required"
  );
});
