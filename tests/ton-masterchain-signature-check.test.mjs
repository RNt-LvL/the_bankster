import test from "node:test";
import assert from "node:assert/strict";
import {
  tonBlockSignatureMessage,
  tonValidatorNodeId
} from "../tgcloud/lib/ton-validator-signatures.js";
import { verifyTONBlockSignatureQuorum } from "../tgcloud/lib/ton-masterchain-signature-check.js";

function toHex(bytes) {
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

test("verifies weighted masterchain block signatures without overstating trust or finality", async () => {
  const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const publicKeyHex = toHex(await crypto.subtle.exportKey("raw", pair.publicKey));
  const idHex = await tonValidatorNodeId(publicKeyHex);
  const blockId = {
    workchain: -1,
    shard: "-9223372036854775808",
    seqno: 58834989,
    rootHashHex: "11".repeat(32),
    fileHashHex: "22".repeat(32)
  };
  const message = tonBlockSignatureMessage(blockId.rootHashHex, blockId.fileHashHex);
  const signatureHex = toHex(await crypto.subtle.sign({ name: "Ed25519" }, pair.privateKey, message));
  const result = await verifyTONBlockSignatureQuorum({
    blockId,
    genUtime: 150,
    validatorSet: { utimeSince: 100, utimeUntil: 200, validators: [{ idHex, publicKeyHex, weight: "10" }] },
    signatures: [{ validatorIdHex: idHex, signatureHex }]
  });
  assert.equal(result.signatureQuorumVerified, true);
  assert.equal(result.signedWeight, "10");
  assert.equal(result.totalWeight, "10");
  assert.equal(result.validatorSetAuthenticated, false);
  assert.equal(result.masterchainContinuityVerified, false);
  assert.equal(result.finalityVerified, false);
  assert.equal(result.creditAuthorized, false);
});

test("rejects a validator set outside its validity interval", async () => {
  await assert.rejects(() => verifyTONBlockSignatureQuorum({
    blockId: {
      workchain: -1,
      shard: "-9223372036854775808",
      seqno: 1,
      rootHashHex: "11".repeat(32),
      fileHashHex: "22".repeat(32)
    },
    genUtime: 200,
    validatorSet: { utimeSince: 100, utimeUntil: 200, validators: [{ idHex: "00".repeat(32), publicKeyHex: "11".repeat(32), weight: "1" }] },
    signatures: []
  }), /validator_set_not_valid_for_block_time/);
});
