import { verifyTONMerkleProofRoot } from "../lib/ton-cell-hash.js";
import { parseTONValidatorSetConfigCell } from "../lib/ton-validator-set.js";
import { verifyTONBlockSignatureQuorum } from "../lib/ton-masterchain-signature-check.js";
import {
  tonBlockSignatureMessage,
  tonValidatorNodeId,
  verifyWeightedValidatorSignatures
} from "../lib/ton-validator-signatures.js";

const proofBOC = "te6cckEBAgEALAAJRgMERL/g3txRBVEyFAc7KeMI8N0TZCUi8K2rnw7nJE6YmAAAAQAIAAAAKhLH2Z4=";
const trustedBodyHash = "0444bfe0dedc5105513214073b29e308f0dd13642522f0adab9f0ee7244e9898";
const publicKeyHex = "7bda8798ce4bab5e2ac5f6880479ffa6c576a47e29ad7bd3285e1b2587225ba7";
const signatureHex = "488c2aec89ad36f835fb8af9523ea90546f451d5428ba05abe45d1433c3c0e56a8d51c694e6bb3d4f5c68262926224e27cb7409291a13fe252837e0885675602";
function pushUInt(bits, value, width) {
  const n = BigInt(value);
  for (let i = width - 1; i >= 0; i -= 1) bits.push(Number((n >> BigInt(i)) & 1n));
}
function pack(bits) {
  const out = new Uint8Array(Math.ceil(bits.length / 8));
  for (let i = 0; i < bits.length; i += 1) if (bits[i]) out[i >>> 3] |= 1 << (7 - (i & 7));
  return out;
}
function validatorFixture() {
  const configBits = [];
  pushUInt(configBits, 0x12, 8);
  pushUInt(configBits, 100, 32);
  pushUInt(configBits, 200, 32);
  pushUInt(configBits, 1, 16);
  pushUInt(configBits, 1, 16);
  pushUInt(configBits, 100, 64);
  pushUInt(configBits, 1, 1);
  const dictionaryBits = [0, ...new Array(16).fill(1), 0];
  pushUInt(dictionaryBits, 0, 16);
  pushUInt(dictionaryBits, 0x53, 8);
  pushUInt(dictionaryBits, 0x8e81278a, 32);
  for (let i = 0; i < 32; i += 1) pushUInt(dictionaryBits, 0x11, 8);
  pushUInt(dictionaryBits, 100, 64);
  return {
    rootIndex: 0,
    cells: [
      { index: 0, bitLength: configBits.length, data: pack(configBits), refs: [1], exotic: false, levelMask: 0 },
      { index: 1, bitLength: dictionaryBits.length, data: pack(dictionaryBits), refs: [], exotic: false, levelMask: 0 }
    ]
  };
}

const message = Uint8Array.from([
  0x74,0x65,0x6c,0x65,0x67,0x72,0x61,0x6d,0x2d,0x73,0x65,0x72,0x76,0x65,0x72,0x6c,
  0x65,0x73,0x73,0x2d,0x74,0x6f,0x6e,0x2d,0x63,0x72,0x79,0x70,0x74,0x6f,0x2d,0x73,
  0x6d,0x6f,0x6b,0x65
]);

export default async function () {
  const merkle = await verifyTONMerkleProofRoot(proofBOC, trustedBodyHash);
  if (!merkle.valid || merkle.rootHashHex !== trustedBodyHash) {
    throw new Error("TON_MERKLE_HASH_SMOKE_FAILED");
  }
  const validatorIdHex = await tonValidatorNodeId(publicKeyHex);
  if (validatorIdHex !== "9d8e6576dc607da6b8af46730e494e6b1af1f68d11b957f4944dd952402ed417") {
    throw new Error("TON_VALIDATOR_NODE_ID_SMOKE_FAILED");
  }
  const signatureResult = await verifyWeightedValidatorSignatures(message, [{
    idHex: validatorIdHex, publicKeyHex, weight: "1"
  }], [{ validatorIdHex, signatureHex }]);
  if (!signatureResult.valid) throw new Error("TON_ED25519_SMOKE_FAILED");
  const validatorSet = await parseTONValidatorSetConfigCell(validatorFixture(), 0);
  if (validatorSet.total !== 1 || validatorSet.main !== 1 || validatorSet.totalWeight !== "100" ||
      validatorSet.validators.length !== 1 || validatorSet.authenticated !== false) {
    throw new Error("TON_VALIDATOR_SET_PARSE_SMOKE_FAILED");
  }
  const blockMessage = tonBlockSignatureMessage(trustedBodyHash, trustedBodyHash);
  if (blockMessage.length !== 68) throw new Error("TON_BLOCK_SIGNATURE_MESSAGE_SMOKE_FAILED");
  const generated = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const generatedPublicKey = new Uint8Array(await crypto.subtle.exportKey("raw", generated.publicKey));
  const generatedPublicKeyHex = Array.from(generatedPublicKey, (byte) => byte.toString(16).padStart(2, "0")).join("");
  const generatedValidatorId = await tonValidatorNodeId(generatedPublicKeyHex);
  const testBlockId = {
    workchain: -1,
    shard: "-9223372036854775808",
    seqno: 58834989,
    rootHashHex: trustedBodyHash,
    fileHashHex: trustedBodyHash
  };
  const testBlockMessage = tonBlockSignatureMessage(testBlockId.rootHashHex, testBlockId.fileHashHex);
  const generatedSignature = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, generated.privateKey, testBlockMessage));
  const generatedSignatureHex = Array.from(generatedSignature, (byte) => byte.toString(16).padStart(2, "0")).join("");
  const quorum = await verifyTONBlockSignatureQuorum({
    blockId: testBlockId,
    genUtime: 150,
    validatorSet: { utimeSince: 100, utimeUntil: 200, validators: [{ idHex: generatedValidatorId, publicKeyHex: generatedPublicKeyHex, weight: "10" }] },
    signatures: [{ validatorIdHex: generatedValidatorId, signatureHex: generatedSignatureHex }]
  });
  if (!quorum.signatureQuorumVerified || quorum.validatorSetAuthenticated ||
      quorum.masterchainContinuityVerified || quorum.finalityVerified || quorum.creditAuthorized) {
    throw new Error("TON_BLOCK_SIGNATURE_QUORUM_SMOKE_FAILED");
  }
  return {
    ok: true,
    cellHash: true,
    merkleProofRoot: true,
    ed25519: true,
    validatorNodeId: true,
    validatorSetParsing: true,
    blockSignaturePayload: true,
    blockSignatureQuorum: true,
    validatorSetAuthenticated: false,
    finalityVerified: false,
    creditAuthorized: false
  };
}
