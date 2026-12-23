import {
  verifyTONMerkleProofRoot
} from "../lib/ton-cell-hash.js";
import {
  tonBlockSignatureMessage,
  tonValidatorNodeId,
  verifyWeightedValidatorSignatures
} from "../lib/ton-validator-signatures.js";

const proofBOC = "te6cckEBAgEALAAJRgMERL/g3txRBVEyFAc7KeMI8N0TZCUi8K2rnw7nJE6YmAAAAQAIAAAAKhLH2Z4=";
const trustedBodyHash = "0444bfe0dedc5105513214073b29e308f0dd13642522f0adab9f0ee7244e9898";
const publicKeyHex = "7bda8798ce4bab5e2ac5f6880479ffa6c576a47e29ad7bd3285e1b2587225ba7";
const signatureHex = "488c2aec89ad36f835fb8af9523ea90546f451d5428ba05abe45d1433c3c0e56a8d51c694e6bb3d4f5c68262926224e27cb7409291a13fe252837e0885675602";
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
  const blockMessage = tonBlockSignatureMessage(trustedBodyHash, trustedBodyHash);
  if (blockMessage.length !== 68) throw new Error("TON_BLOCK_SIGNATURE_MESSAGE_SMOKE_FAILED");
  return {
    ok: true,
    cellHash: true,
    merkleProofRoot: true,
    ed25519: true,
    validatorNodeId: true,
    blockSignaturePayload: true,
    creditAuthorized: false
  };
}
