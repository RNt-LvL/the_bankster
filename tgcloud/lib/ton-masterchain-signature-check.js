import {
  tonBlockSignatureMessage,
  verifyWeightedValidatorSignatures
} from "./ton-validator-signatures.js";

const HASH_HEX = /^[0-9a-f]{64}$/i;

export class TONBlockSignatureError extends Error {
  constructor(code) { super(code); this.name = "TONBlockSignatureError"; this.code = code; }
}

function fail(code) { throw new TONBlockSignatureError(code); }

/**
 * Verify the Ed25519 weighted signature quorum for a parsed masterchain block.
 * The caller must parse the BlockIdExt, gen_utime, validator set and signatures
 * from BOCs. This function does not authenticate those BOCs or the validator
 * set, prove key-block lineage, or establish finality.
 */
export async function verifyTONBlockSignatureQuorum({ blockId, genUtime, validatorSet, signatures } = {}) {
  if (!blockId || blockId.workchain !== -1 ||
      !Number.isInteger(blockId.seqno) || blockId.seqno <= 0 ||
      typeof blockId.shard !== "string" ||
      !HASH_HEX.test(blockId.rootHashHex ?? "") ||
      !HASH_HEX.test(blockId.fileHashHex ?? "")) fail("invalid_masterchain_block_id");
  if (!Number.isInteger(genUtime) || genUtime < 0 ||
      !validatorSet || !Number.isInteger(validatorSet.utimeSince) ||
      !Number.isInteger(validatorSet.utimeUntil) ||
      genUtime < validatorSet.utimeSince || genUtime >= validatorSet.utimeUntil ||
      !Array.isArray(validatorSet.validators) || validatorSet.validators.length === 0) {
    fail("validator_set_not_valid_for_block_time");
  }
  const message = tonBlockSignatureMessage(blockId.rootHashHex, blockId.fileHashHex);
  const quorum = await verifyWeightedValidatorSignatures(message, validatorSet.validators, signatures);
  return Object.freeze({
    blockId: Object.freeze({ ...blockId }),
    genUtime,
    signatureQuorumVerified: true,
    signedWeight: quorum.signedWeight,
    totalWeight: quorum.totalWeight,
    threshold: quorum.threshold,
    validatorSetAuthenticated: false,
    masterchainContinuityVerified: false,
    finalityVerified: false,
    creditAuthorized: false
  });
}
